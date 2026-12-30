import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("u/:handle", "routes/library.tsx"),
  route("games/:slug", "routes/game.tsx"),
  route("games/:slug/:entity", "routes/entity.tsx"),
  route("mechanics", "routes/mechanics.tsx"),
  route("mechanics/:slug", "routes/mechanic.tsx"),
  route("graph", "routes/graph.tsx"),
  route("graph/node", "routes/graph-node.ts"),
  route("edit/*", "routes/edit.tsx"),
  route("search", "routes/search.tsx"),
  route("random", "routes/random.ts"),
  route("healthz", "routes/healthz.ts"),

  // Contributing
  route("proposals", "routes/proposals.tsx"),
  route("proposals/:id", "routes/proposal.tsx"),

  // Accounts
  route("sign-in", "routes/sign-in.tsx"),
  route("sign-out", "routes/sign-out.ts"),
  route("auth/callback/github", "routes/auth-callback.ts"),

  // Content pipeline and admin
  route("hooks/github", "routes/hooks.github.ts"),
  route("admin", "routes/admin/dashboard.tsx"),
  route("admin/review", "routes/admin/review.tsx"),
  route("admin/people", "routes/admin/people.tsx"),
  route("admin/login", "routes/admin/login.tsx"),
  route("admin/list/export", "routes/admin/list-export.ts"),
  route("admin/list/:slug", "routes/admin/list-entry.tsx"),
  route("admin/calendar", "routes/admin/calendar.tsx"),
  route("admin/steam", "routes/admin/steam.tsx"),
  route("admin/games/new", "routes/admin/new-game.tsx"),
  route("admin/mechanics/new", "routes/admin/new-mechanic.tsx"),
  route("admin/entities/new", "routes/admin/new-entity.tsx"),
] satisfies RouteConfig;
