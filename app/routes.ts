import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("u/:handle", "routes/library.tsx"),
  route("games/:slug", "routes/game.tsx"),
  route("games/:slug/:entity", "routes/entity.tsx"),
  route("mechanics", "routes/mechanics.tsx"),
  route("mechanics/:slug", "routes/mechanic.tsx"),
  route("edit/*", "routes/edit.tsx"),
  route("search", "routes/search.tsx"),
  route("random", "routes/random.ts"),
  route("healthz", "routes/healthz.ts"),

  // Content pipeline and owner-only admin
  route("hooks/github", "routes/hooks.github.ts"),
  route("admin", "routes/admin/dashboard.tsx"),
  route("admin/login", "routes/admin/login.tsx"),
  route("admin/logout", "routes/admin/logout.ts"),
  route("admin/list/export", "routes/admin/list-export.ts"),
  route("admin/list/:slug", "routes/admin/list-entry.tsx"),
  route("admin/steam", "routes/admin/steam.tsx"),
  route("admin/games/new", "routes/admin/new-game.tsx"),
  route("admin/mechanics/new", "routes/admin/new-mechanic.tsx"),
  route("admin/entities/new", "routes/admin/new-entity.tsx"),
] satisfies RouteConfig;
