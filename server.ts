import { app, ensureReady, startServer } from "./backend/src/server.ts";

await ensureReady();

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/server.ts")) {
  await startServer();
}

export default app;
