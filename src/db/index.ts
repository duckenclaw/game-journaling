import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";
import * as relations from "./relations.js";

const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) {
  throw new Error("Missing DATABASE_URL (e.g. postgres://postgres:postgres@localhost:5432/game_journaling)");
}

export const pool = new pg.Pool({ connectionString: DATABASE_URL });

export const db = drizzle({
  client: pool,
  schema: { ...schema, ...relations },
});

export type Database = typeof db;
