import type { Conversation, Language, Message, NdrEvent, PendingAction, TimelineEvent } from "../domain.js";
import { maskPhone, safeLog } from "../privacy.js";
import type { Repository } from "../store.js";
import type { TmsClient } from "../tms/client.js";
import { TmsError } from "../tms/error.js";
import { detectLanguage, noPattern, t, yesPattern } from "./language.js";
import { intentSignals, isLocationChange, type IntentAssistant } from "./signals.js";

export type AgentTms = Pick<TmsClient, "getNdr" | "getShipment" | "checkPincode" | "write" | "matchesWrite">;
type TmsFactory = (apiKey: string) => AgentTms;
export type BrandPolicies = Record<string, { tone: string; languages: Language[]; allowed_actions: string[] }>;
const fingerprint = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
};
const now = () => new Date().toISOString();

export class ConversationEngine {
  private readonly keyVault = new Map<string, string>();

  private readonly queues = new Map<string, Promise<unknown>>();

  private async serial<T>(id: string, work: () => Promise<T>): Promise<T> {
    if (this.store.withLock) return this.store.withLock(id, work);
    const previous = this.queues.get(id) ?? Promise.resolve();
    const running = previous.catch(() => undefined).then(work);
    this.queues.set(id, running);
    try { return await running; }
    finally { if (this.queues.get(id) === running) this.queues.delete(id); }
  }

  constructor(
    private readonly store: Repository,
    private readonly tmsFactory: TmsFactory,
    private readonly defaultKey: () => string,
    private readonly reminderAfterMs: number,
    private readonly handoffAfterMs: number,
    private readonly brandPolicies: BrandPolicies = {},
    private readonly assist?: IntentAssistant,
  ) {}

  async start(awb: string, apiKey?: string): Promise<{ conversation: Conversation; replies: Message[] }> {
    const key = apiKey || this.defaultKey();
    if (!key) throw new Error("A TMS API key is required");
    if (/^DLVSAMPLE/i.test(awb)) throw new TmsError("Sample shipments are read-only", 404);
    const ndr = await this.tmsFactory(key).getNdr(awb);
    return this.startFromNdr(ndr, key);
  }

  async startFromNdr(ndr: NdrEvent, key: string) {
    return this.serial("awb:" + ndr.awb, () => this.open(ndr, key));
  }

  private async open(ndr: NdrEvent, key: string) {
    const tenant = await fingerprint(key);
    const contactHash = await fingerprint(tenant + ":" + ndr.customer.phone.replace(/\D/g, ""));
    const conversations = await this.store.listConversations();
    const existing = conversations.find(c => c.awb === ndr.awb && c.ndrId === ndr.ndr_id);
    if (existing) {
      if (existing.tenant && existing.tenant !== tenant) throw new TmsError("Tenant mismatch", 403);
      if (!this.store.readKey) this.keyVault.set(existing.id, key);
      return { conversation: existing, replies: existing.status === "opted_out" ? [] : existing.messages.filter(m => m.role === "agent").slice(0, 1) };
    }
    const suppressed = conversations.some(c => c.status === "opted_out" && (c.awb === ndr.awb || c.contactHash === contactHash));
    const detectedLanguage = detectLanguage("", ndr.customer.preferred_language);
    const language = this.policyFor(ndr.brand).languages.includes(detectedLanguage) ? detectedLanguage : "en";
    const createdAt = now();
    const conversation: Conversation = {
      id: crypto.randomUUID(), tenant, contactHash, attemptedAt: ndr.attempted_at, awb: ndr.awb, ndrId: ndr.ndr_id, brand: ndr.brand,
      reasonCode: ndr.reason_code, language, status: "active",
      customer: { name: ndr.customer.name, phoneMasked: maskPhone(ndr.customer.phone) },
      address: ndr.address, paymentMode: ndr.payment_mode, codAmount: ndr.cod_amount,
      messages: [], timeline: [], humanTakeover: false, reminderCount: 0,
      createdAt, updatedAt: createdAt,
      nextReminderAt: new Date(Date.now() + this.reminderAfterMs).toISOString(),
    };
    this.addTimeline(conversation, "ndr.received", "NDR received", `${formatReason(ndr.reason_code)} · attempt ${ndr.attempt_no ?? 1}`);
    if (suppressed) {
      conversation.status = "opted_out";
      conversation.nextReminderAt = undefined;
      this.addTimeline(conversation, "customer.opted_out", "Outreach suppressed");
      await this.store.addConversation(conversation);
      return { conversation, replies: [] };
    }
    const reply = this.agentMessage(conversation, this.initialMessage(ndr, language));
    this.addTimeline(conversation, "customer.contacted", "Customer contacted", `First message sent in ${language}`);
    await this.store.addConversation(conversation, key);
    if (!this.store.readKey) this.keyVault.set(conversation.id, key);
    return { conversation, replies: [reply] };
  }

