import { signJwt } from "../jwt.js";

// The Google calendar that game releases go to. The wiki signs in as a service account, which only
// reaches calendars that were shared with it. Google's "secret iCal address" can't be used instead:
// it is read-only.

const API = "https://www.googleapis.com/calendar/v3";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/calendar.events";
const TRIES = 4;

export interface CalendarEvent {
  id: string;
  summary: string;
  description: string;
  /** YYYY-MM-DD, all day */
  date: string;
}

/** An event as the calendar has it. Deleted ones are kept by Google for a while, without their details. */
export interface StoredEvent extends Partial<CalendarEvent> {
  id: string;
  deleted: boolean;
}

export interface ReleaseCalendar {
  list(): Promise<StoredEvent[]>;
  /** Adds the event, or brings it back if it was deleted. */
  add(event: CalendarEvent): Promise<void>;
  update(event: CalendarEvent): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Variables that still have to be set; empty when the calendar can be used. */
export const missingCalendarVariables = () => ["CALENDAR_ID", "GOOGLE_SERVICE_ACCOUNT_KEY"].filter((name) => !process.env[name]?.trim());

interface ServiceAccount {
  email: string;
  privateKey: string;
}

/** The key file as a variable: its text, or that in base64. */
export function readServiceAccount(value: string): ServiceAccount {
  const text = value.trim();
  let key: { client_email?: unknown; private_key?: unknown };
  try {
    key = JSON.parse(text.startsWith("{") ? text : Buffer.from(text, "base64").toString("utf-8"));
  } catch {
    // Without the parser's message, which quotes the text and so could show part of the key.
    throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY isn't valid JSON. Paste the whole key file, from { to }");
  }
  if (typeof key.client_email !== "string" || typeof key.private_key !== "string") {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_KEY isn't a service account key: client_email or private_key is missing");
  }
  return { email: key.client_email, privateKey: key.private_key };
}

/** The address to share the calendar with, once there is a key. */
export function serviceAccountEmail(): string | null {
  try {
    return readServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_KEY ?? "").email;
  } catch {
    return null;
  }
}

export function googleCalendar(): ReleaseCalendar {
  const missing = missingCalendarVariables();
  if (missing.length) throw new Error(`Missing ${missing.join(" and ")}`);
  return connect(process.env.CALENDAR_ID!.trim(), readServiceAccount(process.env.GOOGLE_SERVICE_ACCOUNT_KEY!));
}

class GoogleError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function nextDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

const body = (e: CalendarEvent) => ({
  id: e.id,
  status: "confirmed",
  summary: e.summary,
  description: e.description,
  start: { date: e.date },
  end: { date: nextDay(e.date) }, // Google's end is the first day after
  transparency: "transparent", // a release doesn't make anyone busy
});

/** What to do about an answer, for the reasons that come up while setting this up. */
function explain(status: number, reason: string, message: string, email: string): string {
  if (reason === "accessNotConfigured") return "The Google Calendar API isn't enabled in the service account's project";
  if (status === 404) return `Google can't find the calendar. Check CALENDAR_ID, and share the calendar with ${email}`;
  if (status === 403 && !/limit/i.test(reason)) return `The calendar must be shared with ${email} with “Make changes to events”`;
  return `Google Calendar answered ${status}: ${message}`;
}

/** One connection: signs in on the first request and keeps that token, which is good for an hour. */
export function connect(calendarId: string, account: ServiceAccount): ReleaseCalendar {
  let token: Promise<string> | undefined;

  async function signIn(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    let assertion: string;
    try {
      assertion = signJwt({ iss: account.email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 }, account.privateKey);
    } catch {
      throw new Error("The private key in GOOGLE_SERVICE_ACCOUNT_KEY can't be read. Paste the key file again");
    }
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: AbortSignal.timeout(20_000),
    });
    const answer = (await res.json().catch(() => ({}))) as { access_token?: string; error_description?: string; error?: string };
    if (!res.ok || !answer.access_token) {
      throw new Error(`Google refused the service account key (${answer.error_description ?? answer.error ?? res.status})`);
    }
    return answer.access_token;
  }

  async function request<T>(method: string, path = "", { query, json }: { query?: Record<string, string>; json?: object } = {}): Promise<T> {
    const url = `${API}/calendars/${encodeURIComponent(calendarId)}/events${path}${query ? `?${new URLSearchParams(query)}` : ""}`;
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${await (token ??= signIn())}`, ...(json ? { "Content-Type": "application/json" } : {}) },
        body: json && JSON.stringify(json),
        signal: AbortSignal.timeout(20_000),
      });
      if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;

      const { error } = (await res.json().catch(() => ({}))) as { error?: { message?: string; errors?: { reason?: string }[] } };
      const reason = error?.errors?.[0]?.reason ?? "";
      const passing = res.status === 429 || res.status >= 500 || /rateLimitExceeded/i.test(reason);
      if (passing && attempt < TRIES) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      throw new GoogleError(res.status, explain(res.status, reason, error?.message ?? "no details", account.email));
    }
  }

  return {
    async list() {
      type Page = { nextPageToken?: string; items?: { id: string; status?: string; summary?: string; description?: string; start?: { date?: string; dateTime?: string } }[] };
      const events: StoredEvent[] = [];
      let pageToken: string | undefined;
      do {
        const page: Page = await request("GET", "", {
          query: {
            maxResults: "2500",
            showDeleted: "true",
            fields: "nextPageToken,items(id,status,summary,description,start)",
            ...(pageToken ? { pageToken } : {}),
          },
        });
        for (const e of page.items ?? []) {
          events.push({
            id: e.id,
            deleted: e.status === "cancelled",
            summary: e.summary ?? "",
            description: e.description ?? "",
            date: e.start?.date ?? e.start?.dateTime?.slice(0, 10),
          });
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
      return events;
    },

    async add(event) {
      try {
        await request("POST", "", { json: body(event) });
      } catch (err) {
        // Google never gives up an id: a deleted event has to be restored instead.
        if (!(err instanceof GoogleError && err.status === 409)) throw err;
        await request("PUT", `/${event.id}`, { json: body(event) });
      }
    },

    async update(event) {
      await request("PATCH", `/${event.id}`, { json: body(event) });
    },

    async remove(id) {
      try {
        await request("DELETE", `/${id}`);
      } catch (err) {
        if (!(err instanceof GoogleError && err.status === 410)) throw err; // already gone
      }
    },
  };
}
