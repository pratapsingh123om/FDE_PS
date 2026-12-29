# Architecture and reliability notes

## Flow

```text
TMS webhook ─┐
             ├─> ingestion / polling ─> conversation engine ─> web chat / eval API
TMS poller ──┘             │                    │
                           │                    ├─> confirmation gate
                           │                    └─> reminder / human handoff
                           │
                           └─> TMS write-back ─> shipment timeline ─> ops console (SSE)
```

The TMS poller is authoritative because the kickoff notes say webhooks can drop events. The local app seeds the desk from the supplied fixture and can sync all sandbox pages. With automatic initiation enabled it opens a web chat for recent NDRs. The operator distributes the private link.

## Lost-response-safe writes

For each confirmed outcome Relay hashes the NDR ID, action and payload. It saves the confirmed intent before sending it. A restart checks the shipment and resumes the operation with the same key. Every retry carries the same `Idempotency-Key`. If all write attempts end without a usable response, Relay reads the shipment and compares the expected state. A matching state is recorded as a reconciled success. A mismatch becomes a visible human handoff.

The 30 RPM limiter is shared by API key inside the process and uses a rolling 60-second window. The client follows `next_page` until null, retries transient network/408/425/429/5xx failures with exponential backoff and jitter, honors `Retry-After`, and times out individual requests.

## Conversation safety

The engine detects script/language each turn, starts from the NDR reason, collects only a valid action payload, and requires a yes/no confirmation. Invalid five-digit pincodes never reach TMS. Valid pincodes must pass the serviceability endpoint. STOP is applied immediately and later turns return no messages. Abuse closes politely without a write. Discount/refund requests receive a policy-safe alternative.

Hybrid mode can consult an OpenRouter intent classifier when a turn has no deterministic action, pending confirmation or draft. The server maps fully recognized utterances to ordered, allowlisted semantic labels. Only those labels enter the request. Model output is validated against an intent enum. Confirmations, payment links, addresses and TMS credentials are handled locally. The logger redacts phone/address/API-key fields and masks phone numbers, pincodes and email in free text.

## Local-to-production path

The pilot persists atomically to `data/runtime.json`; secrets are separate and gitignored. Production should use Postgres for conversations/timelines, Redis or a durable queue for reminders and distributed rate limiting, a managed secret vault, authenticated roles, WhatsApp template approval, webhook signatures, encrypted backups, data retention/deletion jobs, and tracing keyed by non-PII IDs.
