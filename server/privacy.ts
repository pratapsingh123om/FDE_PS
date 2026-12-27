const PHONE = /(?<!\d)(?:\+?91[-\s]?)?[6-9]\d{9}(?!\d)/g;
const PINCODE = /(?<!\d)[1-9]\d{5}(?!\d)/g;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

export function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? `******${digits.slice(-4)}` : "******";
}

export function maskPii(value: unknown): unknown {
  if (typeof value === "string") {
    return value
      .replace(PHONE, (match) => `${"*".repeat(Math.max(0, match.length - 4))}${match.slice(-4)}`)
      .replace(PINCODE, "[PINCODE]")
      .replace(EMAIL, "[EMAIL]");
  }
  if (Array.isArray(value)) return value.map(maskPii);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, val]) => [
        key,
        /phone|address|line1|api.?key|authorization/i.test(key) ? "[REDACTED]" : maskPii(val),
      ]),
    );
  }
  return value;
}

export const safeLog = (level: "info" | "warn" | "error", message: string, data?: unknown) => {
  const entry = { level, message, ...(data === undefined ? {} : { data: maskPii(data) }), at: new Date().toISOString() };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
};