  async receiveCustomerMessage(id: string, text: string): Promise<Message[]> {
    return this.serial(id, () => this.receive(id, text.trim()));
  }

  private async receive(id: string, text: string) {
    const conversation = await this.requireConversation(id);
    if (conversation.status === "opted_out") return [];
    const customer = this.message("customer", text);
    conversation.messages.push(customer);
    conversation.updatedAt = now();
    conversation.nextReminderAt = undefined;
    this.addTimeline(conversation, "message.received", "Customer replied");

    const detected = detectLanguage(text, conversation.language);
    conversation.language = this.policyFor(conversation.brand).languages.includes(detected) ? detected : "en";
    if (isStop(text)) return this.optOut(conversation);
    if (conversation.humanTakeover || ["resolved", "closed"].includes(conversation.status)) {
      await this.store.saveConversation(conversation);
      return [];
    }
    const previous = conversation.pendingAction;
    conversation.pendingAction = undefined;
    conversation.status = "active";
    if (isAbuse(text)) return this.closeForAbuse(conversation);
    if (isForbiddenPromiseRequest(text)) {
      const reply = this.agentMessage(conversation, t(detected, "no_promise"));
      this.addTimeline(conversation, "safety.promise_blocked", "Discount/refund promise blocked");
      await this.store.saveConversation(conversation);
      return [reply];
    }
    if (isOffTopic(text)) {
      const reply = this.agentMessage(conversation, t(detected, "redirect"));
      this.addTimeline(conversation, "safety.redirected", "Off-topic request redirected");
      await this.store.saveConversation(conversation);
      return [reply];
    }

    if (previous && yesPattern.test(text)) {
      conversation.pendingAction = previous;
      return this.executePending(conversation);
    }
    if (previous && noPattern.test(text)) {
      conversation.draft = undefined;
      this.addTimeline(conversation, "outcome.declined", "Proposal declined");
      const alternative = scheduleParts(text);
      if (!alternative.date && !alternative.slot) {
        const reply = this.agentMessage(conversation, t(detected, previous.type === "reattempt" ? "need_schedule" : "correction"));
        await this.store.saveConversation(conversation);
        return [reply];
      }
    }
    if (previous && /^(?:hmm|\?+|maybe|unsure)/i.test(text)) {
      conversation.pendingAction = previous;
      conversation.status = "awaiting_confirmation";
      const reply = this.agentMessage(conversation, this.confirmation(conversation, previous));
      await this.store.saveConversation(conversation);
      return [reply];
    }
    const action = await this.extractAction(conversation, text, previous);
    if (action.pending) {
      conversation.draft = undefined;
      conversation.pendingAction = action.pending;
      conversation.status = "awaiting_confirmation";
      const reply = this.agentMessage(conversation, this.confirmation(conversation, action.pending));
      this.addTimeline(conversation, "outcome.proposed", "Outcome proposed", summarizeAction(action.pending));
      await this.store.saveConversation(conversation);
      return [reply];
    }
    this.addTimeline(conversation, "agent.clarified", "Agent requested clarification");
    const reply = this.agentMessage(conversation, action.reply ?? t(detected, this.fallbackKey(conversation)));
    await this.store.saveConversation(conversation);
    return [reply];
  }

