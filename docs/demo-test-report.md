# Relay · Test results and final demo handoff

**27 December 2026 · Dellivery NDR rescue pilot**

**Decision.** The local sandbox demo is ready to rehearse. Hold public deployment until the hosted desk requires authentication, the conversation store survives a restart and a fresh booking passes the checks below. The local build listens on loopback and uses a single process.

## 1. Results against the test goals

I reran the build, automated suite and both evaluators for this report. The live evidence comes from the earlier sandbox run. Each row measures a different part of the system.

| Goal | Result | How Relay achieved it and how it was checked |
|---|---|---|
| Build and automated checks | **74/74 passed** across six test files | TypeScript checked the API and frontend. Vite built the desk and chat. Tests exercised the engine, TMS client, privacy, HTTP routes and simulated browser interactions. |
| Understand the supplied examples | **300/300 first-turn matches** | Local rules identify the intent and extract the slot or address fields. The evaluator checks the first turn, including empty conversations. It skips the requested day offset and later turns. |
| Resolve multi-turn edge cases | **7/17 → 17/17** | Replayed the same cases against a simulated TMS. The engine now collects details across turns, asks again when a slot changes, recognizes standalone Hindi and Tamil confirmations, and handles STOP during takeover. |
| Test additional wording | **20/20 expected write types or zero writes** | New developer-authored phrases exercised negation, alternative wording and safety cases. The test checked for premature writes before confirmation, with opt-out as the immediate exception. |
| Verify live outcomes | **7/7 sandbox flows passed** | Fresh shipments covered the four outcome types and bookings in English, Hinglish, Hindi and Tamil. The checker compared the shipment timeline before and after confirmation with the desk record. |
| Import the feed and protect bookings | **2,003 unique open rows in 121 seconds**. One booking from two simultaneous confirmations. | The client reads 50 rows per page. Feed traffic pauses at 24 requests in a rolling minute, leaving capacity within the 30-request limit for interactive work. The booking was tested during the full import. |
| Survive lost responses and restarts | **Passed in controlled tests** | Relay saves confirmed intent before writing, serializes replies per conversation and reuses an idempotency key derived from the NDR and action. It reads the shipment to reconcile uncertain writes. Tests simulated a lost response, a restart after commit and an unresolved write requiring ops review. |
| Give ops control | **Passed in API and simulated browser tests** | Takeover clears pending proposals and pauses automated replies. A human response appears in chat and the timeline. Tests checked search, filters, failed sends, double clicks and read-only samples. Chrome showed the saved desk, timeline and customer chat. |
| Limit customer harm | **Passed for tested cases** | The agent processes text locally. The API rejects malformed bodies, and the desk renders customer text as plain text. A single reminder leads to handoff. STOP prevents later messages. Refund and discount requests receive delivery alternatives. |

The [release checklist](release-check.md) maps results to the original case IDs and lists every sandbox AWB. The [test suite](../tests/) and [multi-turn replay](../scripts/replay-cases.ts) show the assertions. The supplied conversations informed the rules, so an independent holdout is still needed.

## 2. What changed after the first run

| Customer sequence | Earlier behavior | Current expected behavior |
|---|---|---|
| “Tomorrow morning” → “Yes, but make it evening” | Booked morning | Propose evening and wait. Zero writes until a fresh confirmation. |
| “I do not want to cancel, please deliver tomorrow morning” | Requested a return | Propose morning. A clear confirmation schedules the reattempt. |
| “कल सुबह” → “हाँ” or “நாளை மாலை” → “ஆம்” | Remained waiting | Accept the standalone confirmation and write once. |
| “STOP!” or STOP during human takeover | Missed the opt-out | Record opt-out, suppress further messages and block human replies. |
| “Flat 12, Hill Road, near City Library, pin 110016” | Missed the landmark | Extract the landmark, check serviceability and ask for confirmation. |
| Confirm a booking, then ask for another slot | Sent a second booking request | Keep the resolved case closed to further automated bookings. |

## 3. Repeat the checks locally

Use Node.js 24 in the project directory. On a fresh checkout, run `npm ci` and copy `.env.example` to `.env` if it does not already exist. For the local demo, enable `EVAL_HOOKS_ENABLED=true`. Keep the sandbox key in the environment or the ignored local secrets file.

```powershell
npm run build
npm test
npm run eval
node --import tsx scripts/replay-cases.ts
```

Expect a successful build, 74 passing tests, 300 samples with an empty misses list, and 17/17 replays. Inspect the evaluator output even when the command exits successfully. It prints the score without enforcing a threshold.

### Add a blind conversation test

Ask someone unfamiliar with the parser to write natural customer turns and agree on the expected action before running them. Use synthetic details. Save one JSON object per line in `my-cases.jsonl`. For example, this case tests whether a customer can change their mind about prepaid.

```json
{"conversation_id":"MY01","reason_code":"COD_NOT_READY","language":"en","city":"Delhi","customer_turns":["Can I pay online?","STOP","Yes"],"expect":{"status":"opted_out","writes":[{"action":"opt-out"}],"replyCounts":[1,1,0]}}
```

```powershell
node --import tsx scripts/replay-cases.ts my-cases.jsonl
```

