import { sql } from "drizzle-orm";
import {
  pgTable,
  pgEnum,
  type AnyPgColumn,
  serial,
  integer,
  text,
  timestamp,
  index,
  primaryKey,
  uniqueIndex,
  boolean,
  real,
} from "drizzle-orm/pg-core";
import { ENTITY_KINDS } from "../content/categories";

// Every entity has a surrogate id and a unique slug, so pages can be renamed and many
// people can write about the same game without the slug being the identity.

const timestamps = {
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/** Slugs this page had before it was renamed; old links redirect. */
const formerNames = text("former_names").array().notNull().default([]);

// ──────────────────────────────────────────────
// Users
// ──────────────────────────────────────────────

/** What someone may do: new people propose edits, trusted ones publish, maintainers approve, blocked ones only read. */
export const userRole = pgEnum("user_role", ["new", "trusted", "maintainer", "blocked"]);

/** The owner's row comes from sync (WIKI_OWNER); everyone else's from their first GitHub sign-in. */
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  handle: text("handle").notNull().unique(), // URL handle, e.g. "sen" → /u/sen
  displayName: text("display_name"),
  role: userRole("role").notNull().default("new"),
  githubLogin: text("github_login"), // can change on GitHub; the lasting id is in accounts
  email: text("email").unique(), // GitHub's no-reply address, never a real one
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"), // the sign-in library wants the column; stays empty
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
});

const ownedByUser = {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
};

/** Signed-in browsers. The address and browser columns belong to the sign-in library and stay empty. */
export const sessions = pgTable(
  "sessions",
  {
    ...ownedByUser,
    token: text("token").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** Which GitHub account belongs to which user. The token and password columns stay empty. */
export const accounts = pgTable(
  "accounts",
  {
    ...ownedByUser,
    providerId: text("provider_id").notNull(), // "github"
    accountId: text("account_id").notNull(), // GitHub's numeric user id
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
  },
  (t) => [index("accounts_user_idx").on(t.userId), uniqueIndex("accounts_provider_idx").on(t.providerId, t.accountId)],
);

/** One-time codes, which signing in with GitHub doesn't use. The sign-in library checks that the table exists. */
export const verifications = pgTable("verifications", {
  id: serial("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
});

export const proposalState = pgEnum("proposal_state", ["open", "merged", "closed"]);

/**
 * Edits waiting for a maintainer. The text itself is on GitHub, in a branch with a pull request;
 * this remembers whose it is and which page it's for.
 */
export const proposals = pgTable(
  "proposals",
  {
    id: serial("id").primaryKey(),
    authorId: integer("author_id").references(() => users.id, { onDelete: "set null" }),
    address: text("address").notNull(), // the page's address without the first slash: "games/Neva"
    title: text("title").notNull(),
    summary: text("summary"),
    isNew: boolean("is_new").notNull(), // a page that doesn't exist yet
    branch: text("branch").notNull(),
    pull: integer("pull").notNull().unique(),
    state: proposalState("state").notNull().default("open"),
    note: text("note"), // what the maintainer asked for, or why it was declined
    reviewerId: integer("reviewer_id").references(() => users.id, { onDelete: "set null" }),
    headSha: text("head_sha").notNull(), // newest commit of the proposal
    mainSha: text("main_sha").notNull(), // the main branch it was written on
    baseBlob: text("base_blob").notNull(), // Git's id of the page as it was then; empty for a new page
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    index("proposals_state_idx").on(t.state),
    // One open proposal per person and page: editing again changes the same one.
    uniqueIndex("proposals_open_idx").on(t.authorId, t.address).where(sql`state = 'open'`),
  ],
);

// ──────────────────────────────────────────────
// Entity tables
// ──────────────────────────────────────────────

export const designers = pgTable("designers", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  overviewMd: text("overview_md"),
  sourceFile: text("source_file"),
  ...timestamps,
});

export const studios = pgTable("studios", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  directorId: integer("director_id").references(() => designers.id, { onDelete: "set null" }),
  overviewMd: text("overview_md"),
  sourceFile: text("source_file"),
  ...timestamps,
});

export const publishers = pgTable("publishers", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  overviewMd: text("overview_md"),
  sourceFile: text("source_file"),
  ...timestamps,
});

/** Facts about a game, shared by everyone. Personal status lives in library_entries. */
export const games = pgTable(
  "games",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull().unique(), // filename stem, e.g. "Atomic-Heart"
    title: text("title").notNull(),
    igdbId: integer("igdb_id").unique(),
    coverImageId: text("cover_image_id"), // IGDB image_id for images.igdb.com
    bggId: integer("bgg_id").unique(), // BoardGameGeek thing id, for tabletop games
    imageUrl: text("image_url"), // full cover URL when it isn't an IGDB image (BGG)
    steamIds: integer("steam_ids").array().notNull().default([]), // app ids; editions of one game share a page
    steamTags: text("steam_tags").array().notNull().default([]), // what players tag it with in the store, most used first

    engine: text("engine"),
    release: text("release"), // YYYY-MM-DD
    releasePrecision: text("release_precision"), // day | month | quarter | year | tba
    releaseHuman: text("release_human"), // e.g. "Q4 2026"
    approximateHours: real("approximate_hours"), // main + sides, from IGDB time to beat
    directorId: integer("director_id").references(() => designers.id, { onDelete: "set null" }),

    genres: text("genres").array().notNull().default([]),
    modes: text("modes").array().notNull().default([]),
    tags: text("tags").array().notNull().default([]),
    perspectives: text("perspectives").array().notNull().default([]),
    designers: text("designers").array().notNull().default([]), // tabletop: people from BGG

    gameplayMd: text("gameplay_md"),
    synopsisMd: text("synopsis_md"),

    formerNames,

    sourceFile: text("source_file"),
    ...timestamps,
  },
  (table) => [index("games_release_idx").on(table.release)],
);

