// Shared by the schema, the validators and the web app (client-safe: no imports).

export const MECHANIC_CATEGORIES = [
  "system",
  "player-move",
  "combat",
  "companion",
  "environment",
  "enemy-behaviour",
] as const;
export type MechanicCategory = (typeof MECHANIC_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<MechanicCategory, string> = {
  system: "Systems",
  "player-move": "Player moves",
  combat: "Combat",
  companion: "Companion",
  environment: "Environment",
  "enemy-behaviour": "Enemy behaviour",
};

export const ENTITY_KINDS = ["enemy", "boss", "obstacle"] as const;
export type EntityKindName = (typeof ENTITY_KINDS)[number];

export const ENTITY_KIND_LABELS: Record<EntityKindName, string> = {
  enemy: "Enemies",
  boss: "Bosses",
  obstacle: "Obstacles",
};
