import { z } from "zod";
import { decision, intents, intentSignals, type AssistantResult, type IntentAssistant } from "./signals.js";
export type { IntentAssistant } from "./signals.js";

const completion = z.object({
  choices: z.array(z.object({ finish_reason: z.string(), message: z.object({ content: z.string().nullable(), refusal: z.string().nullable().optional() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number().int().nonnegative(), completion_tokens: z.number().int().nonnegative() }),
});

export function createIntentAssistant(apiKey: string) {
  const classify = async (signals: string[]) => {
    const result: AssistantResult = { intent: "unavailable", inputTokens: 0, outputTokens: 0 };
    try {
      const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { Authorization: "Bearer " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "openrouter/free", max_tokens: 512, reasoning: { enabled: false },
          provider: { require_parameters: true, max_price: { prompt: 0, completion: 0 } },
          messages: [
            { role: "system", content: "Classify a failed delivery customer's ordered semantic labels. Choose prepaid for a clear request to pay digitally, rto for an explicit request to send the parcel back, schedule for a retry, address for a location change, or human for an operator request. The location label means the delivery destination. A change to that destination is address even if the customer has not supplied the new address yet. Examples: [self,want,connector,change,connector,location] => address. [location,change] => address. [location,negate,change] => unclear. Respect negation. If the customer merely mentions a topic, expresses conflicting requests, or intent is uncertain, choose unclear." },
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
        // An explicit destination change only asks for details. Never infer a write.
        if (result.intent === "unclear" && signals.includes("location") && signals.includes("change")
          && signals.every(label => ["location", "change", "self", "want", "connector", "polite", "ask", "parcel", "dispatch"].includes(label))) {
          result.intent = "address";
        }
      }
    } catch { /* Keep provider errors, credentials and payloads out of logs. */ }
    return result;
  };
  const assist: IntentAssistant = async text => {
    const signals = intentSignals(text);
    if (signals) return classify(signals);
  };
  return Object.assign(assist, { classify });
}
