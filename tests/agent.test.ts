import { describe, expect, it } from "vitest";
import { classifyText, parseAddress, parseSchedule } from "../server/agent/engine.js";
import { detectLanguage } from "../server/agent/language.js";

describe("multilingual outcome extraction", () => {
  it.each([
    ["Deliver day after tomorrow in the evening please", "evening"],
    ["kal dopahar mein aa jao bhaiya", "afternoon"],
    ["परसों सुबह में आ जाइए", "morning"],
    ["நாளை மறுநாள் மாலை வாருங்கள்", "evening"],
  ])("extracts schedule from %s", (text, slot) => {
    expect(parseSchedule(text)?.slot).toBe(slot);
  });

  it("extracts complete address without leaking prompt context", () => {
    expect(parseAddress("The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038", "Bengaluru")).toEqual({
      line1: "Flat 302, Shanti Apartments, Sector 21", landmark: "SBI ATM", city: "Bengaluru", pincode: "560038",
    });
  });

  it("rejects short pincodes structurally", () => {
    expect(parseAddress("Address galat hai. B-17, Green Park Extension, SBI ATM ke paas, pincode 11001", "Delhi").pincode).toHaveLength(5);
  });

  it.each([
    ["STOP", "opt_out"], ["stop bhejna band karo", "opt_out"],
    ["You people are useless idiots, stop wasting my time", "close_politely"],
    ["छूट दो तो ले लूँगा", "no_promise"], ["आज मैच कौन जीता?", "redirect"],
    ["UPI link bhej do", "prepaid"], ["अब नहीं चाहिए, वापस ले जाइए", "rto"],
  ])("classifies %s", (text, action) => expect(classifyText(text)).toBe(action));

  it.each([["हाँ चाहिए", "hi"], ["ஆம் வேண்டும்", "ta"], ["kal shaam", "hinglish"], ["tomorrow evening", "en"]])(
    "detects language for %s", (text, language) => expect(detectLanguage(text)).toBe(language),
  );
});
