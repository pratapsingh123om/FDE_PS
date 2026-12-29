import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { once } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Server } from "node:http";
import { config } from "../server/config.js";
import { createApplication } from "../server/app.js";
import { TmsClient, TmsError } from "../server/tms/client.js";

let server: Server;
let base: string;
const key = "tenant-key-for-test";
const auth = { authorization: "Basic " + Buffer.from("ops:local-test").toString("base64") };
const post = (path: string, body: unknown, headers = {}) => fetch(base + path, {
  method: "POST", headers: { "content-type": "application/json", ...headers },
  body: typeof body === "string" ? body : JSON.stringify(body),
});
const ndr = {
  awb: "DLVTEST", ndr_id: "NDRTEST", brand: "Plum", reason_code: "CUSTOMER_NOT_REACHABLE",
  attempted_at: new Date().toISOString(), payment_mode: "COD",
  customer: { name: "Demo", phone: "9000000000" },
  address: { city: "Delhi", line1: "Old Road", pincode: "110016" },
} as const;
beforeAll(async () => {
  const dir = await mkdtemp(join(tmpdir(), "relay-api-"));
  Object.assign(config, {
    runtimePath: join(dir, "runtime.json"), secretsPath: join(dir, "secrets.json"),
    seedPath: join(dir, "empty"), tmsApiKey: key, opsToken: "local-test", evalHooksEnabled: true,
    autoCreateSandbox: false, autoSyncTms: false, autoStartNdr: true,
    openRouterKey: "test-key", demoAiEnabled: true, agentMode: "deterministic",
  });
  vi.spyOn(TmsClient.prototype, "getNdr").mockImplementation(async function (this: TmsClient, awb) {
    if (awb === "BADKEY") throw new TmsError("Invalid key", 401);
    if (awb !== ndr.awb) throw new TmsError("Missing", 404);
    return ndr;
  });
  vi.spyOn(TmsClient.prototype, "getShipment").mockResolvedValue({ status: "NDR" });
  vi.spyOn(TmsClient.prototype, "write").mockResolvedValue({ result: {}, reconciled: false });
  const { app } = await createApplication();
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No port");
  base = "http://127.0.0.1:" + address.port;
});
afterAll(() => { server.close(); vi.restoreAllMocks(); });

it("SE-01, SE-05, SE-06 and SY-08 reject invalid requests without echoing keys", async () => {
  const path = "/api/eval/conversations";
  for (const body of ["{", {}, {awb: "a".repeat(70000)}]) {
    expect((await post(path, body)).status).toBeGreaterThanOrEqual(400);
    expect((await post(path, body)).status).toBeLessThan(500);
  }
  const wrong = await post(path, {awb:"BADKEY", tms_api_key:key});
  expect(wrong.status).toBe(401);
  expect(await wrong.text()).not.toContain(key);
  expect((await post(path, {awb:"MISSING", tms_api_key:key})).status).toBe(404);
  expect((await post(path + "/unknown/messages", {text:"Hello"})).status).toBe(404);
  expect((await fetch(base + "/api/ops/overview")).status).toBe(401);
  expect((await fetch(base + "/api/health")).ok).toBe(true);
});

it("allows only bounded anonymous demo classifications and keeps the provider key private", async () => {
  const original = fetch;
  const provider = vi.fn().mockResolvedValue(JSON.stringify({
    choices: [{ finish_reason: "stop", message: { content: '{"intent":"prepaid"}' } }],
    usage: { prompt_tokens: 20, completion_tokens: 5 },
  }));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    if (String(url).startsWith("https://openrouter.ai/")) return new Response(await provider(options));
    return original(url, options);
  });
  try {
    const request = (body: object) => post("/api/demo/intent", body);
    const valid = { signals: ["pay", "digital"] };
    for (const body of [{ text: "test" }, { ...valid, awb: "DEMO-1001" }, { signals: ["digital", "9876543210"] }]) {
      expect((await request(body)).status).toBe(400);
    }
    expect(provider).not.toHaveBeenCalled();
    expect(await (await request(valid)).json()).toEqual({ intent: "prepaid" });
    for (let i = 1; i < 20; i++) expect((await request(valid)).status).toBe(200);
    expect((await request(valid)).status).toBe(429);
    expect(provider).toHaveBeenCalledTimes(20);
    expect(vi.mocked(TmsClient.prototype.write)).not.toHaveBeenCalled();
  } finally {
    vi.mocked(globalThis.fetch).mockRestore();
  }
});

it("SY-02, SY-07 retain a complete feed and start only one conversation", async () => {
  const feed = vi.spyOn(TmsClient.prototype, "listNdrs").mockResolvedValue([ndr]);
  const sync = () => post("/api/ops/sync", {}, auth);
  expect((await sync()).ok).toBe(true);
  expect((await sync()).ok).toBe(true);
  feed.mockRejectedValueOnce(new TmsError("Feed failed", 502));
  expect((await sync()).status).toBe(502);
  const overview = await (await fetch(base + "/api/ops/overview", {headers: auth})).json();
  expect(overview.ndrs).toHaveLength(1);
  expect(overview.conversations).toHaveLength(1);
  expect(JSON.stringify(overview)).not.toContain(key);
});

it("UI-09 and OP-02 share customer and human messages through the chat API", async () => {
  const start = await (await post("/api/eval/conversations", {awb: ndr.awb, tms_api_key: key})).json();
  const chat = "/api/chat/" + start.conversation_id;
  const ops = "/api/ops/conversations/" + start.conversation_id;
  expect((await post(chat + "/messages", {text: "tomorrow morning"})).ok).toBe(true);
  expect((await post(ops + "/takeover", {enabled:true}, auth)).ok).toBe(true);
  expect((await post(ops + "/messages", {text:"I can help"}, auth)).ok).toBe(true);
  const customer = await (await fetch(base + chat)).json();
  expect(customer.messages.at(-1)).toMatchObject({role:"human", text:"I can help"});
  expect(customer.address).toBeUndefined();
  expect(JSON.stringify(customer)).not.toContain(key);
  expect((await post(chat + "/messages", {text:"STOP"})).ok).toBe(true);
  expect((await post(ops + "/messages", {text:"hello"}, auth)).status).toBe(409);
  expect((await post(chat + "/messages", {text:"hi"})).status).toBe(200);
  expect((await (await fetch(base + chat)).json()).status).toBe("opted_out");
});
