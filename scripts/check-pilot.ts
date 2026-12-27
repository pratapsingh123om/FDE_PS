import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { config } from "../server/config.js";
import { createApplication } from "../server/app.js";
import { SecretStore } from "../server/secrets.js";
import { TmsClient } from "../server/tms/client.js";

// Use an isolated desk and a fresh sandbox shipment for each case.
const secrets = new SecretStore(config.secretsPath);
await secrets.init();
const key = secrets.getTmsKey(config.tmsApiKey);
assert(key);
config.runtimePath = join(await mkdtemp(join(tmpdir(), "relay-check-")), "runtime.json");
config.databaseUrl = "";
config.hosted = false;
config.autoSyncTms = false;
config.evalHooksEnabled = true;
const tms = new TmsClient(config.tmsBaseUrl, key);
const headers = { "content-type": "application/json", authorization: "Bearer " + key };
const { app, store } = await createApplication();
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert(address && typeof address !== "string");
const local = "http://127.0.0.1:" + address.port;
async function call(path: string, data?: object) {
  const response = await fetch(local + path, data ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data),
  } : {});
  assert(response.ok, path + " HTTP " + response.status);
  const raw = await response.text();
  assert(!raw.includes(key), "Tenant key leaked");
  return JSON.parse(raw);
}

async function create(reason: string, language: string) {
  const response = await fetch(config.tmsBaseUrl + "/v1/sandbox/ndr", {
    method: "POST", headers, body: JSON.stringify({ reason_code: reason, language, customer_name: "Demo Customer" }),
  });
  assert(response.ok, "Create NDR HTTP " + response.status);
  const { awb } = await response.json();
  assert(awb, "Missing sandbox AWB");
  const start = await call("/api/eval/conversations", { awb, tms_api_key: key });
  const id = start.conversation_id;
  const send = (text: string) => call("/api/eval/conversations/" + id + "/messages", { text });
  const desk = () => call("/api/ops/conversations/" + id);
  const read = () => tms.getShipment(awb);
  return { awb, id, send, desk, read };
}

try {
  const page = await fetch(local);
  assert(page.ok && (await page.text()).includes("Relay"));
  const cases = [
    ["CUSTOMER_NOT_REACHABLE", "en", "Please deliver tomorrow morning", "Yes, confirm", "reattempt"],
    ["ADDRESS_ISSUE", "en", "Flat 12, Hill Road, near City Library, pin 110016", "Yes", "address"],
    ["COD_NOT_READY", "hinglish", "UPI link bhej do", "Haan", "prepaid"],
    ["CUSTOMER_REFUSED", "en", "I never ordered this", "Yes", "rto"],
    ["CUSTOMER_NOT_REACHABLE", "hi", "कल सुबह डिलीवर करें", "हाँ", "reattempt"],
    ["CUSTOMER_NOT_REACHABLE", "ta", "நாளை காலை டெலிவரி செய்யுங்கள்", "ஆம்", "reattempt"],
    ["CUSTOMER_NOT_REACHABLE", "hinglish", "kal subah bhej do", "haan confirm", "reattempt"],
  ];
  const syncCheck = process.argv[2] === "sync";
  const sync = syncCheck ? call("/api/ops/sync", {}) : undefined;
  const selected = syncCheck ? cases.slice(0, 1) : cases;
  for (const [reason, language, first, confirm, action] of selected) {
    const c = await create(reason, language);
    console.log("Checking", c.awb, language, action);
    const before = await c.read();
    await c.send(first);
    const proposal = await c.desk();
    assert.equal(proposal.pendingAction?.type, action);
    assert.equal(proposal.language, language);
    assert.deepEqual((await c.read()).timeline, before.timeline);
    if (syncCheck) await Promise.all([c.send(confirm), c.send(confirm)]);
    else await c.send(confirm);
    const desk = await c.desk();
    const after = await c.read();
    console.log("Read back", after.status, after.payment_mode, after.next_attempt, (after.timeline as any[]).map(e => e.event));
    assert.equal(desk.status, "resolved");
    assert.equal(desk.timeline.filter((e: {type:string}) => e.type === "tms." + action).length, 1);
    if (action === "reattempt") {
      const { date, slot } = proposal.pendingAction;
      assert.deepEqual(after.next_attempt, { date, slot });
      assert.equal(slot, "morning");
      assert.equal((after.timeline as any[]).filter(e => e.event === "REATTEMPT_SCHEDULED").length, 1);
      assert.equal(desk.outcome.summary, date + ", " + slot);
    }
    if (action === "address") {
      const address = after.address as Record<string, string>;
      for (const field of ["line1", "landmark", "pincode", "city"]) assert.equal(address[field], proposal.pendingAction[field]);
    }
    if (action === "prepaid") {
      assert.match(String(after.payment_mode), /^PREPAID(_PENDING)?$/i);
      assert.equal((after.timeline as any[]).filter(e => e.event === "PAYMENT_LINK_SENT").length, 1);
      console.log("Payment link returned", Boolean(desk.paymentLink), "Shipment fields", Object.keys(after));
      assert.equal(desk.paymentLink, after.payment_link);
    }
    if (action === "rto") assert.match(String(after.status), /RTO|RETURN/i);
    console.log("PASS", c.awb);
  }
  const overview = await call("/api/ops/overview");
  console.log("Metrics", overview.metrics);
  assert.equal(overview.metrics.rescued, syncCheck ? 1 : 6);
  assert.equal(overview.metrics.resolved, selected.length);
  if (sync) {
    const { synced } = await sync;
    const rows = (await store.listNdrs()).filter(n => !n.awb.startsWith("DLVSAMPLE"));
    assert.equal(new Set(rows.map(n => n.awb)).size, synced);
    console.log("Full sync", synced, "unique sandbox rows");
  }
} finally {
  server.close();
}
