import type { Conversation } from "./domain.js";

export function metrics(conversations: Conversation[], inputRate = 0, outputRate = 0) {
  const contacted = conversations.filter(c => c.messages.some(m => m.role === "agent")).length;
  const resolved = conversations.filter((c) => c.status === "resolved").length;
  const rescued = conversations.filter((c) => ["reattempt", "address", "prepaid"].includes(c.outcome?.action ?? "")).length;
  const durations = conversations
    .filter((c) => c.resolvedAt)
    .map((c) => new Date(c.resolvedAt!).getTime() - new Date(c.createdAt).getTime())
    .sort((a, b) => a - b);
  const middle = Math.floor(durations.length / 2);
  const medianMs = durations.length ? (durations[middle] + durations[Math.floor((durations.length - 1) / 2)]) / 2 : 0;
  const rate = (value: number) => Number.isFinite(value) && value >= 0 ? value : 0;
  const aiCost = conversations.reduce((sum, c) => sum + ((c.aiUsage?.inputTokens ?? 0) * rate(inputRate)
    + (c.aiUsage?.outputTokens ?? 0) * rate(outputRate)) / 1_000_000, 0);
  const estimatedCost = contacted * 0.12 + aiCost;
  return {
    contacted, resolved, rescued,
    rescuedPercent: contacted ? Math.round((rescued / contacted) * 1000) / 10 : 0,
    medianResolveMinutes: Math.round((medianMs / 60_000) * 10) / 10,
    estimatedCostPerRescue: rescued ? Math.round((estimatedCost / rescued) * 100) / 100 : 0,
    awaitingOps: conversations.filter((c) => c.status === "handoff").length,
  };
}
