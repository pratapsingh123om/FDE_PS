# Deploy the Relay demo on Vercel

The repository includes the Vite frontend, one Node.js function for the Express API, and a PostgreSQL store. The production homepage introduces Relay and links to `/demo`, with ten fictional shipments and a browser-local TMS simulation. Visitors can reply as the customer, take over as ops, and inspect the timeline. Reloading resets the demo. The authenticated desk at `/ops` uses PostgreSQL and the sandbox. The server creates its four tables on first use.

## Import and connect

1. Import [FDE_PS](https://github.com/pratapsingh123om/FDE_PS) from GitHub in Vercel. Choose the repository root, Vite and Node.js 24. The [Vercel configuration](../vercel.json) runs `npm run build`, which builds the UI in `dist` and compiles the backend into `build/relay.mjs` for the JavaScript function at `api/index.js`. To update an existing deployment, select the latest commit on `main` under **Deployments → Create Deployment**. Redeploying an older deployment reuses its source revision.
2. Attach a PostgreSQL database from the [Vercel Marketplace](https://vercel.com/docs/postgres), such as Neon. Connect it to the same project and environment as the demo. Use the pooled connection string as `DATABASE_URL` or `POSTGRES_URL`. The database role needs permission to create tables in its default schema. Use a dedicated database for the demo.
3. Add the environment variables below to Production. If you connected storage after the first deployment, redeploy with the updated variables. Keep all secrets server-side and use separate databases for preview and production.

| Variable | Value |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string. The server also accepts `POSTGRES_URL`. |
| `RELAY_SECRET` | Stable random secret of at least 32 characters. This encrypts tenant credentials for later conversation turns. Keep the same value across redeployments. |
| `OPS_TOKEN` | Separate random password for the desk. The username is `ops`. |
| `CRON_SECRET` | Separate random secret for the [scheduled endpoint](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs). Vercel supplies it as a bearer token. |
| `TMS_API_KEY` | Your sandbox tenant key for **Sync TMS** and operator-started conversations. Evaluation requests supply their own tenant keys. |
| `EVAL_HOOKS_ENABLED` | Set to `true` on the evaluation deployment. The hosted default is `false`. |
| `AUTO_SYNC_TMS` | Optional. Set to `true` to import the feed on scheduled runs. |
| `AUTO_START_NDR` | Optional. Set to `true` to start chats for recent NDRs during sync. Operators share the customer links. |
| `AGENT_MODE` | Defaults to `deterministic`. Set to `hybrid` to enable server-side intent assistance. |
| `OPENAI_API_KEY` | Server-only secret for the public demo and hybrid assistant. |
| `DEMO_AI_ENABLED` | Defaults to `true` when a key is present. Set to `false` to disable public model calls independently of the private desk. |
| `OPENAI_MODEL` | Chat Completions model available to your OpenAI project that supports strict JSON schema. |
| `AI_INPUT_INR_PER_MILLION`, `AI_OUTPUT_INR_PER_MILLION` | Optional INR per million input/output tokens. Set to your model’s rates to include reported usage in estimated cost per rescue. Both default to zero. |

After setting the hybrid variables, redeploy and check that `/api/health` returns `agentMode: "hybrid"`. This reports configuration. Verify provider access separately by sending “Could I settle by card instead?” in a fresh private customer chat. Inspect **AI intent check** in the shipment timeline. An `unavailable` decision indicates a provider or response failure. A missing key or model leaves the deterministic engine active.

Generate a different secret for each secret field with this command. Store the output directly in Vercel's environment settings.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

## Verify the hosted demo

For an anonymous AI check, confirm `demoAiEnabled: true` at `/api/health`. Open `/demo`, select DEMO-1001, and send “Could I settle by card instead?” Check the timeline for **AI intent check** and a prepaid proposal. Confirm it to update the simulated shipment. The public endpoint accepts only approved semantic labels and has shared limits of 20 calls per minute and 300 per rolling day. The timeline shows `unavailable` when the provider fails or a limit is reached. Other delivery flows continue locally.

1. Open `/api/health` on the deployment. Expect `ok: true`, `storage: "postgres"`, `tmsConfigured: true` and `evalHooksEnabled: true` for the evaluation setup. A 503 indicates missing configuration or a database initialization problem.
2. Open `/` in a private browser window and select **Open interactive demo** to reach `/demo` without credentials. Open `/ops` and sign in with username `ops` and the ops password. A request to `/api/ops/overview` without credentials should return 401. Check that the evaluator can reach the two POST routes without a Vercel login wall.
3. Click **Sync TMS**. Allow about two minutes for a 2,000-row feed. Open a fresh sandbox AWB, start a conversation and select **Customer chat**. Send “Tomorrow morning” and inspect the proposed date. Confirm the slot. Compare the desk timeline with the TMS shipment and check for a single booking.
4. Reload the desk and customer chat. After a redeploy, check that the conversation and timeline persist. The [demo report](demo-test-report.md) includes the sandbox read-back commands.

## Timing and persistence

Hosted desks refresh every five seconds and customer chats every two seconds. The server processes due reminders when the desk or chat is open and during the scheduled job. The included 03:00 UTC daily schedule fits [Vercel Hobby](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing). With the desk closed, a reminder or recovery may wait until the next request or scheduled run. For a 30-minute unattended outreach target, use a scheduler that invokes `/api/cron` more frequently with the same bearer secret.

PostgreSQL stores conversations, timelines, the feed, per-tenant request counts and short-lived operation leases. The evaluation tenant key is encrypted separately from the API payload. Changing `RELAY_SECRET` prevents decryption of existing keys. The local JSON files stay on your machine.

For a local database integration check, point `TEST_DATABASE_URL` at a disposable PostgreSQL database with permission to create schemas, then run `npm test -- tests/postgres.test.ts`. The test creates a unique schema, exercises the API across independent instances and removes that schema when finished.
