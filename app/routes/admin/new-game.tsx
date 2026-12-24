import { Form, redirect, useActionData } from "react-router";
import type { Route } from "./+types/new-game";
import { requireAdmin } from "../../lib/auth.server";
import { commit, freshen, StagedIO } from "../../lib/content.server";
import { STATUS_LABELS, STATUSES } from "../../lib/format";
import { AdminShell, adminLinks, adminMeta, ErrorNote, field, SubmitButton } from "../../admin/ui";
import { fetchGameById, findGameCandidates } from "../../../src/igdb/client.js";
import { fetchBggThings } from "../../../src/bgg/client.js";
import {
  emptyGameData,
  findBggCandidates,
  gameTypeLabel,
  resolveIgdbGame,
  upsertCsvRow,
  writeIgdbGameFiles,
  writeTabletopFiles,
} from "../../../src/generate/game-files.js";
import { db } from "../../../src/db/index.js";
import type { GameStatus } from "../../../src/db/schema.js";
import { getEntry, setEntryFields } from "../../../src/library/entries.js";
import { getUser, OWNER } from "../../lib/db.server";
import { toSlug } from "../../../src/sync/wiki-link.js";

export const links = adminLinks;
export const meta = () => adminMeta("Add game");

type Source = "igdb" | "bgg";

interface Candidate {
  id: number;
  name: string;
  detail: string;
  image: string | null;
}

export async function loader({ request }: Route.LoaderArgs) {
  await requireAdmin(request);
  const params = new URL(request.url).searchParams;
  const q = params.get("find")?.trim() ?? "";
  const source: Source = params.get("source") === "bgg" ? "bgg" : "igdb";
  if (!q) return { q, source, candidates: [] as Candidate[], existing: null, error: null };

  // A game already on the list keeps its status and platform unless changed here.
  const owner = await getUser(OWNER);
  const entry = owner && (await getEntry(db, owner.id, toSlug(q)))?.entry;
  const existing = entry ? { status: entry.status, platform: entry.platform } : null;
  try {
    const candidates: Candidate[] =
      source === "igdb"
        ? (await findGameCandidates(q)).ranked.slice(0, 15).map((g) => ({
            id: g.id,
            name: g.name,
            detail: [
              gameTypeLabel(g.game_type),
              g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : "—",
              g.total_rating_count ? `${g.total_rating_count} ratings` : null,
            ]
              .filter(Boolean)
              .join(" · "),
            image: g.cover?.image_id ? `https://images.igdb.com/igdb/image/upload/t_cover_small/${g.cover.image_id}.jpg` : null,
          }))
        : (await findBggCandidates(q)).ranked.slice(0, 15).map((t) => ({
            id: t.id,
            name: t.name,
            detail: [t.type === "rpgitem" ? "RPG book" : "Board game", t.year ?? "—", `${t.usersRated} ratings`].join(" · "),
            image: t.thumbnail ?? t.image,
          }));
    return { q, source, candidates, existing, error: null };
  } catch (err) {
    const hint = source === "igdb" ? "Check TWITCH_CLIENT_ID/SECRET." : "Check BGG_TOKEN.";
    return { q, source, candidates: [] as Candidate[], existing, error: `Search failed: ${err instanceof Error ? err.message : err}. ${hint}` };
  }
}

