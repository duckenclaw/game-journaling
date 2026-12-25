import { desc, eq, isNotNull } from "drizzle-orm";
import type { Database } from "../db/index.js";
import { userRole, users } from "../db/schema.js";
import type { Role } from "./auth.js";

export const ROLES = userRole.enumValues;

export const listPeople = (db: Database) =>
  db
    .select({ id: users.id, handle: users.handle, login: users.githubLogin, name: users.displayName, role: users.role, since: users.createdAt })
    .from(users)
    .where(isNotNull(users.githubLogin))
    .orderBy(desc(users.createdAt));

/** Give someone a role. Returns why not, if it isn't allowed. Only the owner decides who is a maintainer. */
export async function setRole(db: Database, by: { owner: boolean }, userId: number, role: string, ownerHandle: string): Promise<string | null> {
  if (!(ROLES as readonly string[]).includes(role)) return "Pick one of the roles.";
  return db.transaction(async (tx) => {
    const [person] = await tx.select({ handle: users.handle, role: users.role }).from(users).where(eq(users.id, userId)).for("update");
    if (!person) return "This person doesn't exist.";
    if (person.handle === ownerHandle) return "The owner's role can't be changed.";
    if (!by.owner && [person.role, role].includes("maintainer")) return "Only the owner can choose maintainers.";
    await tx.update(users).set({ role: role as Role }).where(eq(users.id, userId));
    return null;
  });
}
