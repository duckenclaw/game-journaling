import { XMLParser } from "fast-xml-parser";

// BoardGameGeek XML API 2: https://boardgamegeek.com/wiki/page/BGG_XML_API2
// Requests need an application token (register at https://boardgamegeek.com/applications)
// in BGG_TOKEN. Board games and RPG books both live here, as `boardgame` and `rpgitem` things.

const BASE_URL = "https://boardgamegeek.com/xmlapi2";
const MIN_INTERVAL_MS = 2500; // BGG asks clients to keep requests well spaced
const MAX_IDS_PER_THING_REQUEST = 20;

export type BggThingType = "boardgame" | "boardgameexpansion" | "rpgitem";

export interface BggSearchResult {
  id: number;
  type: BggThingType;
  name: string;
  year: number | null;
}

export interface BggThing {
  id: number;
  type: BggThingType;
  name: string;
  year: number | null;
  image: string | null;
  thumbnail: string | null;
  description: string | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  playingTime: number | null;
  /** Number of users who rated it; used to tell the well-known game from homonyms. */
  usersRated: number;
  categories: string[];
  mechanics: string[];
  designers: string[];
  publishers: string[];
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  htmlEntities: true,
  isArray: (name) => ["item", "name", "link"].includes(name),
});

let lastRequest = 0;

async function get(path: string, params: Record<string, string>): Promise<any> {
  const token = process.env.BGG_TOKEN;
  if (!token) {
    throw new Error(
      "Missing BGG_TOKEN in .env. Register an application at https://boardgamegeek.com/applications to get one.",
    );
  }

  const url = `${BASE_URL}/${path}?${new URLSearchParams(params)}`;

  for (let attempt = 0; attempt < 5; attempt++) {
    const wait = lastRequest + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequest = Date.now();

    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });

    // 202: BGG queued the request and wants a retry. 429/503: slow down.
    if (res.status === 202 || res.status === 429 || res.status === 503) {
      await sleep(MIN_INTERVAL_MS * (attempt + 2));
      continue;
    }
    if (res.status === 401) throw new Error("BGG rejected BGG_TOKEN (401). Check the token.");
    if (!res.ok) throw new Error(`BGG ${path} failed (${res.status}): ${await res.text()}`);

    return parser.parse(await res.text());
  }
  throw new Error(`BGG ${path} kept asking to retry; try again later.`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ──────────────────────────────────────────────
// Parsing (exported for tests)
// ──────────────────────────────────────────────

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const primaryName = (names: Array<{ type?: string; value: unknown }> = []): string =>
  String((names.find((n) => n.type === "primary") ?? names[0])?.value ?? "");

const stripDisambiguation = (s: string) => s.replace(/\s*\([IVX]+\)$/, "");

export function parseSearch(xml: any): BggSearchResult[] {
  return (xml?.items?.item ?? []).map((item: any) => ({
    id: Number(item.id),
    type: item.type,
    name: primaryName(item.name),
    year: num(item.yearpublished?.value),
  }));
}

export function parseThings(xml: any): BggThing[] {
  return (xml?.items?.item ?? []).map((item: any) => {
    const links: Array<{ type: string; value: string }> = item.link ?? [];
    // Board games use boardgamecategory/boardgamemechanic/boardgamedesigner/…; RPG items use
    // rpggenre/rpgmechanic/rpgdesigner/rpgpublisher. Match on the suffix to cover both.
    const linked = (...suffixes: string[]) =>
      [...new Set(links.filter((l) => suffixes.some((s) => l.type.endsWith(s))).map((l) => String(l.value)))];

    return {
      id: Number(item.id),
      type: item.type,
      name: primaryName(item.name),
      year: num(item.yearpublished?.value),
      image: item.image ? String(item.image).trim() : null,
      thumbnail: item.thumbnail ? String(item.thumbnail).trim() : null,
      description: item.description ? String(item.description).trim() : null,
      minPlayers: num(item.minplayers?.value),
      maxPlayers: num(item.maxplayers?.value),
      playingTime: num(item.playingtime?.value),
      usersRated: num(item.statistics?.ratings?.usersrated?.value) ?? 0,
      categories: linked("category", "genre"),
      mechanics: linked("mechanic"),
      // BGG disambiguates people and companies with a roman numeral: "Steve Jackson (I)".
      designers: linked("designer").map(stripDisambiguation),
      publishers: linked("publisher").map(stripDisambiguation),
    };
  });
}

// ──────────────────────────────────────────────
// Requests
// ──────────────────────────────────────────────

export async function searchBgg(query: string, types: BggThingType[], exact = false): Promise<BggSearchResult[]> {
  const params: Record<string, string> = { query, type: types.join(",") };
  if (exact) params.exact = "1";
  return parseSearch(await get("search", params));
}

/** Full details (with rating counts) for up to any number of ids, 20 per request. */
export async function fetchBggThings(ids: number[]): Promise<BggThing[]> {
  const things: BggThing[] = [];
  for (let i = 0; i < ids.length; i += MAX_IDS_PER_THING_REQUEST) {
    const chunk = ids.slice(i, i + MAX_IDS_PER_THING_REQUEST);
    things.push(...parseThings(await get("thing", { id: chunk.join(","), stats: "1" })));
  }
  return things;
}
