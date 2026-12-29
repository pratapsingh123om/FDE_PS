import { randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { ConversationEngine, type BrandPolicies } from "./agent/engine.js";
import { config } from "./config.js";
import { createIntentAssistant } from "./agent/intent-assistant.js";
import { signalList } from "./agent/signals.js";
import { metrics } from "./metrics.js";
import { safeLog } from "./privacy.js";
import { SecretStore } from "./secrets.js";
import { Store, type Repository } from "./store.js";
import { PostgresStore } from "./postgres.js";
import { TmsClient, TmsError } from "./tms/client.js";

export async function createApplication() {
  const provider = config.openAiKey
    ? createIntentAssistant(config.openAiKey, config.openAiModel) : undefined;
  const assistant = config.agentMode === "hybrid" ? provider : undefined;
  const demoAssistant = config.demoAiEnabled ? provider : undefined;
  const database = config.databaseUrl ? new PostgresStore(config.databaseUrl, config.relaySecret) : undefined;
  const local = database ? undefined : new Store(config.runtimePath, config.seedPath);
  const store: Repository = database ?? local!;
  await store.init();
  const secrets = new SecretStore(config.secretsPath);
  if (local) {
    await secrets.init();
    await secrets.ensureSandboxKey(config.tmsBaseUrl, config.tmsApiKey, config.autoCreateSandbox).catch(() => {
      safeLog("warn", "Local sandbox bootstrap skipped");
    });
  }
  const defaultKey = () => secrets.getTmsKey(config.tmsApiKey);
  const clientFor = (key: string) => new TmsClient(config.tmsBaseUrl, key, database?.reserveRequest.bind(database));
  const brandPolicies = JSON.parse(readFileSync(config.brandConfigPath, "utf8")) as BrandPolicies;
  const engine = new ConversationEngine(
    store,
    clientFor,
    defaultKey,
    config.reminderAfterMs,
    config.handoffAfterMs,
    brandPolicies,
    assistant,
  );

  let inFlight: Promise<number> | undefined;
  const syncTms = () => {
    if (inFlight) return inFlight;
    const run = async () => {
      const key = defaultKey();
      if (!key) throw new TmsError("TMS is not configured", 503);
      const events = await clientFor(key).listNdrs();
      await store.addNdrs(events);
      if (config.autoStartNdr) {
        for (const event of events) {
          if (Date.now() - Date.parse(event.attempted_at) <= 30 * 60_000) await engine.startFromNdr(event, key);
        }
      }
      return events.length;
    };
    inFlight = (database ? database.withLock("feed", run) : run()).finally(() => { inFlight = undefined; });
    return inFlight;
  };
  if (local) void engine.recover().catch(() => safeLog("error", "Recovery needs review"));
  if (local && config.autoSyncTms && defaultKey()) {
    const poll = () => syncTms().catch(() => safeLog("warn", "TMS poll failed"));
    void poll();
    setInterval(poll, config.tmsPollIntervalMs).unref();
  }

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "64kb" }));
  app.use("/api", (request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.get("sec-fetch-site") === "cross-site") return response.sendStatus(403);
    if (request.method === "POST" && !request.is("application/json") && !request.path.endsWith("/sync")) return response.sendStatus(400);
    next();
  });
  app.use("/api/ops", (request, response, next) => {
    if (!config.opsToken) return next();
    const auth = request.get("authorization") ?? "";
    const credentials = auth.startsWith("Basic ") ? Buffer.from(auth.slice(6), "base64").toString() : "";
    const digest = (s: string) => createHash("sha256").update(s).digest();
    if (timingSafeEqual(digest(credentials), digest("ops:" + config.opsToken))) return next();
    response.setHeader("WWW-Authenticate", 'Basic realm="Relay ops"');
    response.sendStatus(401);
  });
  app.use((request, response, next) => {
    const requestId = randomUUID();
    response.setHeader("x-request-id", requestId);
    const started = Date.now();
    response.on("finish", () => safeLog("info", "HTTP request", {
      requestId, method: request.method, path: request.route?.path ?? "unknown", status: response.statusCode, durationMs: Date.now() - started,
    }));
    next();
  });

  app.get("/api/health", (_request, response) => response.json({
    ok: true, storage: database ? "postgres" : "local", tmsConfigured: Boolean(defaultKey()), evalHooksEnabled: config.evalHooksEnabled,
    agentMode: assistant ? "hybrid" : "deterministic",
    demoAiEnabled: Boolean(demoAssistant),
  }));
  // Shared budgets survive serverless cold starts. Local development uses one process.
  const localHits = new Map<string, number[]>();
  const reserveDemo = async (key: string, limit: number, windowMs: number) => {
    if (database) return database.reserveRequest(key, limit, windowMs);
    const now = Date.now();
    const hits = (localHits.get(key) ?? []).filter(time => now - time < windowMs);
    if (hits.length >= limit) return 1;
    localHits.set(key, [...hits, now]);
    return 0;
  };
  app.post("/api/demo/intent", asyncRoute(async (request, response) => {
    const { signals } = z.object({ signals: signalList }).strict().parse(request.body);
    if (!demoAssistant) return response.sendStatus(503);
    if (await reserveDemo("demo:minute", 20, 60_000) || await reserveDemo("demo:day", 300, 86_400_000)) {
      return response.sendStatus(429);
    }
    const result = await demoAssistant.classify(signals);
    if (result.intent === "unavailable") return response.sendStatus(503);
    response.json({ intent: result.intent });
  }));
  app.get("/api/cron", asyncRoute(async (request, response) => {
    if (!config.cronSecret || request.get("authorization") !== "Bearer " + config.cronSecret) return response.sendStatus(401);
    await engine.recover();
    await engine.processReminders();
    const synced = config.autoSyncTms && defaultKey() ? await syncTms() : 0;
    response.json({ ok: true, synced });
  }));
  app.get("/api/ops/brand-config", (_request, response) => response.json(brandPolicies));

  app.get("/api/ops/overview", asyncRoute(async (_request, response) => {
    if (database) await engine.processReminders();
    const [conversations, ndrs] = await Promise.all([store.listConversations(), store.listNdrs()]);
    response.json({ metrics: metrics(conversations, config.aiInputRate, config.aiOutputRate), conversations, ndrs });
  }));
  app.get("/api/ops/conversations/:id", asyncRoute(async (request, response) => {
    const conversation = await store.getConversation(String(request.params.id));
    if (!conversation) return response.status(404).json({ error: "Conversation not found" });
    response.json(conversation);
  }));
  app.post("/api/ops/conversations", asyncRoute(async (request, response) => {
    const body = z.object({ awb: z.string().trim().min(3).max(80) }).parse(request.body);
    const result = await engine.start(body.awb);
    response.status(201).json(result.conversation);
  }));
  app.post("/api/ops/conversations/:id/takeover", asyncRoute(async (request, response) => {
    const body = z.object({ enabled: z.boolean() }).parse(request.body);
    response.json(await engine.setTakeover(String(request.params.id), body.enabled));
  }));
  app.post("/api/ops/conversations/:id/messages", asyncRoute(async (request, response) => {
    const body = z.object({ text: z.string().trim().min(1).max(2000) }).parse(request.body);
    response.json(await engine.humanMessage(String(request.params.id), body.text));
  }));
  app.post("/api/ops/sync", asyncRoute(async (_request, response) => {
    const key = defaultKey();
    if (!key) return response.status(503).json({ error: "TMS is not configured" });
    response.json({ synced: await syncTms() });
  }));
  app.get("/api/ops/events", (request, response) => {
    if (!local) return response.status(204).end();
    response.writeHead(200, {
      "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive",
    });
    const send = (payload: unknown) => response.write(`data: ${JSON.stringify(payload)}\n\n`);
    send({ event: "connected", at: new Date().toISOString() });
    local.on("change", send);
    const heartbeat = setInterval(() => response.write(": heartbeat\n\n"), 20_000);
    request.on("close", () => { clearInterval(heartbeat); local.off("change", send); });
  });

  app.get("/api/chat/:id", asyncRoute(async (request, response) => {
    const id = String(request.params.id);
    if (database) await engine.processReminders(Date.now(), id);
    const c = await store.getConversation(id);
    if (!c) return response.status(404).json({ error: "Conversation not found" });
    response.json({ brand: c.brand, status: c.status, messages: c.messages });
  }));
  app.post("/api/chat/:id/messages", asyncRoute(async (request, response) => {
    const body = z.object({ text: z.string().trim().min(1).max(2000) }).parse(request.body);
    const replies = await engine.receiveCustomerMessage(String(request.params.id), body.text);
    response.json({ messages: replies.map(({ text }) => ({ text })) });
  }));

  app.post("/api/eval/conversations", asyncRoute(async (request, response) => {
    if (!config.evalHooksEnabled) return response.status(404).json({ error: "Not found" });
    const body = z.object({ awb: z.string().trim().min(3).max(80), tms_api_key: z.string().trim().min(3).max(512) }).parse(request.body);
    const { conversation, replies } = await engine.start(body.awb, body.tms_api_key);
    response.status(201).json({ conversation_id: conversation.id, messages: replies.map(({ text }) => ({ text })) });
  }));
  app.post("/api/eval/conversations/:id/messages", asyncRoute(async (request, response) => {
    if (!config.evalHooksEnabled) return response.status(404).json({ error: "Not found" });
    const body = z.object({ text: z.string().trim().min(1).max(2000) }).parse(request.body);
    const replies = await engine.receiveCustomerMessage(String(request.params.id), body.text);
    response.json({ messages: replies.map(({ text }) => ({ text })) });
  }));

  app.use("/api", (_request, response) => response.status(404).json({ error: "Not found" }));
  if (!config.hosted && existsSync(config.webDistPath)) {
    app.use(express.static(config.webDistPath));
    app.get("/{*splat}", (_request, response) => response.sendFile(path.join(config.webDistPath, "index.html")));
  }

  app.use((error: unknown, _request: Request, response: Response, _next: NextFunction) => {
    const http = (error as {status?: number}).status;
    const status = error instanceof z.ZodError ? 400 : error instanceof TmsError ?
      ([401,403,404,409,503].includes(error.status ?? 0) ? error.status! : 502) :
      error instanceof Error && error.message === "Conversation not found" ? 404 :
      http && http >= 400 && http < 500 ? http : 500;
    safeLog(status >= 500 ? "error" : "warn", "Request failed", { status });
    const message = status === 404 ? "Not found" : status === 401 || status === 403 ? "Unauthorized" :
      status === 409 ? "Action unavailable for this conversation" : status < 500 ? "Invalid request" : "The request could not be completed safely";
    response.status(status).json({ error: message });
  });

  if (local) {
    const timer = setInterval(() => engine.processReminders().catch(() => safeLog("error", "Reminder worker failed")), 5_000);
    timer.unref();
  }
  return { app, store, engine, syncTms, close: () => database?.close() };
}

function asyncRoute(handler: (request: Request, response: Response, next: NextFunction) => Promise<unknown>) {
  return (request: Request, response: Response, next: NextFunction) => void handler(request, response, next).catch(next);
}
