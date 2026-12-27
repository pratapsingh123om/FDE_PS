# Relay | Dellivery NDR rescue pilot

**Recording guide · 4 minutes · Local demo**

Follow a single Wakefit parcel from a missed delivery to a confirmed second attempt. The strongest visual is the moment you switch from **Conversation** to **Timeline** and show the same date and slot under **TMS updated**.

## Before recording

Open the [local resolution desk](http://127.0.0.1:8787). If the server is stopped, run `npm start` from the project folder. Search for **DLV7DC1100000** and open the resolved Wakefit shipment. It was created during the sandbox smoke test and is saved locally. Keep the full desk visible for your opening shot.

The recorded exchange took place on 27 December 2026. The customer asked for tomorrow morning and confirmed **28 December 2026, morning**. Use the past tense when showing this exchange. The optional live demo below uses a fresh shipment.

Crop or blur customer names, address details and phone numbers. Keep the tenant key and `data/runtime-secrets.json` outside the recording. The desk includes sample rows with `DLVSAMPLE` identifiers. Use a sandbox AWB for any live interaction.

## Narration and screen cues

### 0:00–0:35 · Why a missed delivery matters

**Show** the desk, then zoom in on the failure reason and status columns.

> A customer misses a courier's call. They still want the parcel, but by the time someone calls back, it may already be headed back to the brand.
>
> Dellivery ships for 2,000 brands. About 18 percent of cash-on-delivery orders fail on the first attempt. A 40-person team works through a spreadsheet and reaches about 35 percent of customers. Each return costs the brand ₹150 to ₹200 in freight.
>
> I built Relay to help that team recover a delivery while the customer can still choose what happens next.

### 0:35–1:05 · How a shipment reaches the desk

**Show** the **Sync TMS** button and the reason and language filters. For a cutaway, use this flow as a title card.

```text
Failed delivery → TMS feed → Relay ↔ Customer conversation
                               ↓
                     Confirmed TMS update → Ops timeline
```

> A failed attempt creates a non-delivery report, or NDR, in the transport management system. Relay reads the feed in pages of 50. The sandbox limits each key to 30 requests a minute, so the client queues requests and backs off when the service is busy.
>
> The desk can sync on demand. There's also an optional polling worker because the TMS team told us webhooks sometimes drop events. Once a conversation starts, the failure reason and preferred language determine the opening question.

### 1:05–1:55 · Walk through the customer decision

**Show** the Wakefit conversation. Pause on the customer's first message, the proposed date, the customer's confirmation and the final reply. Then click **Timeline**.

> Here's a Wakefit parcel the courier couldn't deliver because the customer was unreachable. The customer said, “Please deliver tomorrow morning.”
>
> Relay translated that into a specific date and slot. It asked the customer to confirm Monday, 28 December, in the morning. Only after the customer replied “Yes, confirm” did Relay request the second attempt.
>
> The timeline shows both customer replies, the proposal and the TMS update. We also read the shipment back from the sandbox to check the reattempt. The desk now has a record of what the customer agreed to and what the delivery system received.

### 1:55–2:35 · Other delivery problems and safeguards

**Show** the reason filter. Use the four lines below as an optional overlay. The recorded shipment demonstrates the first path.

| Customer situation | Relay's intended next step |
|---|---|
| Unreachable or asks for later delivery | Confirm an eligible date and time slot |
| Wrong address | Collect the house number, landmark and pincode, then check serviceability |
| Cash unavailable | Confirm a switch to prepaid and let the TMS issue the official link |
| Refused or never ordered | Confirm return to sender |

> The agent handles English, Hinglish, Hindi and Tamil. It uses local rules to identify the customer's intent and fill in the details, so customer addresses and phone numbers stay out of third-party AI prompts.
>
> If someone asks for a discount or refund, Relay offers delivery options without making a financial promise. The intended rule for STOP is immediate opt-out. With no reply, the agent sends one reminder and hands the case to ops.

### 2:35–3:10 · Protect the courier and give ops control

**Show** the timeline and the **Take over** control on an active conversation. Use the optional live demo for an actual human reply.

> The TMS can save a booking and then lose its response. If we simply sent another booking, the courier could end up with the parcel twice on the same run.
>
> Relay gives each confirmed action a stable idempotency key. Retries reuse that key. If the response is still uncertain, Relay reads the shipment and checks for the requested change. An unresolved write goes to the desk for review.
>
> An operator can take over an active conversation, pause automated replies and respond directly from the desk.

### 3:10–4:00 · Evidence, limitations and rollout

**Show** the metric strip. Then show the two test results on a separate card. Keep the words “first turn” and “multi-turn” visible.

> The desk tracks contacts, resolutions, rescue percentage, time to resolve and estimated cost per rescue. A rescue here means a confirmed reattempt, address correction or prepaid switch. I'd follow the parcel through its next delivery to measure the actual business impact.
>
> The first-turn evaluator matched all 300 supplied examples. The first multi-turn replay passed seven of 17 cases. One customer changed morning to evening in the confirmation, and the agent booked morning. I changed the confirmation logic to ask again whenever the slot changes. All 17 cases now pass, and we verified seven fresh conversations against the sandbox.
>
> In week one I'd compare a small pilot group with the existing process. I'd track contact within 30 minutes, wrong bookings and successful deliveries. The four-week targets are to bring returns below 24 percent from 31 percent, get reattempt success above 70 percent and resolve the median case in under two hours.

## Optional live demo · 60 seconds

Open **Customer chat** in the ops drawer to see the customer view. For a live recording, create a fresh sandbox shipment with the setup below, search for its AWB and open the chat link. Type the two messages in the chat or use the PowerShell commands below. Run the setup off camera with the API running and evaluation hooks enabled. Keep the chat URL private.

```powershell
$relay = 'http://127.0.0.1:8787/api/eval/conversations'
$tms = 'https://d2fx6o52qv8n2b.cloudfront.net'
$key = (Get-Content data/runtime-secrets.json -Raw | ConvertFrom-Json).tmsApiKey
$auth = @{ Authorization = "Bearer $key" }
$ndr = Invoke-RestMethod -Method Post -Uri "$tms/v1/sandbox/ndr" -Headers $auth -ContentType 'application/json' -Body '{"reason_code":"CUSTOMER_NOT_REACHABLE","language":"en","customer_name":"Demo Customer"}'
$awb = $ndr.awb
$start = Invoke-RestMethod -Method Post -Uri $relay -ContentType 'application/json' -Body (@{awb=$awb; tms_api_key=$key} | ConvertTo-Json)
$turns = "$relay/$($start.conversation_id)/messages"
function Send-Turn([string]$text) {
  $reply = Invoke-RestMethod -Method Post -Uri $turns -ContentType 'application/json' -Body (@{text=$text} | ConvertTo-Json)
  $reply.messages.text
}
$awb
```

Search for the returned AWB in the desk. Open it and start recording. Run each command separately so the viewer can see the proposal before confirmation.

```powershell
Send-Turn 'Please deliver tomorrow morning'
Send-Turn 'Yes, confirm'
```

If tomorrow is Sunday in India, ask for the day after tomorrow instead. Check the proposed date before sending confirmation. Show the final reply and the desk timeline. For a takeover demonstration, start another fresh conversation, click **Take over** and send a human reply from the drawer.

## Presenter notes for follow-up questions

**What did you verify?** The build passed. The latest sync imported 2,003 unique open NDRs after new sandbox cases were created. We checked the four outcome types and reattempts in all four languages. The 300-case evaluator checks first-turn intent and selected fields. The 17-case replay uses a simulated TMS and checks final state and attempted writes.

**What changed after testing?** We fixed the false return on “I do not want to cancel,” prevented second bookings after resolution and prioritized STOP during takeover. The replay also checks split messages, standalone Hindi and Tamil confirmations, and address completeness.

**How would you explain the wrong slot to the ops head?** “The customer changed the slot in the same message they used to confirm. We treated the opening ‘yes’ as approval of the old time. I'd pause automation, check the courier's current booking with ops and confirm the correction with the customer. I'd verify that only one active booking remains and test the same wording before restarting automation.”

**What does the cost figure mean?** The desk assumes ₹0.12 per contact and divides the total by rescued shipments. For finance I'd add actual channel, compute and operator costs and compare that figure with the ₹10 target.

**What did you scope for five days?** The pilot runs on one local instance with JSON persistence, a React desk and a TypeScript API. Polling can start chats for recent NDRs. Operators can also start a chat and open the private customer link. A real rollout needs a way to deliver that link, authenticated ops access and durable shared storage.

Sources for the recording are the client brief and kick-off transcript in the local pilot pack, the [discovery note](discovery.md) and [custom test findings](custom-test-report.md).
