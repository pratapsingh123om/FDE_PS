try { process.loadEnvFile?.(".env"); } catch { /* .env is optional */ }

export {};

const { createApplication } = await import("./app.js");
const { config } = await import("./config.js");
const { safeLog } = await import("./privacy.js");

const { app } = await createApplication();
const server = app.listen(config.port, "127.0.0.1", () => {
  safeLog("info", "Relay API listening", { port: config.port, evalHooksEnabled: config.evalHooksEnabled });
});

const shutdown = () => server.close(() => process.exit(0));
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
