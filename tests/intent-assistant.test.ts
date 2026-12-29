import { afterEach, expect, it, vi } from "vitest";
import { createIntentAssistant } from "../server/agent/intent-assistant.js";

const assist = createIntentAssistant("test-key");
afterEach(() => vi.unstubAllGlobals());

it("sends only semantic labels for an eligible paraphrase", async () => {
  const request = vi.fn().mockResolvedValue(Response.json({
    choices: [{ finish_reason: "stop", message: { content: '{"intent":"prepaid"}' } }],
    usage: { prompt_tokens: 100, completion_tokens: 10 },
  }));
  vi.stubGlobal("fetch", request);
  expect(await assist("Could I settle by card instead?")).toEqual({ intent: "prepaid", inputTokens: 100, outputTokens: 10 });
  const body = JSON.parse(request.mock.calls[0][1].body);
  expect(JSON.parse(body.messages[1].content)).toEqual(["ask", "self", "pay", "connector", "digital", "instead"]);
  expect(request.mock.calls[0][0]).toBe("https://openrouter.ai/api/v1/chat/completions");
  expect(body.model).toBe("openrouter/free");
  expect(body.provider.max_price).toEqual({ prompt: 0, completion: 0 });
});

it.each(["Can I pay by card, call 9876543210", "pay by card at Hill Road", "pay by card a@b.com",
  "I am Priya. Can I pay by card?", "कार्ड 110016", "அட்டை 98765"])("keeps sensitive or unrecognized input local: %s", async text => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  expect(await assist(text)).toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it.each([
  ["I want to change the location", "address"],
  ["Mujhe delivery ki jagah badalni hai", "address"],
  ["मुझे डिलीवरी की जगह बदलनी है", "address"],
  ["நான் இடத்தை மாற்ற வேண்டும்", "address"],
  ["Do not change the location", "unclear"],
  ["Change the location and pay by card", "unclear"],
])("resolves clear delivery changes without overriding negation or conflicts: %s", async (text, expected) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
    choices: [{ finish_reason: "stop", message: { content: '{"intent":"unclear"}' } }],
    usage: { prompt_tokens: 100, completion_tokens: 10 },
  })));
  expect((await assist(text))?.intent).toBe(expected);
});

it("falls back on provider errors, timeouts, and invalid decisions", async () => {
  const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockRejectedValueOnce(new Error("timeout"))
    .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"intent":"confirm"}' } }],
      usage: { prompt_tokens: 100, completion_tokens: 10 } }));
  vi.stubGlobal("fetch", request);
  for (let i = 0; i < 3; i++) expect((await assist("Can I pay by card?"))?.intent).toBe("unavailable");
});
