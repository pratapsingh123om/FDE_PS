import { config } from "../server/config.js";
import { SecretStore } from "../server/secrets.js";
import { TmsClient } from "../server/tms/client.js";

const secrets = new SecretStore(config.secretsPath);
await secrets.init();
const key = await secrets.ensureSandboxKey(config.tmsBaseUrl, config.tmsApiKey, true);
const client = new TmsClient(config.tmsBaseUrl, key);
const rows = await client.listNdrs("open");
const first = rows[0];
if (!first) throw new Error("Sandbox returned no open NDRs");
const fetched = await client.getNdr(first.awb);
console.log(JSON.stringify({ ok: true, totalOpen: rows.length, sampleAwb: fetched.awb, reason: fetched.reason_code }, null, 2));
