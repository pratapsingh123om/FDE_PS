import { afterEach, describe, expect, it, vi } from "vitest";
import { TmsClient } from "../server/tms/client.js";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("TMS client resilience", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("RL-01 reuses one key when a committed booking loses its response", async () => {
    vi.useFakeTimers();
    const booked = new Set<string>();
    const mock = vi.fn(async (_url: string, init: RequestInit) => {
      const key = new Headers(init.headers).get("idempotency-key")!;
      if (booked.has(key)) return json({ status: "REATTEMPT_SCHEDULED" });
      booked.add(key);
      throw new TypeError("lost response");
    });
    vi.stubGlobal("fetch", mock);
    const request = new TmsClient("https://tms.test", "committed").write("A", "reattempt", {date: "2026-12-28", slot: "morning"}, "one");
    await vi.runAllTimersAsync();
    await request;
    expect(booked.size).toBe(1);
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("SY-04 honors Retry-After before retrying 429 and 500", async () => {
    vi.useFakeTimers();
    const mock = vi.fn().mockResolvedValueOnce(new Response("busy", {status: 429, headers: {"Retry-After":"2"}}))
      .mockResolvedValueOnce(json({}, 500)).mockResolvedValueOnce(json({status: "NDR"}));
    vi.stubGlobal("fetch", mock);
    const request = new TmsClient("https://tms.test", "busy").getShipment("A");
    await vi.advanceTimersByTimeAsync(1999);
    expect(mock).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    await expect(request).resolves.toMatchObject({status: "NDR"});
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("SY-03, SY-05 reserve capacity during a 40-page sync", async () => {
    vi.useFakeTimers();
    const times: number[] = [];
    const mock = vi.fn(async (url: string) => {
      times.push(Date.now());
      const page = Number(new URL(url).searchParams.get("page"));
      return page ? json({data: [{awb: String(page)}], next_page: page < 40 ? page + 1 : null}) : json({status: "NDR"});
    });
    vi.stubGlobal("fetch", mock);
    const client = new TmsClient("https://tms.test", "rolling");
    const feed = client.listNdrs();
    await vi.advanceTimersByTimeAsync(10);
    expect(times).toHaveLength(24);
    await client.getShipment("A");
    await client.write("A", "reattempt", {}, "booking");
    expect(times).toHaveLength(26);
    await vi.runAllTimersAsync();
    expect(await feed).toHaveLength(40);
    for (const time of times) expect(times.filter(t => t >= time && t < time + 60000).length).toBeLessThanOrEqual(30);
  });

  it("RL-02 does not confuse old timeline detail or false opt-out with success", () => {
    const client = new TmsClient("https://tms.test", "old");
    const shipment = { opted_out: false, timeline: [{detail:"2026-12-28 morning"}] };
    expect(client.matchesWrite(shipment, "opt-out", {})).toBe(false);
    expect(client.matchesWrite(shipment, "reattempt", {date:"2026-12-28", slot:"morning"})).toBe(false);
  });

  it("retries transient 500 responses", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ error: "flaky" }, 500))
      .mockResolvedValueOnce(json({ items: [{ awb: "AWB1" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const ndr = await new TmsClient("https://tms.test", "retry-key").getNdr("AWB1");
    expect(ndr.awb).toBe("AWB1");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("follows every pagination cursor", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ items: [{ awb: "A" }], next_page: 2 }))
      .mockResolvedValueOnce(json({ items: [{ awb: "B" }], next_page: null }));
    vi.stubGlobal("fetch", fetchMock);
    const rows = await new TmsClient("https://tms.test", "page-key").listNdrs();
    expect(rows.map((row) => row.awb)).toEqual(["A", "B"]);
  });

  it("reconciles a lost successful write response", async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError("socket closed"))
      .mockRejectedValueOnce(new TypeError("socket closed"))
      .mockRejectedValueOnce(new TypeError("socket closed"))
      .mockRejectedValueOnce(new TypeError("socket closed"))
      .mockRejectedValueOnce(new TypeError("socket closed"))
      .mockResolvedValueOnce(json({ awb: "AWB2", payment_mode: "prepaid" }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await new TmsClient("https://tms.test", "lost-key").write("AWB2", "payment-mode", { mode: "prepaid" }, "stable-key");
    expect(result.reconciled).toBe(true);
    const firstHeaders = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(firstHeaders["idempotency-key"]).toBe("stable-key");
  }, 15_000);
});
