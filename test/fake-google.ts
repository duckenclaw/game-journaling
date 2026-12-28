// Google Calendar in memory, with the rules the wiki relies on: ids are kept after a deletion, a
// deleted event is only a "cancelled" stub, and adding a used id is refused.

type Json = Record<string, any>;
export const EMAIL = "wiki@example.iam.gserviceaccount.com";

export class FakeGoogle {
  events = new Map<string, Json>();
  log: string[] = [];
  /** Answers to give before the real ones, for one request each. */
  failures: { status: number; reason: string }[] = [];
  pageSize = 2;

  answer(url: string, init?: RequestInit): Response | null {
    if (url === "https://oauth2.googleapis.com/token") {
      const claims = JSON.parse(Buffer.from(new URLSearchParams(String(init!.body)).get("assertion")!.split(".")[1], "base64url").toString());
      return claims.iss === EMAIL ? Response.json({ access_token: "token", expires_in: 3599 }) : Response.json({ error: "invalid_grant", error_description: "Invalid JWT" }, { status: 400 });
    }
    const match = url.match(/^https:\/\/www\.googleapis\.com\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^?]+))?(?:\?(.*))?$/);
    if (!match) return null;
    const [, calendar, id, query] = match;
    const method = init?.method ?? "GET";
    if (method !== "GET") this.log.push(method);
    const refuse = (status: number, reason: string) => Response.json({ error: { code: status, message: reason, errors: [{ reason }] } }, { status });
    if (new Headers(init?.headers).get("authorization") !== "Bearer token") return refuse(401, "authError");
    const failure = this.failures.shift();
    if (failure) return refuse(failure.status, failure.reason);
    if (decodeURIComponent(calendar) !== "releases@group.calendar.google.com") return refuse(404, "notFound");

    const sent = init?.body ? (JSON.parse(String(init.body)) as Json) : {};
    if (method === "GET") {
      const start = Number(new URLSearchParams(query).get("pageToken") ?? 0);
      const all = [...this.events.values()].map((e) => (e.status === "cancelled" ? { id: e.id, status: e.status } : e));
      return Response.json({ items: all.slice(start, start + this.pageSize), nextPageToken: start + this.pageSize < all.length ? String(start + this.pageSize) : undefined });
    }
    if (method === "POST") {
      if (!/^[0-9a-v]{5,1024}$/.test(sent.id)) return refuse(400, "invalid");
      if (this.events.has(sent.id)) return refuse(409, "duplicate");
      this.events.set(sent.id, sent);
      return Response.json(sent);
    }
    const event = this.events.get(id);
    if (!event) return refuse(404, "notFound");
    if (method === "DELETE") {
      if (event.status === "cancelled") return refuse(410, "deleted");
      event.status = "cancelled";
      return new Response(null, { status: 204 });
    }
    this.events.set(id, method === "PUT" ? sent : { ...event, ...sent });
    return Response.json(this.events.get(id));
  }
}
