import { EventEmitter } from "node:events";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Conversation, NdrEvent, NdrListItem, RuntimeData } from "./domain.js";
import { detectLanguage } from "./agent/language.js";

type Result<T> = T | Promise<T>;
export interface Repository {
  init(): Promise<void>;
  listConversations(): Result<Conversation[]>;
  listNdrs(): Result<NdrListItem[]>;
  getConversation(id: string): Result<Conversation | undefined>;
  addNdrs(events: NdrEvent[]): Promise<void>;
  addConversation(conversation: Conversation, tenantKey?: string): Promise<Conversation>;
  saveConversation(conversation: Conversation, event?: string): Promise<void>;
  readKey?(id: string): Promise<string | undefined>;
  withLock?<T>(id: string, work: () => Promise<T>): Promise<T>;
}

export function listItem(ndr: NdrEvent, conversationId?: string): NdrListItem {
  return {
    awb: ndr.awb, brand: ndr.brand, reasonCode: ndr.reason_code, attemptedAt: ndr.attempted_at,
    language: detectLanguage("", ndr.customer.preferred_language), city: ndr.address.city,
    codAmount: ndr.cod_amount, conversationId,
  };
}

export class Store extends EventEmitter implements Repository {
  private data: RuntimeData = { conversations: [], ndrs: [] };
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string, private readonly seedPath: string) {
    super();
  }

  async init() {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      this.data = JSON.parse(await readFile(this.filePath, "utf8")) as RuntimeData;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await this.seedLocalNdrs();
      await this.persist();
    }
  }

  private async seedLocalNdrs() {
    try {
      const lines = (await readFile(this.seedPath, "utf8")).trim().split(/\r?\n/);
      this.data.ndrs = lines.slice(0, 250).map((line) => this.toListItem(JSON.parse(line) as NdrEvent));
    } catch {
      this.data.ndrs = [];
    }
  }

  private toListItem(ndr: NdrEvent): NdrListItem {
    return listItem(ndr, this.data.conversations.find(c => c.awb === ndr.awb)?.id);
  }

  listConversations() { return [...this.data.conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)); }
  listNdrs() { return [...this.data.ndrs]; }
  getConversation(id: string) { return this.data.conversations.find((c) => c.id === id); }

  async addNdrs(events: NdrEvent[]) {
    const byAwb = new Map(this.data.ndrs.filter(n => n.awb.startsWith("DLVSAMPLE") || n.conversationId).map(n => [n.awb, n]));
    for (const event of events) byAwb.set(event.awb, this.toListItem(event));
    this.data.ndrs = [...byAwb.values()];
    await this.changed("ndrs.synced");
  }

  async addConversation(conversation: Conversation) {
    const existing = this.data.conversations.find((c) => c.awb === conversation.awb && !["closed", "resolved", "opted_out"].includes(c.status));
    if (existing) return existing;
    this.data.conversations.push(conversation);
    const ndr = this.data.ndrs.find((n) => n.awb === conversation.awb);
    if (ndr) ndr.conversationId = conversation.id;
    await this.changed("conversation.created", conversation.id);
    return conversation;
  }

  async saveConversation(conversation: Conversation, event = "conversation.updated") {
    const index = this.data.conversations.findIndex((c) => c.id === conversation.id);
    if (index >= 0) this.data.conversations[index] = conversation;
    else this.data.conversations.push(conversation);
    await this.changed(event, conversation.id);
  }

  private async changed(event: string, id?: string) {
    await this.persist();
    this.emit("change", { event, id, at: new Date().toISOString() });
  }

  private async persist() {
    this.writeQueue = this.writeQueue.catch(() => undefined).then(async () => {
      const temp = `${this.filePath}.tmp`;
      await writeFile(temp, JSON.stringify(this.data, null, 2), "utf8");
      await rename(temp, this.filePath);
    });
    await this.writeQueue;
  }
}
