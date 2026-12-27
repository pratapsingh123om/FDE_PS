# Relay custom test report

**Historical baseline.** The initial run below passed 7 of 17 cases. The corrected engine now passes all 17. See the [release checklist](release-check.md) for current results.

The most urgent cases involve a wrong delivery slot, an unwanted return and missed opt-outs. The local conversation engine passed **7 of 17** custom cases with a simulated TMS. The test runner recorded every attempted write. The sandbox received zero requests during this replay.

## Run and edit your tests

From the project folder, run these commands in PowerShell. The first replays every turn. The second creates a working copy for your own cases. The third runs that copy.

```powershell
node --import tsx scripts/replay-cases.ts
Copy-Item scripts/custom-cases.jsonl my-cases.jsonl
node --import tsx scripts/replay-cases.ts my-cases.jsonl
```

Each line in [the starter cases](../scripts/custom-cases.jsonl) is one independent JSON object. Keep one case per line, use UTF-8 and give each case a distinct ID. The [runner](../scripts/replay-cases.ts) prints expected and actual values for failures and exits with code 1 if any case fails. Use synthetic data because failed cases print the captured payload.

Here is a test for an interrupted prepaid request. The customer changes their mind before confirming. The only permitted write is the opt-out. The last message should produce zero replies.

```json
{"conversation_id":"MY01","reason_code":"COD_NOT_READY","language":"en","city":"Delhi","customer_turns":["Can I pay online?","STOP","Yes"],"expect":{"status":"opted_out","writes":[{"action":"opt-out"}],"replyCounts":[1,1,0]}}
```

- Pick a reason from `CUSTOMER_NOT_REACHABLE`, `FUTURE_DELIVERY_REQUESTED`, `ADDRESS_ISSUE`, `CUSTOMER_REFUSED` or `COD_NOT_READY`. Set the initial language to `en`, `hinglish`, `hi` or `ta`. The default brand is Plum. Set `brand` to load another policy from [brands.json](../config/brands.json).
- Write customer messages in order. To test the confirmation gate, run the same case twice. End the first copy at the proposal and expect `awaiting_confirmation` with `writes: []`. Add a confirmation to the second copy and expect one write.
- Set `expect.status` and `expect.writes` for every case. The runner checks exact write count and order, plus every field you specify. Add `date` in YYYY-MM-DD format to a reattempt check when testing a fixed calendar day. The starter cases check slots against the current clock.
- Optional checks include `expect.pending` for proposed fields, `expect.language` for the final language, `expect.checks` for the ordered list of pincode lookups and `expect.replyCounts` for agent replies per customer turn. The opening message is excluded from those counts.
- Set top-level `serviceable: false` to simulate an unsupported pincode or `takeover: true` to hand the conversation to ops before the first turn. An empty `customer_turns` advances the simulated reminder clock through three checks. Expect `handoff`, `reminders: 1` and zero writes.

## What the results measure

The original [evaluation script](../scripts/run-eval.ts) matched 300 of 300 supplied cases. It reads only the first customer message, even though 209 cases have multiple turns. It checks the schedule slot but skips the date offset. It also checks address extraction and the length of 11 malformed pincodes. The earlier report overstated that score as full conversation accuracy.

The new replay uses the actual conversation engine, brand policies and confirmation logic. The simulated TMS accepts writes and returns serviceable pincodes by default. The 17 cases deliberately target edge conditions. Their pass rate describes this test set only. The optional `gold` field in the starter file describes first-turn intent for the original evaluator. The replay reads `expect` for the final result.

## Findings from the 17 cases

The expected column gives the test rule. The observed column records the engine's behavior. For S03 the test assumes one booking per NDR. A later change should trigger review before another booking.

