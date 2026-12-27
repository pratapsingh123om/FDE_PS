import path from "node:path";

const bool = (value: string | undefined, fallback: boolean) =>
  value == null ? fallback : value.toLowerCase() === "true";

export const config = {
  port: Number(process.env.PORT ?? 8787),
  evalHooksEnabled: bool(process.env.EVAL_HOOKS_ENABLED, true),
  tmsBaseUrl: process.env.TMS_BASE_URL ?? "https://d2fx6o52qv8n2b.cloudfront.net",
  tmsApiKey: process.env.TMS_API_KEY ?? "",
  autoCreateSandbox: bool(process.env.AUTO_CREATE_SANDBOX, true),
  autoSyncTms: bool(process.env.AUTO_SYNC_TMS, false),
  autoStartNdr: bool(process.env.AUTO_START_NDR, false),
  opsToken: process.env.OPS_TOKEN ?? "",
  tmsPollIntervalMs: Number(process.env.TMS_POLL_INTERVAL_MS ?? 900_000),
  reminderAfterMs: Number(process.env.DEMO_MODE === "true" ? 20_000 : process.env.REMINDER_AFTER_MS ?? 1_800_000),
  handoffAfterMs: Number(process.env.DEMO_MODE === "true" ? 20_000 : process.env.HANDOFF_AFTER_MS ?? 1_800_000),
  runtimePath: path.resolve("data/runtime.json"),
  secretsPath: path.resolve("data/runtime-secrets.json"),
  seedPath: path.resolve("ndr_events.jsonl"),
  brandConfigPath: path.resolve("config/brands.json"),
  webDistPath: path.resolve("dist"),
};
