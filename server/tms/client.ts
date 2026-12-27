import { createHash } from "node:crypto";
import type { NdrEvent } from "../domain.js";
import { safeLog } from "../privacy.js";

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

type Reserve = (tenant: string, limit: number) => Promise<number>;

class RollingRateLimiter {
  private timestamps: number[] = [];
  private queue = Promise.resolve();

  schedule<T>(work: () => Promise<T>, feed = false, reserve?: () => Promise<number>): Promise<T> {
    const acquire = async (): Promise<number> => {
      const now = Date.now();
      this.timestamps = this.timestamps.filter(time => now - time < 60_000);
      const max = feed ? 24 : 30;
      if (this.timestamps.length >= max) return 60_050 - (now - this.timestamps[0]);
      this.timestamps.push(now);
      return 0;
    };
    // A sleeping feed page must leave room for shipment reads and confirmed writes.
    const result = (async () => {
      while (true) {
        const turn = this.queue.then(reserve ?? acquire);
        this.queue = turn.then(() => undefined, () => undefined);
        const delay = await turn;
        if (!delay) return work();
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    })();
    return result;
  }
}

const limiters = new Map<string, RollingRateLimiter>();
const limiterFor = (key: string) => {
  const fingerprint = createHash("sha256").update(key).digest("hex").slice(0, 12);
  if (!limiters.has(fingerprint)) limiters.set(fingerprint, new RollingRateLimiter());
  return limiters.get(fingerprint)!;
};

export class TmsError extends Error {
  constructor(message: string, readonly status?: number, readonly body?: unknown) { super(message); }
}

export class TmsClient {
  private readonly limiter: RollingRateLimiter;

  constructor(private readonly baseUrl: string, private readonly apiKey: string, private readonly reserve?: Reserve) {
    this.limiter = limiterFor(apiKey);
  }

  private async request<T>(path: string, init: RequestInit = {}, attempts = 5): Promise<T> {
    const feed = path.startsWith("/v1/ndr?status=");
    const tenant = createHash("sha256").update(this.apiKey).digest("hex");
    let lastError: unknown;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        const response = await this.limiter.schedule(() => fetch(`${this.baseUrl}${path}`, {
          ...init,
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.apiKey}`,
            ...init.headers,
          },
          signal: AbortSignal.timeout(12_000),
        }), feed, this.reserve ? () => this.reserve!(tenant, feed ? 24 : 30) : undefined);
        const raw = await response.text();
        let body: unknown = undefined;
        try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
        if (response.ok) {
          if (typeof body === "string" || body === undefined) throw new TmsError("Invalid TMS response", 502);
          return body as T;
        }
        const error = new TmsError(`TMS request failed with ${response.status}`, response.status, body);
        if (!RETRYABLE.has(response.status) || attempt === attempts - 1) throw error;
        const header = response.headers.get("retry-after") ?? "0";
        const retryAfter = Number.isFinite(Number(header)) ? Number(header) * 1000 : Date.parse(header) - Date.now();
        await this.backoff(attempt, retryAfter);
      } catch (error) {
        lastError = error;
        if (error instanceof TmsError && !RETRYABLE.has(error.status ?? 0)) throw error;
        if (attempt === attempts - 1) throw error;
        await this.backoff(attempt);
      }
    }
    throw lastError;
  }

  private async backoff(attempt: number, serverDelay = 0) {
    const exponential = Math.min(5_000, 250 * 2 ** attempt);
    const jitter = Math.floor(Math.random() * 150);
    await new Promise((resolve) => setTimeout(resolve, Math.max(serverDelay || 0, exponential + jitter)));
  }

  async getNdr(awb: string): Promise<NdrEvent> {
    const data = await this.request<unknown>(`/v1/ndr?awb=${encodeURIComponent(awb)}&per_page=1&page=1`);
    const rows = extractRows(data);
    const ndr = rows[0] as NdrEvent | undefined;
    if (!ndr || ndr.awb !== awb) throw new TmsError(`No NDR found for AWB ${awb}`, 404);
    return ndr;
  }

  async listNdrs(status: "open" | "closed" = "open"): Promise<NdrEvent[]> {
    const all: NdrEvent[] = [];
    let page: number | null = 1;
    while (page != null) {
      const data: Record<string, unknown> = await this.request<Record<string, unknown>>(`/v1/ndr?status=${status}&page=${page}&per_page=50`);
      const rows = extractRows(data) as NdrEvent[];
      if (!rows.length && data.total !== 0) throw new TmsError("Incomplete feed", 502);
      all.push(...rows);
      const next: unknown = data.next_page ?? (data as { pagination?: { next_page?: unknown } }).pagination?.next_page;
      if (typeof next === "number" && next <= page) throw new TmsError("Invalid pagination", 502);
      page = typeof next === "number" ? next : null;
    }
    return [...new Map(all.map(row => [row.awb, row])).values()];
  }

  getShipment(awb: string): Promise<Record<string, unknown>> {
    return this.request(`/v1/shipments/${encodeURIComponent(awb)}`);
  }

  checkPincode(pincode: string): Promise<Record<string, unknown>> {
    return this.request(`/v1/pincodes/${encodeURIComponent(pincode)}`);
  }

  async write(
    awb: string,
    action: "reattempt" | "address" | "payment-mode" | "rto" | "opt-out",
    body: Record<string, unknown>,
    idempotencyKey: string,
  ): Promise<{ result: unknown; reconciled: boolean }> {
    try {
      const result = await this.request(`/v1/shipments/${encodeURIComponent(awb)}/${action}`, {
        method: "POST",
        headers: { "idempotency-key": idempotencyKey },
        body: JSON.stringify(body),
      });
      return { result, reconciled: false };
    } catch (error) {
      if (error instanceof TmsError && !RETRYABLE.has(error.status ?? 0)) throw error;
      // A write can succeed while its response is lost. Read the shipment before
      // deciding it failed; retrying uses the same key and is safe server-side.
      try {
        const shipment = await this.getShipment(awb);
        if (this.matchesWrite(shipment, action, body)) {
          safeLog("warn", "Recovered a successful TMS write after response loss", { awb, action });
          return { result: shipment, reconciled: true };
        }
      } catch (readError) {
        safeLog("warn", "TMS write reconciliation read failed", { awb, action, readError: String(readError) });
      }
      throw error;
    }
  }

  matchesWrite(shipment: Record<string, unknown>, action: string, body: Record<string, unknown>) {
    if (action === "payment-mode") return /^PREPAID(_PENDING)?$/i.test(String(shipment.payment_mode));
    if (action === "opt-out") return shipment.opted_out === true;
    if (action === "rto") return ["RTO", "RTO_CONFIRMED", "RETURNING"].includes(String(shipment.status).toUpperCase());
    if (action === "address") {
      const address = shipment.address as Record<string, unknown> | undefined;
      return !!address && ["line1", "landmark", "city", "pincode"].every(field => address[field] === body[field]);
    }
    if (action === "reattempt") {
      const next = shipment.next_attempt as Record<string, unknown> | undefined;
      return next?.date === body.date && next?.slot === body.slot;
    }
    return false;
  }
}

function extractRows(data: unknown): unknown[] {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== "object") return [];
  const object = data as Record<string, unknown>;
  for (const key of ["items", "ndrs", "results", "data"]) {
    if (Array.isArray(object[key])) return object[key] as unknown[];
  }
  if ("awb" in object) return [object];
  return [];
}
