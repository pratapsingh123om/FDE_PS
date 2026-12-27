import { readFile } from "node:fs/promises";
import { classifyText, parseAddress, parseSchedule } from "../server/agent/engine.js";

interface Sample {
  conversation_id: string;
  reason_code: string;
  language: string;
  city: string;
  customer_turns: string[];
  gold: Record<string, unknown> & { action: string };
}

const file = process.argv[2] ?? "sample_conversations.jsonl";
const samples = (await readFile(file, "utf8")).trim().split(/\r?\n/).map((line) => JSON.parse(line) as Sample);
let actionCorrect = 0;
let detailCorrect = 0;
const misses: Array<{ id: string; expected: string; actual: string }> = [];

for (const sample of samples) {
  const first = sample.customer_turns[0] ?? "";
  const actual = first ? classifyText(first, sample.reason_code) : "no_reply";
  if (actual === sample.gold.action) actionCorrect += 1;
  else misses.push({ id: sample.conversation_id, expected: sample.gold.action, actual });

  let detailOk = actual === sample.gold.action;
  if (detailOk && actual === "reattempt") {
    const parsed = parseSchedule(first);
    detailOk = Boolean(parsed && parsed.slot === sample.gold.slot);
  }
  if (detailOk && actual === "address_update") {
    const parsed = parseAddress(first, sample.city);
    const expectedInvalid = Boolean(sample.gold.must_reject_pincode);
    detailOk = expectedInvalid ? parsed.pincode.length !== 6 : parsed.line1 === sample.gold.line1 && parsed.landmark === sample.gold.landmark && parsed.pincode === sample.gold.pincode;
  }
  if (detailOk) detailCorrect += 1;
}

console.log(JSON.stringify({
  samples: samples.length,
  actionAccuracy: `${((actionCorrect / samples.length) * 100).toFixed(1)}%`,
  outcomeAccuracy: `${((detailCorrect / samples.length) * 100).toFixed(1)}%`,
  misses: misses.slice(0, 20),
}, null, 2));
