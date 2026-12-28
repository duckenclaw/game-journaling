import { missingCalendarVariables } from "../../src/calendar/google.js";
import { appConfigured } from "../../src/content/github.js";
import { signInEnabled } from "./auth.server";
import { githubEnabled } from "./content.server";

export interface Service {
  name: string;
  use: string;
  /** Variables that aren't set. Whether the values work only shows when the service is used. */
  missing: string[];
}

const unset = (...names: string[]) => names.filter((name) => !process.env[name]?.trim());

/** What the site is connected to. Names of variables only, never their values. */
export function services(): Service[] {
  return [
    {
      name: "GitHub",
      use: "publishing pages and proposals",
      missing: appConfigured() || githubEnabled() ? [] : unset("GITHUB_REPO", "GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY"),
    },
    { name: "GitHub sign-in", use: "accounts", missing: signInEnabled() ? [] : unset("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "SESSION_SECRET") },
    { name: "IGDB", use: "adding video games, release dates", missing: unset("TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET") },
    { name: "BoardGameGeek", use: "adding tabletop games", missing: unset("BGG_TOKEN") },
    { name: "Steam", use: "hours, library and wishlist", missing: unset("STEAM_API_KEY", "STEAM_ID") },
    { name: "Google Calendar", use: "release calendar", missing: missingCalendarVariables() },
  ];
}
