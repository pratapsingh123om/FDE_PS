// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { DemoDesk } from "../src/demo";

const now = new Date().toISOString();
const conversation = {
  id: "case-a", awb: "DLVTEST001", brand: "Plum", reasonCode: "ADDRESS_ISSUE",
  language: "hi", status: "handoff", humanTakeover: true,
  customer: { name: "Demo", phoneMasked: "******0000" }, address: {city: "Delhi"},
  messages: [{ id: "m1", role: "customer", text: "<img src=x onerror=alert(1)>", at: now }],
  timeline: [{id: "e1", label: "Customer replied", at: now}], updatedAt: now, createdAt: now,
};
const data = {
  metrics: {contacted:1, resolved:0, rescued:0, rescuedPercent:0, medianResolveMinutes:0, estimatedCostPerRescue:0, awaitingOps:1},
  conversations: [conversation],
  ndrs: [{awb:"DLVSAMPLE001", brand:"Wakefit", city:"Pune", language:"en", reasonCode:"COD_NOT_READY", attemptedAt:now}],
};
let root: ReturnType<typeof createRoot>;
let fetcher: ReturnType<typeof vi.fn>;
const button = (label: string) => Array.from(document.querySelectorAll("button")).find(b => b.textContent?.includes(label))!;
const openRow = (awb: string) => act(() => {
  const row = Array.from(document.querySelectorAll("tbody tr")).find(item => item.textContent?.includes(awb));
  row!.dispatchEvent(new MouseEvent("click", {bubbles: true}));
});
const type = (element: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, text);
  element.dispatchEvent(new Event("input", {bubbles:true}));
};
beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("EventSource", class { close() {} });
  Element.prototype.scrollIntoView = vi.fn();
  fetcher = vi.fn().mockResolvedValue({ok:true, json: async () => data});
  vi.stubGlobal("fetch", fetcher);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(<App />));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it("UI-02 through UI-06 filter by AWB, language and reason", () => {
  const search = document.querySelector("input")!;
  act(() => type(search, "  dlvtest001  "));
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
  act(() => type(search, "missing"));
  expect(document.body.textContent).toContain("No shipments match");
  act(() => type(search, ""));
  const filters = document.querySelectorAll("select");
  const change = (index: number, value: string) => act(() => {
    filters[index].value = value;
    filters[index].dispatchEvent(new Event("change", {bubbles:true}));
  });
  change(1, "ADDRESS_ISSUE");
  change(2, "hi");
  expect(document.querySelectorAll("tbody tr")).toHaveLength(1);
  change(2, "en");
  expect(document.querySelectorAll("tbody tr")).toHaveLength(0);
  change(1, "all");
  change(2, "all");
  expect(document.querySelectorAll("tbody tr")).toHaveLength(2);
});

it("UI-07, UI-10, UI-14, UI-18 render text safely and isolate drawers", () => {
  openRow(conversation.awb);
  expect(document.querySelector(".bubble")?.textContent).toContain("<img src=x");
  expect(document.querySelector("img")).toBeNull();
  act(() => button("Timeline").click());
  expect(document.querySelector(".timeline")?.textContent).toContain("Customer replied");
  act(() => document.querySelector<HTMLButtonElement>(".back-button")!.click());
  openRow("DLVSAMPLE");
  expect(document.querySelector(".drawer")?.textContent).not.toContain("Customer replied");
  expect(button("Start conversation").disabled).toBe(true);
});

it("UI-12 and UI-13 preserve the draft on a failed double-click send", async () => {
  openRow(conversation.awb);
  const input = document.querySelector("textarea")!;
  act(() => type(input, "Hello"));
  fetcher.mockRejectedValueOnce(new Error("offline"));
  const send = document.querySelector<HTMLButtonElement>('[aria-label="Send reply"]')!;
  await act(async () => { send.click(); send.click(); });
  expect(fetcher.mock.calls.filter(call => call[0].endsWith("/messages"))).toHaveLength(1);
  expect(input.value).toBe("Hello");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not confirm");
});

