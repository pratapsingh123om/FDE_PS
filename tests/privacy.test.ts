import { describe, expect, it, vi } from "vitest";
import { maskPhone, maskPii, safeLog } from "../server/privacy.js";

describe("PII safety", () => {
  it("masks phone numbers, pincodes, email and sensitive object fields", () => {
    expect(maskPhone("919876543210")).toBe("******3210");
    const masked = maskPii({ phone: "9876543210", note: "Call 9876543210 at 560038 or a@b.com", address: "12 Main Road" });
    expect(masked).toEqual({ phone: "[REDACTED]", note: "Call ******3210 at [PINCODE] or [EMAIL]", address: "[REDACTED]" });
  });

  it("never writes raw PII through the logger", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    safeLog("info", "test", { phone: "9876543210", line1: "12 Main Road" });
    expect(spy.mock.calls[0][0]).not.toContain("9876543210");
    expect(spy.mock.calls[0][0]).not.toContain("12 Main Road");
    spy.mockRestore();
  });
});
