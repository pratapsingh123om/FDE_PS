import { z } from "zod";

// Only these semantic labels cross the network. A turn with an unrecognised
// word stays local, since dropping a qualifier could reverse the meaning.
const vocabulary = {
  self: "i me my myself mujhe main mera मेरी मुझे मैं எனக்கு நான்",
  polite: "please kindly zara कृपया தயவுசெய்து",
  ask: "can could may would kya क्या முடியுமா",
  connector: "a an the it this that with by via to of for on at in as and using se par ko ka ki ke hai hain ho do is be from से पर को है क्या",
  instead: "instead alternatively rather badle बदले பதிலாக",
  want: "want prefer like need chahiye चाहता चाहिए வேண்டும்",
  negate: "no not never without nahi nahin नहीं मत வேண்டாம் இல்லை",
  cash: "cash cod nakad नकद कैश பணம்",
  digital: "digital digitally electronically online card debit credit wallet cashless cardse कार्ड ऑनलाइन வங்கி கார்டு அட்டை",
  pay: "pay paying paid payment settle paisa bhugtan भुगतान देना செலுத்த செலுத்தலாமா",
  parcel: "parcel package order shipment delivery सामान पार्सल पार்சல்",
  dispatch: "bring deliver send bhej भेज भेजना அனுப்ப",
  retry: "again another retry later dobara phir baad दोबारा फिर बाद மீண்டும் பிறகு",
  sender: "sender seller merchant विक्रेता விற்பனையாளர்",
  back: "back return वापस திருப்பி",
  details: "location destination directions whereabouts जगह स्थान இடம்",
  change: "change correct update different wrong badal बदल गलत மாற்ற",
  speak: "talk speak connect baat बात பேச",
  human: "human person someone operator representative agent specialist insaan इंसान कर्मचारी நபர் ஊழியர்",
  possess: "have got paas पास உள்ளது",
};
const tokens = new Map<string, string>();
for (const [label, words] of Object.entries(vocabulary)) {
  for (const word of words.split(" ")) tokens.set(word, label);
}

export function intentSignals(text: string): string[] | undefined {
  const phrase = text.normalize("NFC").trim().toLowerCase();
  if (!/^[\p{L}\p{M}\s?!.,।]+$/u.test(phrase) || phrase.length > 240) return;
  const words = phrase.match(/[\p{L}\p{M}]+/gu) ?? [];
  const signals: string[] = [];
  for (const word of words) {
    const signal = tokens.get(word);
    if (!signal) return;
    signals.push(signal);
  }
  if (signals.length >= 2 && signals.some(s => ["digital", "retry", "sender", "back", "details", "human"].includes(s))) return signals;
}

const intents = ["prepaid", "rto", "schedule", "address", "human", "unclear"] as const;
const decision = z.object({ intent: z.enum(intents) }).strict();
type Intent = typeof intents[number];
export type AssistantResult = { intent: Intent | "unavailable"; inputTokens: number; outputTokens: number };
export type IntentAssistant = (text: string) => Promise<AssistantResult | undefined>;
const completion = z.object({
  choices: z.array(z.object({ finish_reason: z.string(), message: z.object({ content: z.string().nullable(), refusal: z.string().nullable().optional() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number().int().nonnegative(), completion_tokens: z.number().int().nonnegative() }),
});

export function createIntentAssistant(apiKey: string, model: string): IntentAssistant {
  return async text => {
    const signals = intentSignals(text);
    if (!signals) return;
    const result: AssistantResult = { intent: "unavailable", inputTokens: 0, outputTokens: 0 };
    try {
      const response = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          model, store: false, max_completion_tokens: 512,
          messages: [
            { role: "system", content: "Classify a failed delivery customer's ordered semantic labels. Choose prepaid for a clear request to pay digitally, rto for an explicit request to send the parcel back, schedule for a retry, address for a location change, or human for an operator request. Respect negation. If the customer merely mentions a topic, expresses conflicting requests, or intent is uncertain, choose unclear." },
            { role: "user", content: JSON.stringify(signals) },
          ],
          response_format: { type: "json_schema", json_schema: {
            name: "delivery_intent", strict: true,
            schema: { type: "object", properties: { intent: { type: "string", enum: intents } }, required: ["intent"], additionalProperties: false },
          } },
        }),
      });
      if (!response.ok) return result;
      const payload = completion.parse(await response.json());
      result.inputTokens = payload.usage.prompt_tokens;
      result.outputTokens = payload.usage.completion_tokens;
      const choice = payload.choices[0];
      if (choice.finish_reason === "stop" && !choice.message.refusal && choice.message.content) {
        result.intent = decision.parse(JSON.parse(choice.message.content)).intent;
      }
    } catch { /* Keep provider errors, credentials and payloads out of logs. */ }
    return result;
  };
}
