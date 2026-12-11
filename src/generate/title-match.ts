// Ranking shared by the IGDB and BGG lookups: name match first, then popularity.

/** Lowercase letters and digits only, so "Baldur's Gate 3" and "Baldurs-Gate-3" compare equal. */
export function normalizeTitle(s: string): string {
  return s
    .normalize("NFKD")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]/g, "");
}

/** How closely `name` matches `title`: 2 exact, 1 title plus subtitle, 0 other. */
export function nameTier(name: string, title: string): number {
  if (normalizeTitle(name) === normalizeTitle(title)) return 2;
  // "No More Heroes 2" → "No More Heroes 2: Desperate Struggle", but not "No More Heroes 20".
  const subtitled = new RegExp(`^${escapeRegExp(title.trim())}\\s*[:\\-–—(]`, "i");
  return subtitled.test(name.trim()) ? 1 : 0;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface Ranked<T> {
  /** Best first. */
  ranked: T[];
  /** Set when one candidate clearly beats the rest and needs no human check. */
  confident: T | null;
}

export function rankByTitle<T>(
  candidates: T[],
  title: string,
  nameOf: (c: T) => string,
  popularityOf: (c: T) => number,
): Ranked<T> {
  const tier = (c: T) => nameTier(nameOf(c), title);
  const ranked = [...candidates].sort((a, b) => tier(b) - tier(a) || popularityOf(b) - popularityOf(a));

  const top = ranked[0];
  let confident: T | null = null;
  if (top && tier(top) > 0) {
    const sameTier = ranked.filter((c) => tier(c) === tier(top));
    const first = popularityOf(top);
    const second = sameTier[1] ? popularityOf(sameTier[1]) : 0;
    // Alone at its match level, or clearly the well-known one among homonyms.
    if (sameTier.length === 1 || (first >= 10 && first >= second * 5)) confident = top;
  }
  return { ranked, confident };
}