export const gameStatus = pgEnum("game_status", ["finished", "playing", "played", "bought", "not started"]);

/** One person's relationship with a game: their status, platform and review. */
export const libraryEntries = pgTable(
  "library_entries",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Restrict: removing a page must never remove what someone wrote on their list.
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "restrict" }),
    status: gameStatus("status"),
    platform: text("platform"),
    minutesPlayed: integer("minutes_played"), // from Steam; null when Steam doesn't know
    reviewMd: text("review_md"),
    notesMd: text("notes_md"),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.gameId] }),
    index("library_entries_status_idx").on(table.userId, table.status),
  ],
);

export const mechanics = pgTable("mechanics", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  aliases: text("aliases").array().notNull().default([]),
  tags: text("tags").array().notNull().default([]),
  /** One of MECHANIC_CATEGORIES; free text in the DB so new categories need no migration. */
  category: text("category"),
  definitionMd: text("definition_md"),
  formerNames,
  createdBy: integer("created_by").references(() => users.id, { onDelete: "set null" }),
  sourceFile: text("source_file"),
  ...timestamps,
});

// drizzle-kit loads this file with a plain require, so imports here stay extensionless.
export { MECHANIC_CATEGORIES, type MechanicCategory } from "../content/categories";

/** Things with an in-world identity that belong to one game: enemies, bosses, obstacles. */
export const entityKind = pgEnum("entity_kind", ENTITY_KINDS);

export const entities = pgTable(
  "entities",
  {
    id: serial("id").primaryKey(),
    /** "<Game>/<Name>", from lib/entities/<Game>/<Name>.md */
    slug: text("slug").notNull().unique(),
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    kind: entityKind("kind").notNull(),
    title: text("title").notNull(),
    variantOfId: integer("variant_of_id").references((): AnyPgColumn => entities.id, { onDelete: "set null" }),
    descriptionMd: text("description_md"),
    behaviourMd: text("behaviour_md"),
    counterplayMd: text("counterplay_md"),
    notesMd: text("notes_md"),
    formerNames,
    authorId: integer("author_id").references(() => users.id, { onDelete: "set null" }),
    sourceFile: text("source_file"),
    ...timestamps,
  },
  (table) => [index("entities_game_idx").on(table.gameId)],
);

// ──────────────────────────────────────────────
// Junction tables
// ──────────────────────────────────────────────

/** How a mechanic is used in a specific game: the core unit of the wiki. */
export const gameMechanics = pgTable(
  "game_mechanics",
  {
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    mechanicId: integer("mechanic_id")
      .notNull()
      .references(() => mechanics.id, { onDelete: "cascade" }),
    bodyMd: text("body_md"),
    authorId: integer("author_id").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.gameId, table.mechanicId] }),
    index("game_mechanics_mechanic_idx").on(table.mechanicId),
  ],
);

export const mechanicRelations = pgTable(
  "mechanic_relations",
  {
    mechanicId: integer("mechanic_id")
      .notNull()
      .references(() => mechanics.id, { onDelete: "cascade" }),
    relatedId: integer("related_id")
      .notNull()
      .references(() => mechanics.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.mechanicId, table.relatedId] })],
);

/** game <-> studio (from game.developer AND studio.games) */
export const gameDevelopers = pgTable(
  "game_developers",
  {
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    studioId: integer("studio_id")
      .notNull()
      .references(() => studios.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.studioId] })],
);

/** game <-> publisher (from game.publisher AND publisher.games) */
export const gamePublishers = pgTable(
  "game_publishers",
  {
    gameId: integer("game_id")
      .notNull()
      .references(() => games.id, { onDelete: "cascade" }),
    publisherId: integer("publisher_id")
      .notNull()
      .references(() => publishers.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.gameId, table.publisherId] })],
);

/** publisher <-> studio (from publisher.studios) */
export const publisherStudios = pgTable(
  "publisher_studios",
  {
    publisherId: integer("publisher_id")
      .notNull()
      .references(() => publishers.id, { onDelete: "cascade" }),
    studioId: integer("studio_id")
      .notNull()
      .references(() => studios.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.publisherId, table.studioId] })],
);

/** studio <-> studio (from studio.studios — subsidiaries/related) */
export const relatedStudios = pgTable(
  "related_studios",
  {
    studioId: integer("studio_id")
      .notNull()
      .references(() => studios.id, { onDelete: "cascade" }),
    relatedStudioId: integer("related_studio_id")
      .notNull()
      .references(() => studios.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.studioId, table.relatedStudioId] })],
);

/** entity <-> mechanic (from entity.mechanics) */
export const entityMechanics = pgTable(
  "entity_mechanics",
  {
    entityId: integer("entity_id")
      .notNull()
      .references(() => entities.id, { onDelete: "cascade" }),
    mechanicId: integer("mechanic_id")
      .notNull()
      .references(() => mechanics.id, { onDelete: "cascade" }),
  },
  (table) => [
    primaryKey({ columns: [table.entityId, table.mechanicId] }),
    index("entity_mechanics_mechanic_idx").on(table.mechanicId),
  ],
);

export type EntityKind = (typeof entityKind.enumValues)[number];
export type GameStatus = (typeof gameStatus.enumValues)[number];
