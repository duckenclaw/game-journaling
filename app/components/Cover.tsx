import { coverSrcSet, coverUrl } from "../lib/igdb";

interface Props {
  /** IGDB image_id. */
  id: string | null;
  /** Full image URL, for covers that don't come from IGDB (BoardGameGeek). */
  src?: string | null;
  title: string;
  size?: "card" | "hero" | "thumb";
}

/** Cover at 3:4 from IGDB or BGG, or a lettered placeholder when the game has neither yet. */
export function Cover({ id, src, title, size = "card" }: Props) {
  if (!id && src) {
    return (
      <img
        className={`cover cover-${size}`}
        src={src}
        alt=""
        loading={size === "hero" ? "eager" : "lazy"}
        decoding="async"
        width={264}
        height={352}
      />
    );
  }
  if (!id) {
    return (
      <div className={`cover cover-${size} cover-empty`} aria-hidden="true">
        <span>{title}</span>
      </div>
    );
  }
  return (
    <img
      className={`cover cover-${size}`}
      src={coverUrl(id, size === "thumb" ? "t_cover_small" : "t_cover_big")}
      srcSet={size === "thumb" ? undefined : coverSrcSet(id)}
      alt=""
      loading={size === "hero" ? "eager" : "lazy"}
      decoding="async"
      width={264}
      height={352}
    />
  );
}
