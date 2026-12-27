import type { IncomingMessage, ServerResponse } from "node:http";
import { createApplication } from "../server/app.js";
import { config } from "../server/config.js";

let application: ReturnType<typeof createApplication> | undefined;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  // Some runtimes forward the original path, others forward the rewrite destination.
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.searchParams.get("relayPath");
  if (url.pathname === "/api/index" && path) req.url = "/api/" + path.replace(/^\/+/, "");
  try {
    if (!config.databaseUrl || !config.opsToken || !config.relaySecret) {
      throw new Error("Missing hosted configuration");
    }
    application ??= createApplication();
    const { app } = await application;
    app(req, res);
  } catch {
    application = undefined;
    res.writeHead(503, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify({ error: "Relay backend unavailable. Check database and server configuration." }));
  }
}
