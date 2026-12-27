# Discovery note — NDR rescue pilot

## Users and current workflow

The primary user is Dellivery's 40-person NDR desk in Gurugram. They work from a spreadsheet, call customers manually, interpret replies, and update the TMS. They reach only about 35% of customers, often after the courier has already moved the shipment toward return. The ops lead needs queue visibility, exception handling, and defensible metrics. Couriers are downstream users: they need exactly one correct next action in their run. Brand operations and finance care about RTO reduction, customer promises, and cost per rescue. Customers need a short, trustworthy interaction in their language.

The operational flow should be: poll the paginated NDR feed (webhooks are an accelerator, not the source of truth), contact within 30 minutes, understand the reason, collect only the required correction, confirm it, write once to TMS, and expose the complete timeline. No reply gets one reminder and then human review. A refusal, persistent “not ordered,” abuse, or STOP should end without persuasion.

## Pilot goals and measures

The four-week business outcome is to reduce pilot-brand RTO from 31% to below 24%, hold re-attempt success above 70%, and keep median resolution below two hours. The leading indicators are:

- contact initiated within 30 minutes; contact and response rates by language, brand, reason, and attempt number;
- resolution rate and rescue mix (re-attempt, address correction, prepaid), plus time from NDR to confirmation;
- scheduled re-attempt success, RTO rate, false-rescue/reopened rate, and address rejection rate;
- opt-out, abuse-close, human-takeover, and TMS write/reconciliation rates;
- channel + compute cost per contacted and rescued shipment, with a working ceiling of ₹10 per rescue.

Metrics need a stable denominator. “Rescued” means a confirmed re-attempt/address/prepaid outcome written to the TMS, not merely a customer reply. Final success is joined back from the delivery event after the next attempt.

## Five-day scope

In scope: polling all TMS pages; webhook-ready ingestion; the five supplied NDR reasons; English, Hindi, Hinglish, and Tamil chat; new slot, complete address with live pincode serviceability, prepaid switch, RTO, and opt-out; explicit confirmation; one reminder; idempotent write-back; per-shipment audit timeline; an operator queue, filters, metrics, conversation view, and takeover; brand policy configuration; and an offline eval harness.

The local pilot uses a WhatsApp-style web chat with a private link and an evaluation API. Operators share the link. The bounded multilingual decision engine handles customer text locally to keep PII out of third-party AI logs.

Out of scope for five days: refunds, discounts, order cancellation outside the TMS RTO action, payment collection or self-made payment links, changing items/price, courier routing, autonomous responses after takeover, inbound voice, CRM replacement, and production-scale identity/role management. Outbound voice is a later fallback experiment after consent, quiet-hours, and call-script review.

## Risks and controls

The highest operational risk is a duplicate or ambiguous write. Relay uses a deterministic idempotency key per NDR and outcome, retries with the same key, then reads the shipment after a lost response before declaring failure. The TMS's 30 RPM limit is enforced across callers, 429 honors `Retry-After`, 5xx uses bounded exponential backoff, and polling remains the reconciliation source.

PII leakage is controlled by not using a third-party model, masking phone/pincode/email/address fields in structured logs, and keeping evaluation keys in memory. Production should add encryption at rest, retention limits, RBAC, and audit export. Customer harm is controlled by confirmation before write, a hard block on refund/discount promises, immediate STOP opt-out, one reminder only, and a polite no-write close for abuse.

Other risks are language misclassification, incorrect entity extraction, unserviceable pincodes, stale NDRs, and agents over-trusting “resolved.” Controls are script detection plus turn-level adaptation, field completeness checks, TMS pincode verification, fresh shipment reads, visible handoff states, and week-one sampling of every automation outcome category.