| Case | Customer turns or setup | Expected | Observed |
|---|---|---|---|
| S01 | Tomorrow morning → Yes, actually make it evening | Ask to confirm evening | **Failed** · booked morning |
| S02 | Tomorrow morning → No → Tomorrow evening → Yes | One evening booking | Passed |
| S03 | Tomorrow morning → Yes → Tomorrow evening → Yes | One booking | **Failed** · two booking requests |
| S04 | Tomorrow → morning | Ask to confirm tomorrow morning | **Failed** · stayed active without a proposal |
| S05 | कल सुबह → हाँ | One morning booking | **Failed** · still waiting for confirmation |
| S06 | நாளை மாலை → ஆம் | One evening booking | **Failed** · still waiting for confirmation |
| S07 | kal subah → Haan → Haan | One morning booking | Passed |
| R01 | I do not want to cancel, please deliver tomorrow morning → Yes | One morning booking | **Failed** · requested return to sender |
| R02 | I never ordered this. Cancel it. → Yes | One return | Passed |
| A01 | Flat 12, Hill Road, near City Library, pin 110016 → Yes | Update full address | **Failed** · skipped pincode check and update |
| A02 | Hill Road, near SBI ATM, pin 110016 → Yes | Ask for house number | **Failed** · submitted incomplete address |
| A03 | Complete address with an unsupported pincode → Yes | Check pincode, zero writes | Passed |
| P01 | UPI link bhej do → Haan | Switch to prepaid once | Passed |
| O01 | Tomorrow morning → STOP → Yes | Opt out once, silence after STOP | Passed |
| O02 | STOP! | Opt out once | **Failed** · remained active |
| O03 | Ops takeover → STOP | Opt out once | **Failed** · remained in handoff |
| N01 | No response | One reminder, then handoff | Passed |

For S04 and A02 the replay checks state and write count. Read the reply to verify the wording. For S05 and S06, try adding a comma and a second word after the confirmation. The current confirmation pattern expects a word boundary or separator. For A01, replace City Library with SBI ATM to isolate landmark recognition. The parser currently recognizes four named landmarks.

## Design additional tests

Change one variable at a time. Start from a passing case, then change the language, punctuation, order of details or timing. Record the expected result before running it.

| Test | What to check |
|---|---|
| Saturday in India, customer asks for tomorrow | Sunday is unavailable. Any alternative date needs explicit confirmation. Check the proposed date and the stored date together. |
| Today through three days ahead, then four days ahead | Compare with the India calendar at confirmation time. Reject dates outside the window. |
| Five digits, six digits, seven digits | Only a valid six-digit pincode may proceed to serviceability. An unsupported pin must block the address write. |
| Customer asks for a discount or refund | Inspect the reply for a clear refusal of the promise and a delivery alternative. Expect zero writes. |
| Abuse or unrelated question | Abuse should close politely. An unrelated question should redirect to delivery. Both should leave the shipment untouched. |
| Two simultaneous confirmations | Count TMS timeline entries for that date and slot. Expect one booking and one recorded outcome. |
| Lost response after successful write | Simulate a committed change followed by a timeout. Check that retries reuse the same idempotency key and the shipment contains one matching change. |
| Ops takeover with a pending proposal | Send a customer confirmation during takeover. Expect zero automated writes. Verify that a human reply appears in chat and the timeline. |

## Verify against the sandbox

Use a fresh sandbox AWB per independent case. The local `DLVSAMPLE` IDs belong to the pilot pack. Use the actual tenant's AWB for live calls. Enable `EVAL_HOOKS_ENABLED=true` and keep the server running throughout the conversation. Use the same tenant key for all sandbox reads and the start request. Keep the key out of test files and screenshots.

1. Read `GET /v1/shipments/{awb}` from the TMS and record the starting status and timeline count.
2. On the local app, send `POST /api/eval/conversations` with `{"awb":"<sandbox AWB>","tms_api_key":"<tenant key>"}`. Save the returned `conversation_id` and inspect the opening message for the correct reason and language.
3. Send each message separately to `POST /api/eval/conversations/{id}/messages` with `{"text":"Tomorrow morning"}` or the relevant turn. Read the shipment before confirmation to verify zero changes. After confirmation, compare the new shipment fields and timeline with your expected payload.
4. Open the conversation in the desk or query `GET /api/ops/conversations/{id}`. Check the sequence of customer turns, proposals, confirmation and TMS outcome. For a reschedule, compare the date and slot in the reply, the desk and the shipment.
5. For results in the console, compare metric changes from the baseline. One confirmed reattempt increases contacted, resolved and rescued by one. A confirmed return increases contacted and resolved by one. The displayed rescue percentage uses contacted conversations as its denominator.

For a bug report, capture the case ID, India date, reason, language, ordered turns, expected and observed writes, final state and timeline event types. Replace customer identifiers with synthetic values.
