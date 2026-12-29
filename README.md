# Relay — Dellivery NDR rescue

Relay is a local-first pilot that contacts customers after failed COD deliveries, resolves the issue in English, Hindi, Hinglish, or Tamil, writes the confirmed outcome to the Dellivery TMS, and gives the NDR desk a live takeover console.

Relay runs with a deterministic conversation engine by default. Its optional OpenRouter assistant interprets eligible replies that the rules cannot resolve. The workflow owns confirmations, serviceability checks and idempotent TMS writes.

## What is included

- Exact automated-test hooks at `POST /api/eval/conversations` and `POST /api/eval/conversations/:id/messages` (controlled by `EVAL_HOOKS_ENABLED`).
- A TMS client with rolling 30 RPM control, exponential backoff and jitter, `Retry-After`, full pagination, stable idempotency keys, and read-after-failure reconciliation.
- Failure-specific conversations for unreachable, bad address, future delivery, refusal/not ordered, and COD not ready.
- Hindi, Hinglish, Tamil, and English responses; pincode format and live serviceability checks.
- One reminder, then ops handoff. STOP writes an opt-out and suppresses every later automated reply.
- Full per-shipment event timeline and live ops console with filters, metrics, chat history, human takeover, and human replies.
- PII-safe structured logs; discount/refund promises are blocked.
- A 300-conversation evaluation harness and configurable brand policies.

## Run locally

Use Node.js 24 and npm.

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

### Enable AI assistance

Set `AGENT_MODE=hybrid`, `OPENROUTER_API_KEY` in your private `.env`, then restart the API. The server uses only `openrouter/free` with zero input and output price limits. The same two settings work on Vercel after a redeploy. Check the effective `agentMode` at `/api/health`.

In the anonymous demo, open DEMO-1001 and send “Could I settle by card instead?” The timeline records the model decision as **AI intent check**. Confirm the proposal to simulate a prepaid update. You can also try the same phrase in a fresh sandbox customer chat or evaluation conversation in hybrid mode.

The public demo uses the server's `OPENROUTER_API_KEY` independently of `AGENT_MODE`. Set `DEMO_AI_ENABLED=false` to disable it. The browser sends only approved concept labels to `POST /api/demo/intent`. The endpoint returns an intent and limits the entire demo to 20 calls per minute and 50 per rolling day. Hosted instances share these limits through PostgreSQL. The demo retains its own simulated shipments and conversation history in memory.

The server sends a sequence of approved delivery concepts. Unrecognised vocabulary, names outside the vocabulary, numbers, addresses and email syntax keep the turn local. The adapter never includes conversation history or shipment fields. It allows up to three provider calls per conversation, with a ten-second deadline per call. Provider failures fall back to the usual clarification. The existing cost-per-rescue estimate includes reported token usage when you set model-specific INR rates in the environment.

Open [http://localhost:5173](http://localhost:5173). On first boot, `AUTO_CREATE_SANDBOX=true` provisions a TMS sandbox tenant and stores its key in the ignored `data/runtime-secrets.json`. Use **Sync TMS** to import the open feed. Allow about two minutes for 2,000 shipments. Open a sandbox shipment, start the conversation and select **Customer chat**. Treat the link as private. Sample rows are read-only.

Set `AUTO_SYNC_TMS=true` and `AUTO_START_NDR=true` to open web chats for NDRs from the last 30 minutes. The local operator shares the link. Set `OPS_TOKEN` to require HTTP Basic authentication with username `ops` and the configured token as password. Use a single server process with persistent storage.

For a production-style local build:

```powershell
npm run build
npm start
```

The built app serves the [overview](http://127.0.0.1:8787), [public demo](http://127.0.0.1:8787/demo) and [sandbox ops desk](http://127.0.0.1:8787/ops). The demo uses fictional shipments and runs the conversation engine in the browser. Its changes reset on reload.

## Verify

The starter replay and unit tests run from a clean checkout. For the 300-case evaluator, extract `sample_conversations.jsonl` from the Dellivery pilot pack into the project root. The optional `ndr_events.jsonl` supplies read-only sample rows. Both files stay local.

```powershell
npm test
npm run eval
npm run smoke:tms
npm run smoke:flow -- <AWB>
```

See the [release checklist](docs/release-check.md) for the latest evidence. Run `node --import tsx scripts/replay-cases.ts` for the 17 multi-turn checks. The first-turn evaluator checks intent and selected fields. To create fresh sandbox shipments and verify the live write-backs, run `node --import tsx scripts/check-pilot.ts`.

## Evaluation hooks

Start a conversation:

```http
POST /api/eval/conversations
Content-Type: application/json

{"awb":"DLV...","tms_api_key":"..."}
```

Response:

```json
{"conversation_id":"...","messages":[{"text":"..."}]}
```

Deliver a customer turn (the response waits for any required TMS action):

```http
POST /api/eval/conversations/{id}/messages
Content-Type: application/json

{"text":"kal subah aa jao"}
```

Set `EVAL_HOOKS_ENABLED=false` outside evaluation. Local JSON mode keeps evaluation keys in memory. PostgreSQL mode encrypts them with `RELAY_SECRET` so later invocations can continue a conversation.

## Key product choices

- A bounded state machine is safer than free-form generation for operational mutations. It still performs multilingual intent/entity extraction, but only allowed actions can reach the TMS.
- Every mutating outcome requires explicit confirmation. STOP is the sole immediate safety mutation.
- Local JSON persistence makes the pilot easy to run. A production rollout should replace it with Postgres, use Redis for the distributed rate limiter/reminder queue, encrypt secrets in a managed vault, and send the channel messages through WhatsApp/Twilio.

See [discovery](docs/discovery.md), [architecture](docs/architecture.md), the [operator runbook](docs/runbook.md) and the [demo test report](docs/demo-test-report.md).

## Hosting the demo

Import the repository with the Vite preset and connect a PostgreSQL database. The [Vercel setup guide](docs/vercel.md) covers the required secrets, automatic table creation, test hooks, and hosted checks. The local `npm start` path still supports the JSON store.
