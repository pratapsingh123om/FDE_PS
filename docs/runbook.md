# Operator and walkthrough runbook

## Operator behavior

- Work the orange **Handoff** queue first. Open a shipment to see the customer chat and immutable event sequence.
- Use **Take over** before typing. Automation stops immediately; releasing takeover resumes it only when the shipment is still open.
- A green outcome means the TMS accepted the write or the state was positively reconciled after a lost response. A write-failed handoff means no outcome was promised.
- Never offer a refund, discount, or unofficial payment link. STOP is not reversible from this console.

## Explaining a wrong reschedule to the ops head

“The customer asked for one slot, but our system recorded another. I would first take over so no further automation runs, inspect the chat and TMS timeline, and determine whether extraction, confirmation, or TMS state caused the mismatch. I would not silently overwrite it: I would call out the courier-impact risk, correct it once with a new idempotent operation after customer/ops confirmation, and verify the shipment read-back. Then I would tag the failure mode, find similarly parsed conversations, and temporarily route that phrase or language to human review until the rule and regression test are in place. The week-one metric is wrong-slot rate, not just resolution rate.”

## Scoping trade-offs

The five-day build prioritizes reliable text outcomes over voice and open-ended generation. Polling remains mandatory despite webhook support. A bounded multilingual engine covers the supplied action space while keeping PII out of model providers and making every mutation testable. Local JSON persistence and an in-process limiter are acceptable for one local pilot instance; distributed infrastructure, full RBAC, and a real WhatsApp provider are production hardening work.

## Week-one rollout measures

Start with a small brand/city cohort and a holdout. Review daily: contact-within-30-minutes, response and resolution by language/reason, re-attempt success, final RTO versus holdout, incorrect/reopened outcomes, pincode rejection, opt-out/complaint rates, takeover rate, TMS 5xx/429/reconciliation counts, median and p90 resolution time, and ₹ cost per rescue. Manually audit all RTO/opt-out cases and a stratified sample of rescued cases. Expand only if customer-harm guardrails and write accuracy hold, even if top-line rescue looks good.
