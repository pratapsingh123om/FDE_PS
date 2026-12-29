import { ConversationEngine, type AgentTms, type BrandPolicies } from "../server/agent/engine";
import type { Conversation, NdrEvent, NdrListItem } from "../server/domain";
import { metrics } from "../server/metrics";
import type { Repository } from "../server/store";
import brands from "../config/brands.json";
import { decision, intentSignals, type IntentAssistant } from "../server/agent/signals";

const demoIntent: IntentAssistant = async text => {
  const signals = intentSignals(text);
  if (!signals) return;
  const usage = { inputTokens: 0, outputTokens: 0 };
  try {
    const response = await fetch("/api/demo/intent", {
      method: "POST", credentials: "omit", headers: { "content-type": "application/json" },
      body: JSON.stringify({ signals }), signal: AbortSignal.timeout(15000),
    });
    if (response.ok) return { ...decision.parse(await response.json()), ...usage };
  } catch { /* The local engine will ask for clarification. */ }
  return { intent: "unavailable", ...usage };
};

const cases = [
  ["CUSTOMER_NOT_REACHABLE", "en", "Wakefit", "Aarav", "Mumbai", 399],
  ["ADDRESS_ISSUE", "hi", "Plum", "Aditi", "Delhi", 649],
  ["COD_NOT_READY", "hinglish", "boAt", "Rohan", "Pune", 799],
  ["FUTURE_DELIVERY_REQUESTED", "ta", "Wakefit", "Meena", "Chennai", 1299],
  ["CUSTOMER_REFUSED", "en", "Plum", "Neha", "Delhi", 499],
  ["CUSTOMER_NOT_REACHABLE", "hinglish", "boAt", "Ravi", "Jaipur", 899],
  ["ADDRESS_ISSUE", "en", "Wakefit", "Nisha", "Delhi", 699],
  ["COD_NOT_READY", "hi", "Plum", "Kavya", "Lucknow", 549],
  ["CUSTOMER_REFUSED", "ta", "boAt", "Arun", "Chennai", 1099],
  ["FUTURE_DELIVERY_REQUESTED", "en", "Wakefit", "Ananya", "Pune", 949],
] as const;

const examples: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Please deliver tomorrow morning",
  ADDRESS_ISSUE: "Flat 12, Hill Road, near City Library, pin 110016",
  COD_NOT_READY: "क्या मैं कार्ड से भुगतान कर सकता हूँ?",
  FUTURE_DELIVERY_REQUESTED: "Tomorrow evening",
  CUSTOMER_REFUSED: "I never ordered this",
};

export function exampleReply(c: {status: string; language: string; reasonCode: string}) {
  if (c.status === "awaiting_confirmation") return ({en: "Yes, confirm", hi: "हाँ", ta: "ஆம்", hinglish: "Haan confirm"} as Record<string,string>)[c.language];
  if (c.language === "hi" && c.reasonCode === "ADDRESS_ISSUE") return "पता गलत है। Flat 12, Hill Road, City Library के पास, पिनकोड 110016";
  if (c.language === "ta" && c.reasonCode === "FUTURE_DELIVERY_REQUESTED") return "நாளை மாலை டெலிவரி செய்யுங்கள்";
  if (c.language === "hinglish" && c.reasonCode === "COD_NOT_READY") return "UPI link bhej do";
  return examples[c.reasonCode];
}

// Shipment state and writes stay in the browser. Only intent labels go to the API.
export class DemoDesk implements Repository {
  private readonly conversations = new Map<string, Conversation>();
  private readonly shipments = new Map<string, Record<string, unknown>>();
  private readonly feed: NdrEvent[] = cases.map(([reason, language, brand, name, city, amount], index) => ({
    awb: "DEMO-" + (1001 + index), ndr_id: "NDR-" + index, brand, reason_code: reason,
    attempted_at: new Date(Date.now() - (index + 1) * 120000).toISOString(), payment_mode: "COD", cod_amount: amount,
    customer: { name, phone: "00000000" + (10 + index), preferred_language: language },
    address: {city, line1: "12 Hill Road", pincode: "110016"},
  }));

  private readonly tms: AgentTms = {
    getNdr: async awb => {
      const item = this.feed.find(event => event.awb === awb);
      if (!item) throw new Error("Unknown sample");
      return item;
    },
    getShipment: async awb => this.shipments.get(awb) ?? {status: "NDR"},
    checkPincode: async pin => ({serviceable: pin !== "999999"}),
    matchesWrite: () => false,
    write: async (awb, action, body) => {
      const shipment = {
        ...this.shipments.get(awb),
        status: action === "reattempt" ? "REATTEMPT_SCHEDULED" : action === "rto" ? "RTO_CONFIRMED" : "NDR",
        ...(action === "address" && {address: body}),
        ...(action === "reattempt" && {next_attempt: body}),
        ...(action === "payment-mode" && {payment_mode: "PREPAID_PENDING"}),
        ...(action === "opt-out" && {opted_out: true}),
      };
      this.shipments.set(awb, shipment);
      return {result: shipment, reconciled: false};
    },
  };
  readonly engine = new ConversationEngine(this, () => this.tms, () => "demo", 1800000, 1800000, brands as BrandPolicies, demoIntent);

  async init() {
    for (const event of this.feed.slice(0, 5)) {
      const { conversation } = await this.engine.start(event.awb);
      conversation.updatedAt = event.attempted_at;
    }
  }
  listConversations() { return [...this.conversations.values()]; }
  getConversation(id: string) { return this.conversations.get(id); }
  listNdrs(): NdrListItem[] {
    return this.feed.map(event => ({
      awb: event.awb, brand: event.brand, reasonCode: event.reason_code, attemptedAt: event.attempted_at,
      language: event.customer.preferred_language as NdrListItem["language"], city: event.address.city,
      codAmount: event.cod_amount,
    }));
  }
  async addNdrs() { throw new Error("Demo uses a fixed sample feed"); }
  async addConversation(c: Conversation) { this.conversations.set(c.id, c); return c; }
  async saveConversation(c: Conversation) { this.conversations.set(c.id, c); }
  overview() {
    const conversations = this.listConversations();
    return {conversations, ndrs: this.listNdrs(), metrics: metrics(conversations)};
  }
}