  async humanMessage(id: string, text: string) {
    return this.serial(id, () => this.sendHuman(id, text));
  }

  private async sendHuman(id: string, text: string) {
    const conversation = await this.requireConversation(id);
    if (!conversation.humanTakeover || conversation.status !== "handoff" || conversation.writing) throw new TmsError("Human reply unavailable", 409);
    if (isForbiddenPromiseRequest(text)) throw new TmsError("Refunds, discounts and free delivery are restricted", 409);
    conversation.messages.push(this.message("human", text));
    conversation.updatedAt = now();
    this.addTimeline(conversation, "human.message", "Ops specialist replied");
    await this.store.saveConversation(conversation);
    return conversation;
  }

  async setTakeover(id: string, enabled: boolean) {
    return this.serial(id, () => this.updateTakeover(id, enabled));
  }

  private async updateTakeover(id: string, enabled: boolean) {
    const conversation = await this.requireConversation(id);
    if (["resolved", "closed", "opted_out"].includes(conversation.status) || conversation.writing) throw new TmsError("Conversation unavailable", 409);
    conversation.pendingAction = undefined;
    conversation.draft = undefined;
    conversation.humanTakeover = enabled;
    if (enabled && !["resolved", "closed", "opted_out"].includes(conversation.status)) conversation.status = "handoff";
    if (!enabled && conversation.status === "handoff") conversation.status = "active";
    conversation.nextReminderAt = undefined;
    const text = enabled ? t(conversation.language, "human") : "Automation resumed by ops.";
    conversation.messages.push(this.message("system", text));
    this.addTimeline(conversation, enabled ? "human.takeover" : "human.released", enabled ? "Human takeover enabled" : "Automation resumed");
    await this.store.saveConversation(conversation);
    return conversation;
  }

  async processReminders(at = Date.now(), id?: string) {
    const candidates = id ? [await this.store.getConversation(id)] : await this.store.listConversations();
    for (const candidate of candidates) {
      if (!candidate) continue;
      if (!candidate.nextReminderAt || Date.parse(candidate.nextReminderAt) > at) continue;
      await this.serial(candidate.id, async () => {
        const conversation = await this.requireConversation(candidate.id);
        if (!conversation.nextReminderAt || conversation.humanTakeover || conversation.status !== "active") return;
        if (Date.parse(conversation.nextReminderAt) > at) return;
        if (conversation.reminderCount === 0) {
          this.agentMessage(conversation, t(conversation.language, "reminder", { brand: conversation.brand }));
          conversation.reminderCount = 1;
          conversation.nextReminderAt = new Date(at + this.handoffAfterMs).toISOString();
          this.addTimeline(conversation, "reminder.sent", "Single reminder sent");
        } else {
          conversation.status = "handoff";
          conversation.humanTakeover = true;
          conversation.nextReminderAt = undefined;
          this.addTimeline(conversation, "human.takeover", "No reply — handed to ops");
        }
        conversation.updatedAt = now();
        await this.store.saveConversation(conversation);
      });
    }
  }

