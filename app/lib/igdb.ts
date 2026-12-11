// https://api-docs.igdb.com/#images — covers are served straight from IGDB's CDN.
export type CoverSize = "t_cover_small" | "t_cover_big" | "t_720p";

export function coverUrl(imageId: string, size: CoverSize = "t_cover_big"): string {
  return `https://images.igdb.com/igdb/image/upload/${size}/${imageId}.jpg`;
}

export function coverSrcSet(imageId: string): string {
  return `${coverUrl(imageId, "t_cover_big")} 1x, https://images.igdb.com/igdb/image/upload/t_cover_big_2x/${imageId}.jpg 2x`;
}
