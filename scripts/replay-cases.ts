import { readFile } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import { ConversationEngine } from "../server/agent/engine.js";
import type { BrandPolicies } from "../server/agent/engine.js";
import type { Conversation, NdrEvent } from "../server/domain.js";
import { Store } from "../server/store.js";
import { TmsClient } from "../server/tms/client.js";

type Fields = Record<string, unknown>;
interface Case {
  conversation_id: string;
  reason_code: NdrEvent["reason_code"];
  language: string;
  city: string;
  brand?: string;
  customer_turns: string[];
  serviceable?: boolean;
  takeover?: boolean;
  expect: {
    status: string;
    writes: Fields[];
    pending?: Fields;
    checks?: string[];
    replyCounts?: number[];
    language?: string;
    reminders?: number;
  };
}

// Exercise the real engine while keeping test data out of the running desk.
class MemoryStore extends Store {
  private current?: Conversation;
  constructor() { super("", ""); }
  override listConversations() { return this.current ? [this.current] : []; }
  override getConversation(id: string) { return this.current?.id === id ? this.current : undefined; }
  override async addConversation(c: Conversation) { this.current = c; return c; }
  override async saveConversation(c: Conversation) { this.current = c; }
}

class RecordingTms extends TmsClient {
  writes: Fields[] = [];
  checks: string[] = [];
  constructor(private sample: Case) { super("https://test.invalid", "offline"); }
  override async getNdr(): Promise<NdrEvent> {
    return {
      awb: "TEST", ndr_id: "N1", brand: this.sample.brand ?? "Plum",
      reason_code: this.sample.reason_code, attempted_at: new Date().toISOString(),
      payment_mode: "COD", customer: { name: "Test", phone: "0000000000", preferred_language: this.sample.language },
      address: { line1: "Old address", city: this.sample.city, pincode: "110016" },
    };
  }
  override async checkPincode(pin: string) {
    this.checks.push(pin);
    return { serviceable: this.sample.serviceable ?? true };
  }
  override async getShipment() { return { status: "NDR" }; }
  override async write(_awb: string, action: string, body: Fields) {
    this.writes.push({ action, ...body });
    return { result: {}, reconciled: false };
  }
}

function includesFields(actual: Fields | undefined, expected: Fields) {
  return actual && Object.entries(expected).every(([key, value]) => isDeepStrictEqual(actual[key], value));
}

const policies: BrandPolicies = JSON.parse(await readFile("config/brands.json", "utf8"));
const file = process.argv[2] ?? "scripts/custom-cases.jsonl";
const samples: Case[] = (await readFile(file, "utf8")).split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line));
let passed = 0;
for (const sample of samples) {
  const tms = new RecordingTms(sample);
  const engine = new ConversationEngine(new MemoryStore(), () => tms, () => "offline", 20_000, 20_000, policies);
  const { conversation } = await engine.start("TEST");
  const { id } = conversation;
  if (sample.takeover) await engine.setTakeover(id, true);
  const replyCounts = [];
  for (const text of sample.customer_turns) {
    replyCounts.push((await engine.receiveCustomerMessage(id, text)).length);
  }
  if (!sample.customer_turns.length) {
    const due = Date.parse(conversation.createdAt) + 20_000;
    await engine.processReminders(due);
    await engine.processReminders(due + 20_000);
    await engine.processReminders(due + 40_000);
  }
  const expected = sample.expect;
  if (!expected || !Array.isArray(expected.writes) || !Array.isArray(sample.customer_turns)) {
    throw new Error(`${sample.conversation_id}: provide customer_turns and expect.writes arrays`);
  }
  const actual = {
    status: conversation.status, pending: conversation.pendingAction, writes: tms.writes,
    checks: tms.checks, replyCounts, language: conversation.language, reminders: conversation.reminderCount,
  };
  const matches = actual.status === expected.status &&
    actual.writes.length === expected.writes.length &&
    expected.writes.every((write, i) => includesFields(actual.writes[i], write)) &&
    (!expected.pending || includesFields(actual.pending, expected.pending)) &&
    (expected.checks === undefined || isDeepStrictEqual(actual.checks, expected.checks)) &&
    (expected.replyCounts === undefined || isDeepStrictEqual(replyCounts, expected.replyCounts)) &&
    (expected.language === undefined || actual.language === expected.language) &&
    (expected.reminders === undefined || actual.reminders === expected.reminders);
  if (matches) passed++;
  console.log(sample.conversation_id, matches ? "PASS" : "FAIL");
  if (!matches) console.log("Expected", JSON.stringify(expected), "\nActual  ", JSON.stringify(actual));
}
console.log(`${passed}/${samples.length} passed`);
if (passed !== samples.length) process.exitCode = 1;
