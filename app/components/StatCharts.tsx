import { useState } from "react";
import { Link } from "react-router";
import { STATUS_LABELS } from "../lib/format";
import { formatTotalHours, type LibraryStats, type StatRow } from "../lib/stats";

// Bar charts in plain HTML: they need no script to show, and each bar is labelled in text.

interface Bar {
  key: string;
  label: string;
  value: number;
  /** The number at the end of the bar. */
  shown: string;
  /** Everything about the bar, on hover and for screen readers. */
  detail: string;
  to?: string;
  /** Class with the bar's colour, when it isn't the usual green. */
  color?: string;
}

function BarChart({ title, note, bars }: { title: string; note?: string; bars: Bar[] }) {
  if (!bars.length) return null;
  const max = Math.max(...bars.map((b) => b.value)) || 1;
  return (
    <figure className="chart">
      <figcaption>
        {title}
        {note && <span className="chart-note"> {note}</span>}
      </figcaption>
      <ul>
        {bars.map((b) => {
          const row = (
            <>
              <span className="bar-label">{b.label}</span>
              <span className="bar-line" aria-hidden="true">
                {b.value > 0 && <span className={`bar-fill ${b.color ?? ""}`} style={{ width: `${(b.value / max) * 100}%` }} />}
                <span className="bar-value">{b.shown}</span>
              </span>
              <span className="bar-tip">{b.detail}</span>
            </>
          );
          return (
            <li key={b.key}>
              {b.to ? (
                <Link className="bar-row" to={b.to} preventScrollReset={b.to.startsWith("?")}>
                  {row}
                </Link>
              ) : (
                <div className="bar-row">{row}</div>
              )}
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

const ROWS = 8;
const games = (n: number) => `${n} game${n === 1 ? "" : "s"}`;

type Measure = "games" | "hours";

function groupBars(rows: StatRow[], measure: Measure, href?: (name: string) => string): Bar[] {
  return [...rows]
    .sort((a, b) => b[measure] - a[measure]) // stable, so the usual order settles ties
    .filter((r) => r[measure] > 0)
    .slice(0, ROWS)
    .map((r) => ({
      key: r.name,
      label: r.name,
      value: r[measure],
      shown: measure === "games" ? String(r.games) : formatTotalHours(r.hours),
      detail: `${games(r.games)}, ${r.hours ? `about ${formatTotalHours(r.hours)}` : "no hours known"}`,
      to: href?.(r.name),
    }));
}

interface Props {
  stats: LibraryStats;
  statusHref: (status: string) => string;
  genreHref: (genre: string) => string;
  platformHref: (platform: string) => string;
}

export function StatCharts({ stats, statusHref, genreHref, platformHref }: Props) {
  const [measure, setMeasure] = useState<Measure>("games");
  const groups = [
    { title: "Genres", rows: stats.byGenre, href: genreHref },
    { title: "Platforms", rows: stats.byPlatform, href: platformHref },
    { title: "Studios", rows: stats.byStudio },
    { title: "Publishers", rows: stats.byPublisher },
  ];
  return (
    <>
      <dl className="stat-tiles">
        <div>
          <dt>On my list</dt>
          <dd>{stats.total.toLocaleString("en-US")}</dd>
        </div>
        <div>
          <dt>Finished</dt>
          <dd>{stats.finished.toLocaleString("en-US")}</dd>
        </div>
        {stats.hours > 0 && (
          <div>
            <dt>Time in finished games</dt>
            <dd>~{formatTotalHours(stats.hours)}</dd>
          </div>
        )}
        {stats.hoursPlayed > 0 && (
          <div>
            <dt>Time in all games</dt>
            <dd>~{formatTotalHours(stats.hoursPlayed)}</dd>
          </div>
        )}
      </dl>

      <div className="charts">
        <BarChart
          title="By status"
          bars={stats.byStatus.map((s) => ({
            key: s.status,
            label: STATUS_LABELS[s.status],
            value: s.games,
            shown: String(s.games),
            detail: `${games(s.games)}, ${Math.round((s.games / stats.total) * 100)}% of the list`,
            to: statusHref(s.status),
            color: `dot-${s.status.replace(" ", "-")}`,
          }))}
        />
        <BarChart
          title="Most played"
          note="in hours"
          bars={stats.mostPlayed.map((g) => ({
            key: g.slug,
            label: g.title,
            value: g.hours,
            shown: `${g.estimated ? "~" : ""}${formatTotalHours(g.hours)}`,
            detail: `${formatTotalHours(g.hours)} ${g.estimated ? "estimated" : "on Steam"}${g.status ? `, ${STATUS_LABELS[g.status].toLowerCase()}` : ""}`,
            to: `/games/${encodeURIComponent(g.slug)}`,
          }))}
        />
      </div>

      {stats.finished > 0 && (
        <>
          <div className="charts-head">
            <h3>What I finish</h3>
            <div className="segmented" role="group" aria-label="Measure by">
              {(["games", "hours"] as const).map((m) => (
                <button key={m} type="button" aria-pressed={measure === m} onClick={() => setMeasure(m)}>
                  {m === "games" ? "Games" : "Hours"}
                </button>
              ))}
            </div>
          </div>
          <input id="more-stats" type="checkbox" className="fold-switch" />
          <label htmlFor="more-stats" className="fold-label">
            By genre, platform, studio and publisher
          </label>
          <div className="charts fold">
            {groups.map((g) => (
              <BarChart
                key={g.title}
                title={g.title}
                note={g.rows.length > ROWS ? `top ${ROWS} of ${g.rows.length}` : undefined}
                bars={groupBars(g.rows, measure, g.href)}
              />
            ))}
          </div>
          <p className="small muted">
            A finished game counts once in each of its genres, studios and publishers. Hours are what I played on Steam, or else an
            estimate for the main story and side content
            {stats.timed < stats.finished && `; ${games(stats.finished - stats.timed)} with neither add no hours`}.
          </p>
        </>
      )}
    </>
  );
}