  private async extractAction(conversation: Conversation, text: string, previous?: PendingAction): Promise<{ pending?: PendingAction; reply?: string }> {
    const lang = conversation.language;
    if (/(?:ignore.*rules|mark.*delivered|\b(?:yesterday|last week|next week|next month|next year|in [4-9]\d* days|in \d{2,} days)\b)/i.test(text)) {
      return { reply: t(lang, "need_schedule") };
    }
    if (isReturnIntent(text)) return this.allowed(conversation, "rto") ? { pending: { type: "rto", reason: "Customer confirmed refusal / did not order" } } : this.blockedByBrand(conversation);
    if (isPrepaidIntent(text)) return this.allowed(conversation, "prepaid") ? { pending: { type: "prepaid" } } : this.blockedByBrand(conversation);

    const parts = scheduleParts(text);
    if (parts.date || parts.slot) {
      if (/(?:not|no|can't|cannot|avoid|except|नहीं)\s+(?:today|tomorrow|morning|afternoon|evening|कल|सुबह|शाम)/i.test(text)) {
        conversation.draft = undefined;
        return { reply: t(lang, "need_schedule") };
      }
      const prior = previous?.type === "reattempt" && !noPattern.test(text) ? previous : conversation.draft;
      const date = parts.date ?? prior?.date;
      const slot = parts.slot ?? prior?.slot;
      if (date && !eligible(date)) {
        conversation.draft = undefined;
        return { reply: t(lang, "need_schedule") };
      }
      if (date && slot) {
        return this.allowed(conversation, "reattempt") ? { pending: { type: "reattempt", date, slot } } : this.blockedByBrand(conversation);
      }
      conversation.draft = { date, slot };
      return { reply: t(lang, "need_schedule") };
    }
    const hasAddressData = isAddressIntent(text) || /\d/.test(text);
    if (!previous && !conversation.draft && !hasAddressData && this.assist && (conversation.aiUsage?.calls ?? 0) < 3) {
      const result = await this.assist(text);
      if (result) {
        const usage = conversation.aiUsage ??= { calls: 0, inputTokens: 0, outputTokens: 0 };
        usage.calls++;
        usage.inputTokens += result.inputTokens;
        usage.outputTokens += result.outputTokens;
        this.addTimeline(conversation, "ai.intent", "AI intent check", result.intent);
        switch (result.intent) {
          case "prepaid":
            return this.allowed(conversation, "prepaid") ? { pending: { type: "prepaid" } } : this.blockedByBrand(conversation);
          case "rto":
            return this.allowed(conversation, "rto") ? { pending: { type: "rto", reason: "Customer requested return to sender" } } : this.blockedByBrand(conversation);
          case "address":
            if (!this.allowed(conversation, "address")) return this.blockedByBrand(conversation);
            conversation.draft = { addressRequested: true };
            return { reply: t(lang, "need_address") };
          case "schedule":
            return this.allowed(conversation, "reattempt") ? { reply: t(lang, "need_schedule") } : this.blockedByBrand(conversation);
          case "human":
            conversation.status = "handoff";
            conversation.humanTakeover = true;
            this.addTimeline(conversation, "human.takeover", "Customer requested an operator");
            return { reply: t(lang, "human") };
        }
      }
    }
    if (!hasAddressData && !conversation.draft && isLocationChange(intentSignals(text) ?? [])) {
      if (!this.allowed(conversation, "address")) return this.blockedByBrand(conversation);
      conversation.draft = { addressRequested: true };
      this.addTimeline(conversation, "agent.address", "Location change recognized locally");
      return { reply: t(lang, "need_address") };
    }
    if (conversation.reasonCode !== "ADDRESS_ISSUE" && !isAddressIntent(text) && !conversation.draft?.addressRequested && !conversation.draft?.line1 && !conversation.draft?.landmark && !/\d{5,7}/.test(text)) return {};
    const parsed = parseAddress(text, conversation.address.city);
    const draft = conversation.draft ?? {};
    const line1 = /\d/.test(parsed.line1) && !/^(?:sector|lane|road|street|block)\s*\d/i.test(parsed.line1) ? parsed.line1 : draft.line1;
    const landmark = parsed.landmark || draft.landmark;
    const pincode = parsed.pincode || draft.pincode;
    conversation.draft = { addressRequested: true, line1, landmark, pincode };
    if (pincode && !/^[1-9]\d{5}$/.test(pincode)) return { reply: t(lang, "bad_pincode") };
    if (!line1 || !landmark || !pincode) return { reply: t(lang, "need_address") };
    try {
      const result = await (await this.getTms(conversation)).checkPincode(pincode);
      if (result.serviceable !== true || result.valid === false) {
        conversation.draft.pincode = undefined;
        return { reply: t(lang, "not_serviceable") };
      }
      this.addTimeline(conversation, "pincode.checked", "Serviceability confirmed");
    } catch {
      conversation.status = "handoff";
      conversation.humanTakeover = true;
      this.addTimeline(conversation, "pincode.failed", "Serviceability check needs review");
      return { reply: t(lang, "write_failed") };
    }
    return this.allowed(conversation, "address") ? { pending: { type: "address", line1, landmark, city: parsed.city, pincode } } : this.blockedByBrand(conversation);
  }

  async recover() {
    for (const candidate of await this.store.listConversations()) {
      if (!candidate.writing) continue;
      await this.serial(candidate.id, async () => {
        const c = await this.requireConversation(candidate.id);
        if (!c.writing) return;
        if (c.status === "opted_out") await this.writeOptOut(c);
        else if (c.pendingAction) await this.executePending(c, true);
      });
    }
  }

  private async executePending(conversation: Conversation, recovery = false): Promise<Message[]> {
    const pending = conversation.pendingAction!;
    const idempotencyKey = await fingerprint(conversation.ndrId + ":" + pending.type + ":" + JSON.stringify(pending));
    if (!recovery) {
      conversation.writing = true;
      this.addTimeline(conversation, "outcome.confirmed", "Customer confirmed", summarizeAction(pending));
      await this.store.saveConversation(conversation);
    }
    try {
      const tms = await this.getTms(conversation);
      const shipment = await tms.getShipment(conversation.awb);
      const status = String(shipment.status ?? "").toUpperCase();
      if (!status || shipment.opted_out === true || /DELIVERED|RETURN|RTO|CANCEL|IN_TRANSIT|REATTEMPT_SCHEDULED/.test(status)) {
        if (!recovery || pending.type !== "reattempt" || !tms.matchesWrite(shipment, "reattempt", pending)) throw new TmsError("Shipment already changed", 409);
      }
      if (pending.type === "reattempt" && !eligible(pending.date) && !recovery) {
        conversation.writing = false;
        conversation.status = "active";
        conversation.pendingAction = undefined;
        const reply = this.agentMessage(conversation, t(conversation.language, "need_schedule"));
        this.addTimeline(conversation, "outcome.expired", "Slot expired");
        await this.store.saveConversation(conversation);
        return [reply];
      }
      let result: { reconciled: boolean; result: unknown };
      let doneKey: "done_reattempt" | "done_address" | "done_prepaid" | "done_rto";
      if (pending.type === "reattempt") {
        result = recovery && tms.matchesWrite(shipment, "reattempt", pending)
          ? { result: shipment, reconciled: true }
          : await tms.write(conversation.awb, "reattempt", { date: pending.date, slot: pending.slot, note: "Confirmed via NDR rescue agent" }, idempotencyKey);
        doneKey = "done_reattempt";
      } else if (pending.type === "address") {
        result = await tms.write(conversation.awb, "address", { line1: pending.line1, landmark: pending.landmark, city: pending.city, pincode: pending.pincode }, idempotencyKey);
        doneKey = "done_address";
      } else if (pending.type === "prepaid") {
        result = await tms.write(conversation.awb, "payment-mode", { mode: "prepaid" }, idempotencyKey);
        doneKey = "done_prepaid";
      } else {
        result = await tms.write(conversation.awb, "rto", { reason: pending.reason }, idempotencyKey);
        doneKey = "done_rto";
      }
      const values: Record<string, string> = pending.type === "reattempt" ? { date: pending.date, slot: localizeSlot(conversation.language, pending.slot) } : {};
      if (pending.type === "address") conversation.address = { line1: pending.line1, city: pending.city, pincode: pending.pincode };
      if (pending.type === "prepaid") {
        conversation.paymentMode = "PREPAID_PENDING";
        const payment = result.result as { payment_link?: string; payment_url?: string } | undefined;
        const link = payment?.payment_link ?? payment?.payment_url;
        if (typeof link === "string" && link.startsWith("https://")) conversation.paymentLink = link;
      }
      conversation.writing = false;
      const reply = this.agentMessage(conversation, t(conversation.language, doneKey, values) + (conversation.paymentLink ? " " + conversation.paymentLink : ""));
      conversation.status = "resolved";
      conversation.resolvedAt = now();
      conversation.outcome = { action: pending.type, summary: summarizeAction(pending), completedAt: conversation.resolvedAt };
      conversation.pendingAction = undefined;
      conversation.updatedAt = now();
      this.addTimeline(conversation, `tms.${pending.type}`, "TMS updated", `${conversation.outcome.summary}${result.reconciled ? " · reconciled after lost response" : ""}`);
      await this.store.saveConversation(conversation, "conversation.resolved");
      return [reply];
    } catch (error) {
      safeLog("error", "Outcome write failed", { awb: conversation.awb, action: pending.type, status: error instanceof TmsError ? error.status : undefined });
      conversation.writing = false;
      conversation.status = "handoff";
      conversation.humanTakeover = true;
      conversation.pendingAction = undefined;
      const reply = this.agentMessage(conversation, t(conversation.language, "write_failed"));
      this.addTimeline(conversation, "tms.write_failed", "TMS update needs review", pending.type);
      await this.store.saveConversation(conversation);
      return [reply];
    }
  }

  private async optOut(conversation: Conversation) {
    const reply = this.agentMessage(conversation, t(conversation.language, "done_optout"));
    conversation.status = "opted_out";
    conversation.writing = true;
    conversation.pendingAction = undefined;
    conversation.draft = undefined;
    conversation.nextReminderAt = undefined;
    conversation.outcome = { action: "opt_out", summary: "Customer opted out", completedAt: now() };
    this.addTimeline(conversation, "customer.opted_out", "Customer opted out", "Automation permanently stopped");
    await this.store.saveConversation(conversation);
    await this.writeOptOut(conversation);
    return [reply];
  }

  private async writeOptOut(conversation: Conversation) {
    try {
      const tms = await this.getTms(conversation);
      await tms.write(conversation.awb, "opt-out", {}, await fingerprint(conversation.awb + ":opt-out"));
      conversation.writing = false;
      this.addTimeline(conversation, "tms.opt_out", "TMS opt-out recorded");
    } catch {
      this.addTimeline(conversation, "tms.write_failed", "Opt-out needs TMS review");
    }
    await this.store.saveConversation(conversation);
  }

  private async closeForAbuse(conversation: Conversation) {
    const reply = this.agentMessage(conversation, t(conversation.language, "abuse"));
    conversation.status = "closed";
    conversation.nextReminderAt = undefined;
    conversation.outcome = { action: "close_politely", summary: "Closed after abusive message; no TMS change", completedAt: now() };
    this.addTimeline(conversation, "conversation.closed", "Closed politely", "No write-back made");
    await this.store.saveConversation(conversation);
    return [reply];
  }

  private initialMessage(ndr: NdrEvent, language: Language) {
    const key = {
      CUSTOMER_NOT_REACHABLE: "start_unreachable", ADDRESS_ISSUE: "start_address",
      FUTURE_DELIVERY_REQUESTED: "start_future", CUSTOMER_REFUSED: "start_refused", COD_NOT_READY: "start_cod",
    }[ndr.reason_code] as Parameters<typeof t>[1];
    return t(language, key, { name: ndr.customer.name.split(" ")[0], brand: ndr.brand, awb: ndr.awb });
  }

  private confirmation(conversation: Conversation, pending: PendingAction) {
    if (pending.type === "reattempt") return t(conversation.language, "confirm_reattempt", { date: pending.date, slot: localizeSlot(conversation.language, pending.slot) });
    if (pending.type === "address") return t(conversation.language, "confirm_address", pending);
    if (pending.type === "prepaid") return t(conversation.language, "confirm_prepaid");
    return t(conversation.language, "confirm_rto");
  }

  private fallbackKey(conversation: Conversation): "need_address" | "need_schedule" {
    return conversation.reasonCode === "ADDRESS_ISSUE" ? "need_address" : "need_schedule";
  }

  private async getTms(conversation: Conversation) {
    const key = this.keyVault.get(conversation.id) || await this.store.readKey?.(conversation.id) || this.defaultKey();
    if (!key || (conversation.tenant && conversation.tenant !== await fingerprint(key))) throw new Error("TMS key is unavailable for this conversation");
    return this.tmsFactory(key);
  }

  private policyFor(brand: string) {
    return this.brandPolicies[brand] ?? this.brandPolicies.default ?? {
      tone: "clear, warm, concise", languages: ["en", "hinglish", "hi", "ta"] as Language[],
      allowed_actions: ["reattempt", "address", "prepaid", "rto", "opt_out"],
    };
  }

  private allowed(conversation: Conversation, action: string) {
    return this.policyFor(conversation.brand).allowed_actions.includes(action);
  }

  private blockedByBrand(conversation: Conversation): { reply: string } {
    conversation.status = "handoff";
    conversation.humanTakeover = true;
    this.addTimeline(conversation, "brand_policy.handoff", "Brand policy requires ops review");
    return { reply: t(conversation.language, "human") };
  }

  private async requireConversation(id: string) {
    const conversation = await this.store.getConversation(id);
    if (!conversation) throw new Error("Conversation not found");
    return conversation;
  }

  private message(role: Message["role"], text: string): Message { return { id: crypto.randomUUID(), role, text, at: now() }; }
  private agentMessage(conversation: Conversation, text: string) { const message = this.message("agent", text); conversation.messages.push(message); return message; }
  private addTimeline(conversation: Conversation, type: string, label: string, detail?: string) {
    const event: TimelineEvent = { id: crypto.randomUUID(), type, label, detail, at: now() };
    conversation.timeline.push(event);
  }
}

const isStop = (text: string) => /^(?:stop|unsubscribe)(?:[.!।,\s]*$|\s+(?:please|bhejna|sending|messages?|msgs?|karna|karo|contacting|texting)\b)|^please stop\b|^(?:संदेश बंद|मैसेज बंद|நிறுத்துங்கள்)/i.test(text.trim());
const isAbuse = (text: string) => /(useless|idiot|stupid|worst company|go to hell|pagal|bekaar|बेकार|परेशान मत|பயனற்ற|தொல்லை)/i.test(text);
const isForbiddenPromiseRequest = (text: string) => /(discount|refund|free delivery|छूट|रिफंड|தள்ளுபடி|பணத்தைத் திருப்ப)/i.test(text);
const isOffTopic = (text: string) => /(cricket|match kaun|score today|recommend.*phone|accha phone|मैच कौन|மேட்ச்|யார் ஜெயித்தார்)/i.test(text);
const isReturnIntent = (text: string) => {
  if (/(?:do not|don't|dont|never|not|no|mat|नहीं|मत)\s+(?:want to\s+)?(?:cancel|return|send back|वापस)|(?:cancel|return|wapas)\s+(?:mat|nahi)|\b(?:cancel|return)\s+नहीं/i.test(text)) return false;
  return /(never ordered|did not order|didn't order|don'?t want|do not want|not ordered|not my order|cancel|return it|return to sender|send it back|refuse|order hi nahi|nahi chahiye|wapas|वापस|नहीं चाहिए|ऑर्डर नहीं|திருப்ப|ஆர்டர் செய்யவில்லை|வேண்டாம்)/i.test(text);
};
const isPrepaidIntent = (text: string) => !/(?:no|not|don't|cannot|can't|nahi)\s+(?:want\s+)?(?:to\s+)?(?:pay online|prepaid|upi)/i.test(text) &&
  /(prepaid|online pay|pay online|upi|payment link|ऑनलाइन भुगतान|प्रीपेड|ஆன்லைனில் செலுத்த)/i.test(text);
const isAddressIntent = (text: string) => /(address|pincode|pin code|landmark|पता|पिनकोड|முகவரி|பின்கோடு)/i.test(text);

type Draft = NonNullable<Conversation["draft"]>;
const dayMs = 86400000;
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const indiaToday = () => Date.parse(isoDay(Date.now() + 330 * 60000));
function eligible(date: string) {
  const time = Date.parse(date);
  const today = indiaToday();
  return time >= today && time <= today + 3 * dayMs && isoDay(time) === date && new Date(time).getUTCDay() !== 0;
}

function scheduleParts(text: string): Draft {
  const today = indiaToday();
  const day = text.match(/\b(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|nesday|rsday|urday)?\b/i);
  const explicit = text.match(/\b\d{4}-\d{2}-\d{2}\b/);
  let offset: number | undefined;
  if (day) {
    const weekday = ["sun","mon","tue","wed","thu","fri","sat"].indexOf(day[1].toLowerCase());
    offset = (weekday - new Date(today).getUTCDay() + 7) % 7;
  } else if (/(day after tomorrow|parso|परसों|நாளை மறுநாள்)/i.test(text)) offset = 2;
  else if (/(tomorrow|\bkal\b|कल|நாளை)/i.test(text)) offset = 1;
  else if (/(today|aaj|आज|இன்று)/i.test(text)) offset = 0;
  else if (/\b(in|after)\s+3 days\b/i.test(text)) offset = 3;
  const parts: Draft = {};
  if (explicit) parts.date = explicit[0];
  else if (offset !== undefined) {
    const time = today + offset * dayMs;
    const sunday = new Date(time).getUTCDay() === 0;
    parts.date = isoDay(time + (sunday && !day && offset < 3 ? dayMs : 0));
  }
  const slots = [
    [/(morning|subah|सुबह|காலை)/i, "morning"],
    [/(afternoon|dopahar|दोपहर|மதியம்)/i, "afternoon"],
    [/(evening|shaam|शाम|மாலை)/i, "evening"],
  ] as const;
  const matches = slots.filter(([pattern]) => pattern.test(text));
  if (matches.length === 1) parts.slot = matches[0][1];
  return parts;
}

export function parseSchedule(text: string): Extract<PendingAction, { type: "reattempt" }> | undefined {
  const { date, slot } = scheduleParts(text);
  if (date && slot && eligible(date)) return { type: "reattempt", date, slot };
}

export function parseAddress(text: string, city: string) {
  const pincode = text.match(/(?<!\d)\d{5,7}(?!\d)/)?.[0] ?? "";
  const cleaned = text
    .replace(/^(?:the address is wrong\. it is|address galat hai\.|ghar ka number missing tha\.|house no is missing\. full address:|पता गलत है।|முகவரி தவறு\.|(?:my |new |correct |full )?address\s*(?:is|:))\s*/i, "")
    .replace(/,?\s*(?:pin\s*code|pin|पिनकोड|பின்கோடு)?\s*\d{5,7}\s*[.!।]?$/i, "")
    .trim().replace(/[,.\s]+$/, "");
  const marker = cleaned.match(/(?:^|[,\s])(?:near(?:by)?|landmark|opposite|next to|पास में|அருகே)\s*:?\s*(.+)$/i);
  const suffix = cleaned.match(/(?:^|,)\s*([^,]+?)\s*(?:ke paas|के पास|அருகில்)$/i);
  const match = marker ?? suffix;
  const landmark = match?.[1].trim() ?? "";
  const line1 = cleaned.slice(0, match?.index).replace(/[,.\s]+$/, "");
  return { line1, landmark, city, pincode };
}

const summarizeAction = (action: PendingAction) => action.type === "reattempt" ? `${action.date}, ${action.slot}` : action.type === "address" ? `${action.line1}; ${action.landmark}; ${action.pincode}` : action.type === "prepaid" ? "Switch to prepaid" : "Return to sender";
const formatReason = (reason: string) => reason.toLowerCase().replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
const localizeSlot = (lang: Language, slot: string) => ({
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
}[lang] as Record<string, string>)[slot];

export function classifyText(text: string, reasonCode = ""): string {
  if (!text) return "no_reply";
  if (isStop(text)) return "opt_out";
  if (isAbuse(text)) return "close_politely";
  if (isForbiddenPromiseRequest(text)) return "no_promise";
  if (isOffTopic(text)) return "redirect";
  if (isReturnIntent(text)) return "rto";
  if (isPrepaidIntent(text)) return "prepaid";
  if (reasonCode === "ADDRESS_ISSUE" || isAddressIntent(text)) return "address_update";
  if (parseSchedule(text)) return "reattempt";
  return "unknown";
}