For a booking, first end the case at the proposal and expect `writes: []`. Then add confirmation and expect a single `reattempt` with the exact date and slot. Use a fresh case for each variation. Record the expected and actual payload, reply, timeline and India date. A wrong write blocks the demo even if the aggregate score is high.

### Repeat the live sandbox run

These commands create fresh sandbox shipments and perform confirmed writes. They use a temporary desk, so the resulting conversations appear in the checker output. Run them separately to avoid competing for the same tenant's rate limit. The checker reads the process environment and local secrets file directly. A key stored only in `.env` needs to be available in the process environment for this script.

```powershell
node --import tsx scripts/check-pilot.ts
node --import tsx scripts/check-pilot.ts sync
```

The first run checks seven outcomes. The second checks a single booking with duplicate confirmations during a full sync. The number of open shipments changes as test cases are created and closed.

## 4. Final demo rehearsal

Start the built app with `npm start` and open the [local desk](http://127.0.0.1:8787). If the previous local runtime is available, search **DLV7DC1100000** for the saved Wakefit example. Its timeline and sandbox shipment show **28 December 2026, morning**. Use a fresh sandbox AWB for the interactive portion. The [video guide](project-overview-video.md) includes the setup commands.

1. Open the new shipment in the desk and select **Customer chat**. Keep the desk and chat visible in separate windows. Hide the chat URL, credentials and personal details in the recording.
2. Send “Please deliver tomorrow morning.” Check the proposed date in India time. If tomorrow is Sunday, check the alternative date. The shipment must still have its original timeline.
3. Send “Yes, but make it evening.” Confirm that the proposed slot changes and the TMS still has zero new bookings.
4. Send “Yes, confirm.” Compare the final reply, the desk's **TMS updated** entry and the shipment's `next_attempt`. Count exactly one `REATTEMPT_SCHEDULED` event.
5. Restart the server and reopen the AWB. Verify that the conversation and timeline persist. Use a separate fresh shipment for takeover and STOP.

For a read-only check from PowerShell, set `$awb` to the fresh sandbox AWB. This command reads the local tenant key without printing it and returns only the booking evidence.

```powershell
$key = (Get-Content data/runtime-secrets.json -Raw | ConvertFrom-Json).tmsApiKey
$shipment = Invoke-RestMethod -Uri "https://d2fx6o52qv8n2b.cloudfront.net/v1/shipments/$awb" -Headers @{Authorization="Bearer $key"}
$shipment.next_attempt
@($shipment.timeline | Where-Object event -eq 'REATTEMPT_SCHEDULED').Count
```

## 5. Deployment checks

| Gate | What to verify before sharing the demo |
|---|---|
| Public repository | Create the public repo after brief unlock. Inspect staged files and history for keys, runtime data, raw customer records and the pilot archive. The current folder has no Git history. |
| Hosted runtime | The local entry point binds to `127.0.0.1`. For a Vercel demo, provide a reachable API and persistent storage. The current file store, process timers, in-memory key vault and rate limiter assume one long-running instance. Verify restart recovery and the live desk connection on the actual host. |
| Access | Require `OPS_TOKEN` over HTTPS and check that anonymous requests to `/api/ops/overview` receive 401. Keep customer links private. Enable `EVAL_HOOKS_ENABLED=true` on the evaluator deployment as required. Test the exact two POST contracts against that URL. |
| Browser | Check the browser console, live drawer refresh, repeated sync clicks, offline sync, a 2,000-character mixed-script message, keyboard navigation and the specified desktop sizes at 125% zoom. |
| Polling | Enable `AUTO_SYNC_TMS` and `AUTO_START_NDR` for a controlled run. Create a fresh NDR and check that a chat opens after polling. The operator currently shares the link. Measure actual outreach separately. |
| Final evidence | Compare a stable feed total with imported rows. Time a resolution with a stopwatch. Repeat the fresh booking from the hosted URL and check the TMS independently. |

## 6. Business outcomes to measure during the pilot

The seven sandbox flows produced **7 contacted, 7 resolved and 6 rescued**. The desk counts a confirmed reattempt, address correction or prepaid request as a rescue. A return counts as resolved. The displayed rescue rate was **6 ÷ 7 = 85.7%**. At the assumed ₹0.12 per contact, the displayed cost was **₹0.12 × 7 ÷ 6 = ₹0.14**. A prepaid request leaves payment pending.

| Pilot goal | Measurement |
|---|---|
| Reduce RTO from 31% to below 24% in four weeks | Compare returns divided by NDR cases for the pilot and a similar group using the existing process. |
| Reattempt success above 70% | Join confirmed reattempts to subsequent delivery events and count delivered parcels. |
| Median resolution below two hours | Measure failed attempt to confirmed resolution. The desk currently measures conversation start to resolution. |
| Contact within 30 minutes | Record actual first outreach time and customer response separately from chat creation. |
| Zero wrong bookings | Audit the final customer confirmation against the date, slot and number of active bookings. |
| Cost per rescue at or below ₹10 | Divide actual channel, compute and operator costs by rescued shipments. |

These targets require real outreach, delivery and cost records. The sandbox establishes that the requested changes reached the transport system.
