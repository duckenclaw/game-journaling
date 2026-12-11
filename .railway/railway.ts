import { defineRailway, github, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "game-journaling";
export default defineRailway(() => {
  const gameJournaling = service("game-journaling", {
    source: github("duckenclaw/game-journaling", { branch: "main", checkSuites: false }),
    build: { buildCommand: "npm run build", buildEnvironment: "V3", builder: "RAILPACK", watchPatterns: ["app/**", "src/**", "drizzle/**", "public/**", "package.json", "package-lock.json", "*.config.ts", "tsconfig.json"] },
    start: "npm start",
    healthcheck: "/healthz",
    preDeploy: "npm run db:migrate",
    replicas: { "europe-west4-drams3a": 1 },
    domains: ["wiki.duckenclaw.eu"],
  });

  return project("confident-forgiveness", {
    variables: { managed: false },
    resources: [gameJournaling],
  });
});
