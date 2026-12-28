import { Link } from "react-router";
import { formatHours, formatPlaytime, STATUS_LABELS } from "../lib/format";
import { Cover } from "./Cover";

interface Props {
  slug: string;
  title: string;
  cover: string | null;
  image?: string | null;
  status?: string | null;
  platform?: string | null;
  mechanicCount?: number;
  hours?: number | null;
  minutesPlayed?: number | null;
}

export function GameCard({ slug, title, cover, image, status, platform, mechanicCount = 0, hours, minutesPlayed }: Props) {
  return (
    <Link className="card" to={`/games/${slug}`}>
      <Cover id={cover} src={image} title={title} />
      {mechanicCount > 0 && (
        <span className="card-badge" title={`${mechanicCount} mechanic write-up${mechanicCount === 1 ? "" : "s"}`}>
          {mechanicCount}
        </span>
      )}
      <span className="card-title">{title}</span>
      {(status || platform) && (
        <span className="card-meta">
          {status && <span className={`dot dot-${status.replace(" ", "-")}`} />}
          {[status && STATUS_LABELS[status], platform].filter(Boolean).join(" · ")}
        </span>
      )}
      {!!minutesPlayed && (
        <span className="card-time" title="Time I've played on Steam">
          {formatPlaytime(minutesPlayed)} played
        </span>
      )}
      {hours != null && (
        <span className="card-time" title="Main story + side content (IGDB time to beat)">
          {formatHours(hours)} to finish
        </span>
      )}
    </Link>
  );
}
