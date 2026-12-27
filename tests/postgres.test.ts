import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { expect, it, vi } from "vitest";
import { config } from "../server/config.js";
import { createApplication } from "../server/app.js";
import { TmsClient } from "../server/tms/client.js";
import type { NdrEvent } from "../server/domain.js";
import { Pool } from "pg";

// Only run against a dedicated test database. Each run uses a unique schema.
const databaseUrl = process.env.TEST_DATABASE_URL;
const schema = "relay_test_" + randomUUID().replaceAll("-", "");
const tenantKey = "test-" + randomUUID();
const auth = "Basic " + Buffer.from("ops:demo-ops").toString("base64");
const ndr: NdrEvent = {
  awb: "DLVTEST", ndr_id: "NDRTEST", brand: "Plum", reason_code: "CUSTOMER_NOT_REACHABLE",
  attempted_at: new Date().toISOString(), payment_mode: "COD",
  customer: { name: "Test", phone: "0000000000" },
  address: { line1: "Demo", city: "Delhi", pincode: "110016" },
};

it.skipIf(!databaseUrl)("Postgres persists the eval key, timeline and booking across independent servers", async () => {
  const admin = new Pool({ connectionString: databaseUrl });
  const previous = { ...config };
  const servers: Array<{close: () => Promise<void>}> = [];
  const url = new URL(databaseUrl!);
  url.searchParams.set("options", "-c search_path=" + schema);
  Object.assign(config, {
    databaseUrl: url.href, relaySecret: randomUUID(), opsToken: "demo-ops", cronSecret: "demo-cron",
    hosted: true, tmsApiKey: "", evalHooksEnabled: true, autoStartNdr: false, autoSyncTms: false,
  });
  vi.spyOn(TmsClient.prototype, "getNdr").mockResolvedValue(ndr);
  vi.spyOn(TmsClient.prototype, "getShipment").mockResolvedValue({ status: "NDR" });
  const write = vi.spyOn(TmsClient.prototype, "write").mockResolvedValue({ result: {}, reconciled: false });
  try {
    await admin.query("CREATE SCHEMA " + schema);
    const start = async (useHandler = false) => {
      const application = useHandler ? undefined : await createApplication();
      const server = createServer(application?.app ?? (await import("../server/handler.js")).default);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing port");
      servers.push({ close: async () => { server.close(); await application?.close(); } });
      return "http://127.0.0.1:" + address.port;
    };
    const request = async (base: string, path: string, body?: object) => {
      const res = await fetch(base + path, {
        method: body ? "POST" : "GET", headers: { "content-type": "application/json", authorization: auth },
        body: body ? JSON.stringify(body) : undefined,
      });
      expect(res.ok).toBe(true);
      const raw = await res.text();
      expect(raw).not.toContain(tenantKey);
      return JSON.parse(raw);
    };
    const first = await start(true);
    const { conversation_id: id } = await request(first, "/api/index?relayPath=eval/conversations", { awb: ndr.awb, tms_api_key: tenantKey });
    const path = "/api/eval/conversations/" + id + "/messages";
    await request(first, path, { text: "Tomorrow morning" });
    await servers.pop()!.close();
    const [second, third] = await Promise.all([start(), start()]);
    await Promise.all([second, third].map(url => request(url, path, { text: "Yes, confirm" })));
    expect(write).toHaveBeenCalledTimes(1);
    const desk = await request(third, "/api/ops/conversations/" + id);
    expect(desk.status).toEqual("resolved");
    expect(desk.timeline.filter((e: {type: string}) => e.type === "tms.reattempt")).toHaveLength(1);
    expect((await fetch(second + "/api/ops/overview")).status).toBe(401);
    expect((await fetch(second + "/api/cron")).status).toBe(401);
    const rows = await admin.query("SELECT * FROM " + schema + ".relay_conversations");
    expect(JSON.stringify(rows.rows)).not.toContain(tenantKey);
    expect(rows.rows[0].sealed_key).toBeTruthy();
    const feed = vi.spyOn(TmsClient.prototype, "listNdrs").mockResolvedValue([ndr]);
    config.tmsApiKey = tenantKey;
    expect((await request(second, "/api/ops/sync", {})).synced).toBe(1);
    expect((await request(third, "/api/ops/overview")).ndrs[0].awb).toBe(ndr.awb);
    expect(feed).toHaveBeenCalledTimes(1);
    const cron = await fetch(third + "/api/cron", {headers: {authorization: "Bearer demo-cron"}});
    expect(cron.status).toBe(200);
  } finally {
    await Promise.all(servers.map(server => server.close()));
    await admin.query("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
    await admin.end();
    vi.restoreAllMocks();
    Object.assign(config, previous);
  }
}, 45000);