export async function action({ request }: Route.ActionArgs) {
  await requireAdmin(request);
  const form = await request.formData();
  const source: Source = field(form, "source") === "bgg" ? "bgg" : "igdb";
  const pick = field(form, "pick");
  const listName = field(form, "listName");
  const status = field(form, "status");
  const platform = field(form, "platform") || (source === "bgg" ? "Tabletop" : "PC");

  if (!listName) return { error: "The list name is required: it names the file." };
  if (!(STATUSES as readonly string[]).includes(status)) return { error: "Pick a status." };
  if (!pick) return { error: "Pick a search result (or “No match”)." };
  if (/[,\n]/.test(listName) || /[,\n]/.test(platform)) return { error: "Names can't contain commas: games.csv is comma-separated." };

  try {
    await freshen();
    const io = new StagedIO();
    const slug = toSlug(listName);
    const options = { status, platform };

    if (pick === "none") {
      writeIgdbGameFiles(slug, emptyGameData(listName), options, io);
    } else if (source === "igdb") {
      const game = await fetchGameById(Number(pick));
      if (!game) return { error: `No IGDB game with id ${pick}.` };
      writeIgdbGameFiles(slug, await resolveIgdbGame(game), options, io);
    } else {
      const [thing] = await fetchBggThings([Number(pick)]);
      if (!thing) return { error: `No BGG item with id ${pick}.` };
      writeTabletopFiles(slug, thing, options, io);
    }
    upsertCsvRow(listName, status, platform, io);

    await commit(io, `Add ${listName} (${source === "igdb" ? "IGDB" : "BGG"})`);
    const owner = await getUser(OWNER);
    const saved = owner && (await getEntry(db, owner.id, slug));
    if (saved) await setEntryFields(db, owner.id, saved.game.id, { status: status as GameStatus, platform });
    return redirect(`/games/${encodeURIComponent(slug)}`);
  } catch (err) {
    return { error: `Couldn't write the game: ${err instanceof Error ? err.message : err}` };
  }
}

export default function NewGame({ loaderData }: Route.ComponentProps) {
  const { q, source, candidates, existing, error } = loaderData;
  const result = useActionData<typeof action>();

  return (
    <AdminShell title="Add or refresh a game">
      <Form method="get" className="admin-form">
        <div className="admin-row">
          <label className="admin-field">
            Game
            <input name="find" defaultValue={q} placeholder="No More Heroes 2" required />
          </label>
          <label className="admin-field" style={{ flex: "0 1 200px" }}>
            Source
            <select name="source" defaultValue={source}>
              <option value="igdb">IGDB (video games)</option>
              <option value="bgg">BoardGameGeek (tabletop)</option>
            </select>
          </label>
          <SubmitButton busy="Searching…">Search</SubmitButton>
        </div>
      </Form>

      <ErrorNote error={error} />

      {q && !error && (
        // Keyed by the query so a new search resets the picked result and defaults.
        <Form method="post" className="admin-form" key={`${source}:${q}`}>
          <input type="hidden" name="source" value={source} />
          <h2>Results for “{q}”</h2>
          <ul className="admin-candidates">
            {candidates.map((c, i) => (
              <li key={c.id}>
                <label>
                  <input type="radio" name="pick" value={c.id} defaultChecked={i === 0} />
                  {c.image ? <img src={c.image} alt="" loading="lazy" /> : <span className="admin-nocover" />}
                  <span>
                    <strong>{c.name}</strong>
                    <br />
                    <span className="admin-hint">
                      {c.detail} · id {c.id}
                    </span>
                  </span>
                </label>
              </li>
            ))}
            <li>
              <label>
                <input type="radio" name="pick" value="none" defaultChecked={!candidates.length} />
                <span className="admin-nocover" />
                <span>
                  <strong>No match</strong>
                  <br />
                  <span className="admin-hint">Write an empty file with just the title</span>
                </span>
              </label>
            </li>
          </ul>

          <div className="admin-row">
            <label className="admin-field">
              List name
              <input name="listName" defaultValue={q} required />
              <span className="admin-hint">The games.csv name; the file is named after it. Use the existing name to refresh a game (Review and Notes are kept).</span>
            </label>
          </div>
          <div className="admin-row">
            <label className="admin-field">
              Status
              <select name="status" defaultValue={existing?.status ?? "not started"}>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]} ({s})
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-field">
              Platform
              <input name="platform" defaultValue={existing?.platform ?? (source === "bgg" ? "Tabletop" : "PC")} />
            </label>
          </div>
          <ErrorNote error={result?.error} />
          <SubmitButton busy="Generating and committing…">Save game</SubmitButton>
        </Form>
      )}
    </AdminShell>
  );
}
