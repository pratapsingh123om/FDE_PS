import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { safeLog } from "./privacy.js";

interface Secrets { tmsApiKey?: string; tenantName?: string }

export class SecretStore {
  private secrets: Secrets = {};
  constructor(private readonly filePath: string) {}

  async init() {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    try { this.secrets = JSON.parse(await readFile(this.filePath, "utf8")); } catch { this.secrets = {}; }
  }

  getTmsKey(envKey = "") { return envKey || this.secrets.tmsApiKey || ""; }

  async ensureSandboxKey(baseUrl: string, envKey: string, create: boolean) {
    const existing = this.getTmsKey(envKey);
    if (existing || !create) return existing;
    const tenantName = `relay-local-${new Date().toISOString().slice(0, 10)}-${crypto.randomUUID().slice(0, 8)}`;
    const response = await fetch(`${baseUrl}/v1/sandbox/tenants`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: tenantName }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) throw new Error(`Could not create sandbox tenant (${response.status})`);
    const body = await response.json() as Record<string, unknown>;
    const key = String(body.api_key ?? body.key ?? body.token ?? "");
    if (!key) throw new Error("Sandbox response did not contain an API key");
    this.secrets = { tmsApiKey: key, tenantName };
    await writeFile(this.filePath, JSON.stringify(this.secrets, null, 2), { encoding: "utf8", mode: 0o600 });
    safeLog("info", "Created local TMS sandbox tenant", { tenantName });
    return key;
  }
}
