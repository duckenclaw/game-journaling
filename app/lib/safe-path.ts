/** A path on this site, or the fallback, so "where to go next" can't lead to another site. */
export function safePath(next: string | null | undefined, fallback = "/"): string {
  if (!next?.startsWith("/")) return fallback;
  const base = "http://site.invalid";
  try {
    const url = new URL(next, base); // reads "//evil.com" and "/\evil.com" the way browsers do
    const path = url.pathname + url.search + url.hash;
    return url.origin === base && !path.startsWith("//") ? path : fallback;
  } catch {
    return fallback;
  }
}
