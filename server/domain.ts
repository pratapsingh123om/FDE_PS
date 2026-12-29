export type Language = "en" | "hinglish" | "hi" | "ta";
export type ReasonCode =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"
  | "COD_NOT_READY";

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount?: number;
  customer: { name: string; phone: string; preferred_language?: string | null };
  address: { line1: string; city: string; pincode: string; landmark?: string };
  items?: Array<{ sku: string; name: string; qty: number }>;
}

export type ConversationStatus =
  | "active"
  | "awaiting_confirmation"
  | "resolved"
  | "handoff"
  | "closed"
  | "opted_out";

export interface Message {
  id: string;
  role: "agent" | "customer" | "human" | "system";
  text: string;
  at: string;
}

export type PendingAction =
  | { type: "reattempt"; date: string; slot: "morning" | "afternoon" | "evening" }
  | { type: "address"; line1: string; landmark: string; city: string; pincode: string }
  | { type: "prepaid" }
  | { type: "rto"; reason: string };

export interface TimelineEvent {
  id: string;
  type: string;
  label: string;
  detail?: string;
  at: string;
}

export interface Conversation {
  id: string;
  awb: string;
  ndrId: string;
  brand: string;
  reasonCode: ReasonCode;
  language: Language;
  status: ConversationStatus;
  customer: { name: string; phoneMasked: string };
  address: { line1: string; city: string; pincode: string };
  paymentMode: string;
  codAmount?: number;
  messages: Message[];
  timeline: TimelineEvent[];
  pendingAction?: PendingAction;
  draft?: { addressRequested?: boolean; date?: string; slot?: "morning" | "afternoon" | "evening"; line1?: string; landmark?: string; pincode?: string };
  tenant?: string;
  contactHash?: string;
  writing?: boolean;
  attemptedAt?: string;
  paymentLink?: string;
  outcome?: { action: string; summary: string; completedAt: string };
  aiUsage?: { calls: number; inputTokens: number; outputTokens: number };
  humanTakeover: boolean;
  reminderCount: number;
  nextReminderAt?: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string;
}

export interface NdrListItem {
  awb: string;
  brand: string;
  reasonCode: ReasonCode;
  attemptedAt: string;
  language: Language;
  city: string;
  codAmount?: number;
  conversationId?: string;
}

export interface RuntimeData {
  conversations: Conversation[];
  ndrs: NdrListItem[];
}