it("public visitors can confirm a booking and see the timeline without an ops request", async () => {
  const demo = new DemoDesk();
  await demo.init();
  const receive = vi.spyOn(demo.engine, "receiveCustomerMessage");
  fetcher.mockClear();
  await act(async () => root.render(<App demo={demo} />));
  expect(document.querySelectorAll("tbody tr")).toHaveLength(10);
  openRow("DEMO-1001");
  const send = document.querySelector<HTMLButtonElement>('[aria-label="Send reply"]')!;
  act(() => button("Use example").click());
  await act(async () => { send.click(); await receive.mock.results[0].value; });
  expect(document.querySelector(".drawer")?.textContent).toContain("Awaiting Confirmation");
  act(() => button("Use example").click());
  await act(async () => { send.click(); await receive.mock.results[1].value; });
  act(() => button("Timeline").click());
  expect(document.querySelector(".timeline")?.textContent).toContain("TMS updated");
  expect(demo.overview().metrics.rescued).toBe(1);
  expect(fetcher).not.toHaveBeenCalled();
});

it("public AI sends just labels and confirms prepaid locally", async () => {
  const demo = new DemoDesk();
  await demo.init();
  const receive = vi.spyOn(demo.engine, "receiveCustomerMessage");
  fetcher.mockClear().mockResolvedValueOnce(Response.json({ intent: "prepaid" }));
  await act(async () => root.render(<App demo={demo} />));
  openRow("DEMO-1001");
  const send = document.querySelector<HTMLButtonElement>('[aria-label="Send reply"]')!;
  act(() => type(document.querySelector("textarea")!, "Could I settle by card instead?"));
  await act(async () => { send.click(); await receive.mock.results[0].value; });
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, options] = fetcher.mock.calls[0];
  expect(url).toBe("/api/demo/intent");
  expect(options.credentials).toBe("omit");
  expect(JSON.parse(options.body)).toEqual({ signals: ["ask", "self", "pay", "connector", "digital", "instead"] });
  expect(demo.overview().metrics.rescued).toBe(0);
  expect(demo.listConversations()[0].pendingAction).toEqual({ type: "prepaid" });
  act(() => button("Use example").click());
  await act(async () => { send.click(); await receive.mock.results[1].value; });
  act(() => button("Timeline").click());
  expect(document.querySelector(".timeline")?.textContent).toContain("AI intent check");
  expect(demo.overview().metrics.rescued).toBe(1);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it("public demo falls back to clarification when the provider fails", async () => {
  const demo = new DemoDesk();
  await demo.init();
  fetcher.mockRejectedValueOnce(new Error("offline"));
  const c = demo.listConversations()[0];
  await demo.engine.receiveCustomerMessage(c.id, "Could I settle by card instead?");
  expect(c.status).toBe("active");
  expect(c.pendingAction).toBeUndefined();
  expect(c.timeline).toContainEqual(expect.objectContaining({ type: "ai.intent", detail: "unavailable" }));
});

it("public takeover allows both sides of the chat and stays isolated from other visitors", async () => {
  const demo = new DemoDesk();
  await demo.init();
  const takeover = vi.spyOn(demo.engine, "setTakeover");
  const human = vi.spyOn(demo.engine, "humanMessage");
  const receive = vi.spyOn(demo.engine, "receiveCustomerMessage");
  fetcher.mockClear();
  await act(async () => root.render(<App demo={demo} />));
  openRow("DEMO-1001");
  await act(async () => { button("Take over").click(); await takeover.mock.results[0].value; });
  const send = document.querySelector<HTMLButtonElement>('[aria-label="Send reply"]')!;
  act(() => type(document.querySelector("textarea")!, "How can I help?"));
  await act(async () => { send.click(); await human.mock.results[0].value; });
  act(() => button("Switch to customer").click());
  act(() => type(document.querySelector("textarea")!, "STOP"));
  await act(async () => { send.click(); await receive.mock.results[0].value; });
  expect(document.querySelector(".drawer")?.textContent).toContain("Opted Out");
  const fresh = new DemoDesk();
  await fresh.init();
  expect(fresh.overview().conversations[0].status).toBe("active");
  expect(fetcher).not.toHaveBeenCalled();
});
