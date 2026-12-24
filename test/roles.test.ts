import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { listPeople, setRole } from "../src/accounts/roles.js";
import type { Database } from "../src/db/index.js";
import * as schema from "../src/db/schema.js";

test("who may change which role", async () => {
  const pg = drizzle({ client: new PGlite(), schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  const db = pg as unknown as Database;
  await db.insert(schema.users).values([
    { handle: "sen", githubLogin: "duckenclaw", role: "maintainer" },
    { handle: "ann", githubLogin: "ann" },
    { handle: "bob", githubLogin: "bob", role: "maintainer" },
  ]);
  const role = async (id: number) => (await listPeople(db)).find((p) => p.id === id)!.role;
  const owner = { owner: true };
  const maintainer = { owner: false };

  assert.equal(await setRole(db, maintainer, 2, "trusted", "sen"), null);
  assert.equal(await role(2), "trusted");
  assert.match((await setRole(db, maintainer, 2, "maintainer", "sen"))!, /Only the owner/);
  assert.match((await setRole(db, maintainer, 3, "blocked", "sen"))!, /Only the owner/);
  assert.match((await setRole(db, owner, 1, "blocked", "sen"))!, /owner's role/);
  assert.match((await setRole(db, owner, 2, "king", "sen"))!, /Pick one/);
  assert.match((await setRole(db, owner, 99, "new", "sen"))!, /doesn't exist/);
  assert.deepEqual([await role(1), await role(2), await role(3)], ["maintainer", "trusted", "maintainer"]);
  assert.equal(await setRole(db, owner, 3, "new", "sen"), null);
  assert.equal(await role(3), "new");
});
