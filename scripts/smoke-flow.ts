import { ConversationEngine } from "../server/agent/engine.js";
import { config } from "../server/config.js";
import { SecretStore } from "../server/secrets.js";
import { Store } from "../server/store.js";
import { TmsClient } from "../server/tms/client.js";

const awb = process.argv[2];
if (!awb) throw new Error("Usage: npm run smoke:flow -- <AWB>");
const secrets = new SecretStore(config.secretsPath);
await secrets.init();
const key = secrets.getTmsKey(config.tmsApiKey);
if (!key) throw new Error("Run smoke:tms first to provision the sandbox");
const store = new Store(config.runtimePath, config.seedPath);
await store.init();
const engine = new ConversationEngine(store, (apiKey) => new TmsClient(config.tmsBaseUrl, apiKey), () => key, 1_800_000, 1_800_000);
const started = await engine.start(awb, key);
const proposal = await engine.receiveCustomerMessage(started.conversation.id, "Please deliver tomorrow morning");
if (!proposal[0]?.text.toLowerCase().includes("confirm")) throw new Error("Agent did not request confirmation");
await engine.receiveCustomerMessage(started.conversation.id, "Yes, confirm");
const final = store.getConversation(started.conversation.id)!;
const shipment = await new TmsClient(config.tmsBaseUrl, key).getShipment(awb);
console.log(JSON.stringify({
  ok: final.status === "resolved",
  status: final.status,
  outcome: final.outcome?.action,
  timeline: final.timeline.map((event) => event.type),
  tmsConfirmed: JSON.stringify(shipment).toLowerCase().includes("reattempt"),
}, null, 2));
