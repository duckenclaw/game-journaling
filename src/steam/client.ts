// Steam Web API: someone's library and wishlist, and the tags players give games in the store.
// Needs STEAM_API_KEY (https://steamcommunity.com/dev/apikey). It is sent as a header, so it can't
// end up in a logged address.

const API = "https://api.steampowered.com";
const ITEMS_PER_REQUEST = 100;

async function steam<T>(method: string, params: Record<string, string>): Promise<T> {
  const key = process.env.STEAM_API_KEY;
  if (!key) throw new Error("Missing STEAM_API_KEY");
  const res = await fetch(`${API}/${method}/v1/?${new URLSearchParams(params)}`, { headers: { "x-webapi-key": key } });
  if (!res.ok) throw new Error(`Steam ${method} failed (${res.status})`);
  return ((await res.json()) as { response: T }).response;
}

export interface SteamApp {
  appId: number;
  name: string;
  /** Time played on this account. */
  minutes: number;
}

/** The profile to import from: the 17-digit STEAM_ID. */
export function steamId(): string {
  const id = process.env.STEAM_ID?.trim() ?? "";
  if (!/^\d{17}$/.test(id)) throw new Error("STEAM_ID must be the 17-digit id of your Steam profile");
  return id;
}

/** Apps to leave out of every import: STEAM_SKIP, app ids separated by commas. */
export function skippedApps(): Set<number> {
  const ids = (process.env.STEAM_SKIP ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const bad = ids.find((s) => !/^\d+$/.test(s));
  // A typo must not quietly publish a game somebody wanted left out.
  if (bad) throw new Error(`STEAM_SKIP must be Steam app ids separated by commas, not "${bad}"`);
  return new Set(ids.map(Number));
}

/** Games on the account, without the skipped ones. Steam answers with nothing at all when the profile hides them. */
export async function fetchOwned(steamid: string): Promise<SteamApp[]> {
  const { games } = await steam<{ games?: { appid: number; name?: string; playtime_forever?: number }[] }>("IPlayerService/GetOwnedGames", {
    steamid,
    include_appinfo: "true",
    include_played_free_games: "true",
    skip_unvetted_apps: "false",
  });
  if (!games?.length) throw new Error('Steam returned no games. Set "Game details" to public in the profile\'s privacy settings');
  const skip = skippedApps();
  return games.filter((g) => !skip.has(g.appid)).map((g) => ({ appId: g.appid, name: g.name ?? `App ${g.appid}`, minutes: g.playtime_forever ?? 0 }));
}

export async function fetchWishlist(steamid: string): Promise<number[]> {
  const { items } = await steam<{ items?: { appid: number }[] }>("IWishlistService/GetWishlist", { steamid });
  const skip = skippedApps();
  return (items ?? []).map((i) => i.appid).filter((app) => !skip.has(app));
}

export interface StoreItem {
  name: string | null;
  /** Most used first, at most 20. */
  tags: string[];
}

/** Store names and tags. Apps that left the store are missing or have no tags. */
export async function fetchStoreItems(appIds: number[]): Promise<Map<number, StoreItem>> {
  const { tags } = await steam<{ tags: { tagid: number; name: string }[] }>("IStoreService/GetTagList", { language: "english" });
  const tagNames = new Map(tags.map((t) => [t.tagid, t.name]));
  const unique = [...new Set(appIds)];
  const items = new Map<number, StoreItem>();
  for (let i = 0; i < unique.length; i += ITEMS_PER_REQUEST) {
    const input = {
      ids: unique.slice(i, i + ITEMS_PER_REQUEST).map((appid) => ({ appid })),
      context: { language: "english", country_code: "US" },
      data_request: { include_tag_count: 20 },
    };
    const { store_items = [] } = await steam<{ store_items?: { id: number; name?: string; tags?: { tagid: number; weight: number }[] }[] }>(
      "IStoreBrowseService/GetItems",
      { input_json: JSON.stringify(input) },
    );
    for (const item of store_items) {
      const ranked = [...(item.tags ?? [])].sort((a, b) => b.weight - a.weight);
      items.set(item.id, { name: item.name ?? null, tags: ranked.map((t) => tagNames.get(t.tagid)).filter((n): n is string => !!n) });
    }
  }
  return items;
}
