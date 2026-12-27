# Relay pre-deployment check · 27 December 2026

**Local sandbox demo ready. Public pilot on hold.** The customer web chat, desk, TMS write-backs and regression suite work locally. The rollout still needs private link delivery, production access controls, durable shared storage and the remaining checks below.

## Evidence

| Check | Result | Evidence |
|---|---|---|
| SM-01, SM-02 | PASS | Local server, browser desk, TypeScript build and 74 automated tests. |
| SM-03, SY-05 | PASS | Full sandbox sync returned 2,003 unique open rows in 121 seconds. Two simultaneous confirmations on DLVSD0DE4634 during sync produced one booking. |
| SM-04, SM-05, UI-08 | PASS | The shipment timeline stayed unchanged before confirmation. The desk and TMS agreed on date, slot and one booking after confirmation. The historical Wakefit shipment DLV7DC1100000 also matched 28 December 2026, morning. |
| SM-06, OP-04, RL-04 | PASS in controlled tests | Reopened the saved desk after restart. Tested interrupted writes and takeover restoration with a temporary store and simulated TMS. |
| CV-01, CV-05, CV-08, CV-09, LG-01–04 | PASS in sandbox | Seven fresh shipments listed below. |
| CV-02–04, CV-06–07, CV-10–14, LG-05, RG-01–07 | PASS in local tests | Fixed calendar, scripted turns and simulated TMS. Covered correction, negation, opt-out, missing fields, unsupported pin, refusals and split turns. |
| RL-01–07, SY-02–04, SY-07–08 | PASS in controlled tests | Same-key retry, uncertain response, stale shipment, concurrent confirmation, 20 parallel conversations, rate limiting, rejected writes, failed feed and unauthorized requests. |
| OP-01–06 | PASS in controlled tests | Takeover, human reply, confirmation suppression, persisted handover, single reminder and cancellation after reply. |
| EV-01 | PASS | 300/300 first-turn intent and selected field checks. The original evaluator checks slot but skips the requested date offset. |
| EV-02 | PASS | 17/17 multi-turn cases using the engine and a simulated TMS. Original baseline was 7/17. |
| EV-03, EV-04 | PASS for tested cases | 20 additional phrases matched expected write types or zero writes. The tests checked the absence of premature writes, with immediate opt-out as the safety exception. These are developer-authored cases. |
| MT-01–05 | PASS for observed metrics | Seven contacted, seven resolved, six rescued. 6 ÷ 7 = 85.7%. ₹0.12 × 7 ÷ 6 = ₹0.14. A return counts as resolved. The desk showed zero cost before any rescue in the initial demo. |
| UI-02–07, UI-10, UI-12–14, UI-18 | PASS in DOM tests | Search, combined filters, separate drawers, plain-text rendering, failed send with draft preserved, double-click protection and read-only samples. UI-12 covers a simulated send failure. |
| SE-01, SE-03, SE-05–06 | PASS for checked paths | Checked HTTP response bodies, application logs and API errors. Customer text is processed locally. The tested TMS calls go to the sandbox. |

## Sandbox read-backs

| Shipment | Outcome |
|---|---|
| DLVS06304038 | English reattempt, 28 December morning |
| DLVSBFC9854D | Address updated, including landmark, city and pincode |
| DLVS44969562 | Prepaid pending, one payment link event |
| DLVS7C50716B | Return confirmed |
| DLVS30E96090 | Hindi reattempt, 28 December morning |
| DLVSB40172EF | Tamil reattempt, 28 December morning |
| DLVSC60BDE99 | Hinglish reattempt, 28 December morning |

## Remaining checks

- **Pending · SY-01** — The live full sync counted unique rows. A separate comparison with the sandbox's total across a stable snapshot is still needed.

- **BLOCKED · SE-02** — This folder has no Git history. The ignore file covers runtime data, keys and the raw pilot archive. Check the actual staged files and repository history before publishing.
- **Pending · SE-04** — The server binds to 127.0.0.1. A second-device reachability test remains open. The ops token is optional locally. Require authentication on the deployment.
- **Pending · UI-01, UI-09, UI-11, UI-12, UI-15–17** — The desktop desk, timeline and customer chat rendered in Chrome. Still verify the browser console, live drawer refresh, repeated sync clicks, offline sync, long mixed-script input, specified viewport sizes and keyboard-only navigation.
- **Pending · SY-06, MT-06** — Exercise a real polling interval and compare the displayed duration with a stopwatch. Automatic initiation is opt-in. The desk measures conversation start to resolution. The pilot metric starts at the failed attempt.
- **Pending · independent evaluation** — Run a blind holdout with new customer wording. The 20 extra cases are authored here and the 300 examples informed the parser. Neither score estimates production accuracy.

## Pilot goals

Track the pilot and a comparable group using the same time window. Measure returns divided by NDRs, delivered reattempts divided by confirmed reattempts, and median time from failure to resolution. The four-week targets are RTO below 24% from 31%, reattempt success above 70% and median resolution under two hours. Track outreach within 30 minutes, wrong bookings and actual channel, compute and operator costs per rescue against ₹10. The sandbox supplies booking evidence. Delivery and customer response data will come from the pilot.

## Reproduce

```powershell
npm run build
npm test
npm run eval
node --import tsx scripts/replay-cases.ts
```

The [sandbox checker](../scripts/check-pilot.ts) creates fresh shipments and performs confirmed writes. Run it with `node --import tsx scripts/check-pilot.ts` or append `sync` to test one booking during a full feed import. It uses a temporary desk. The [video guide](project-overview-video.md) shows how to open the customer view on the running desk.
