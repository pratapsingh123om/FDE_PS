import { z } from "zod";

// Only these semantic labels cross the network. A turn with an unrecognised
// word stays local, since dropping a qualifier could reverse the meaning.
const vocabulary = {
  self: "i me my myself mujhe main mera मेरी मुझे मैं எனக்கு நான்",
  polite: "please kindly zara कृपया தயவுசெய்து",
  ask: "can could may would kya क्या முடியுமா",
  connector: "a an the it this that with by via to of for on at in as and using se par ko ka ki ke hai hain ho do is be from से पर को की का के है हूँ",
  instead: "instead alternatively rather badle बदले பதிலாக",
  want: "want prefer like need chahiye चाहता चाहिए வேண்டும்",
  negate: "no not never without nahi nahin नहीं मत வேண்டாம் இல்லை",
  cash: "cash cod nakad नकद कैश பணம்",
  digital: "digital digitally electronically online card debit credit wallet cashless cardse कार्ड ऑनलाइन வங்கி கார்டு அட்டை",
  pay: "pay paying paid payment settle paisa bhugtan भुगतान देना कर सकता सकती செலுத்த செலுத்தலாமா",
  parcel: "parcel package order shipment delivery डिलीवरी டெலிவரி सामान पार्सल पार்சல்",
  dispatch: "bring deliver send bhej भेज भेजना அனுப்ப",
  retry: "again another retry later dobara phir baad दोबारा फिर बाद மீண்டும் பிறகு",
  sender: "sender seller merchant विक्रेता விற்பனையாளர்",
  back: "back return वापस திருப்பி",
  location: "location destination directions whereabouts jagah jagha जगह स्थान लोकेशन இடம் இடத்தை இடத்தைக் முகவரியை",
  change: "change correct update different wrong galat badal badalna badlo badli badalni badalwana karna karni बदल बदलना बदलनी बदलें गलत परिवर्तन மாற்ற மாற்றவும் மாற்றணும்",
  speak: "talk speak connect baat बात பேச",
  human: "human person someone operator representative agent specialist insaan इंसान कर्मचारी நபர் ஊழியர்",
  possess: "have got paas पास உள்ளது",
};
const tokens = new Map<string, string>();
for (const [label, words] of Object.entries(vocabulary)) {
  for (const word of words.split(" ")) tokens.set(word, label);
}

export const signalList = z.array(z.enum(Object.keys(vocabulary))).min(2).max(120)
  .refine(labels => labels.some(s => ["digital", "retry", "sender", "back", "location", "human"].includes(s)));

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
  if (signalList.safeParse(signals).success) return signals;
}

export function isLocationChange(signals: string[]) {
  return signals.includes("location") && signals.includes("change")
    && signals.every(label => ["location", "change", "self", "want", "connector", "polite", "ask", "parcel", "dispatch"].includes(label));
}

export const intents = ["prepaid", "rto", "schedule", "address", "human", "unclear"] as const;
export const decision = z.object({ intent: z.enum(intents) }).strict();
export type Intent = typeof intents[number];
export type AssistantResult = { intent: Intent | "unavailable"; inputTokens: number; outputTokens: number };
export type IntentAssistant = (text: string) => Promise<AssistantResult | undefined>;
