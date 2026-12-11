import { relations } from "drizzle-orm";
import {
  users,
  games,
  studios,
  publishers,
  designers,
  libraryEntries,
  mechanics,
  gameMechanics,
  mechanicRelations,
  gameDevelopers,
  gamePublishers,
  publisherStudios,
  relatedStudios,
  entities,
  entityMechanics,
} from "./schema.js";

// ── Users ───────────────────────────────────

export const usersRelations = relations(users, ({ many }) => ({
  library: many(libraryEntries),
}));

// ── Games ───────────────────────────────────

export const gamesRelations = relations(games, ({ one, many }) => ({
  director: one(designers, {
    fields: [games.directorId],
    references: [designers.id],
  }),
  developers: many(gameDevelopers),
  publishers: many(gamePublishers),
  mechanics: many(gameMechanics),
  libraryEntries: many(libraryEntries),
}));

export const libraryEntriesRelations = relations(libraryEntries, ({ one }) => ({
  user: one(users, { fields: [libraryEntries.userId], references: [users.id] }),
  game: one(games, { fields: [libraryEntries.gameId], references: [games.id] }),
}));

// ── Mechanics ───────────────────────────────

export const mechanicsRelations = relations(mechanics, ({ one, many }) => ({
  creator: one(users, { fields: [mechanics.createdBy], references: [users.id] }),
  games: many(gameMechanics),
  related: many(mechanicRelations, { relationName: "from" }),
}));

export const gameMechanicsRelations = relations(gameMechanics, ({ one }) => ({
  game: one(games, { fields: [gameMechanics.gameId], references: [games.id] }),
  mechanic: one(mechanics, { fields: [gameMechanics.mechanicId], references: [mechanics.id] }),
  author: one(users, { fields: [gameMechanics.authorId], references: [users.id] }),
}));

export const mechanicRelationsRelations = relations(mechanicRelations, ({ one }) => ({
  mechanic: one(mechanics, {
    fields: [mechanicRelations.mechanicId],
    references: [mechanics.id],
    relationName: "from",
  }),
  related: one(mechanics, {
    fields: [mechanicRelations.relatedId],
    references: [mechanics.id],
  }),
}));

// ── Studios / publishers / designers ────────

export const studiosRelations = relations(studios, ({ one, many }) => ({
  director: one(designers, {
    fields: [studios.directorId],
    references: [designers.id],
  }),
  games: many(gameDevelopers),
  publishers: many(publisherStudios),
}));

export const publishersRelations = relations(publishers, ({ many }) => ({
  games: many(gamePublishers),
  studios: many(publisherStudios),
}));

export const designersRelations = relations(designers, () => ({}));

// ── Junction tables ─────────────────────────

export const gameDevelopersRelations = relations(gameDevelopers, ({ one }) => ({
  game: one(games, { fields: [gameDevelopers.gameId], references: [games.id] }),
  studio: one(studios, { fields: [gameDevelopers.studioId], references: [studios.id] }),
}));

export const gamePublishersRelations = relations(gamePublishers, ({ one }) => ({
  game: one(games, { fields: [gamePublishers.gameId], references: [games.id] }),
  publisher: one(publishers, { fields: [gamePublishers.publisherId], references: [publishers.id] }),
}));

export const publisherStudiosRelations = relations(publisherStudios, ({ one }) => ({
  publisher: one(publishers, { fields: [publisherStudios.publisherId], references: [publishers.id] }),
  studio: one(studios, { fields: [publisherStudios.studioId], references: [studios.id] }),
}));

export const relatedStudiosRelations = relations(relatedStudios, ({ one }) => ({
  studio: one(studios, { fields: [relatedStudios.studioId], references: [studios.id] }),
  relatedStudio: one(studios, { fields: [relatedStudios.relatedStudioId], references: [studios.id] }),
}));

export const entitiesRelations = relations(entities, ({ one, many }) => ({
  game: one(games, { fields: [entities.gameId], references: [games.id] }),
  mechanics: many(entityMechanics),
}));

export const entityMechanicsRelations = relations(entityMechanics, ({ one }) => ({
  entity: one(entities, { fields: [entityMechanics.entityId], references: [entities.id] }),
  mechanic: one(mechanics, { fields: [entityMechanics.mechanicId], references: [mechanics.id] }),
}));
