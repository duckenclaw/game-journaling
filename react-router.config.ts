import type { Config } from "@react-router/dev/config";

export default {
  appDirectory: "app",
  ssr: true,
  // Railway terminates HTTPS, so the server sees http:// while browsers send an https:// Origin.
  // Without this, React Router rejects every form submit as cross-origin (400 Bad Request).
  allowedActionOrigins: ["wiki.duckenclaw.eu", "*.up.railway.app"],
} satisfies Config;
