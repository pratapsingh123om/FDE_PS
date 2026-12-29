import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from "node:crypto";
import { Pool } from "pg";
import type { Conversation, NdrEvent, NdrListItem } from "./domain.js";
import { listItem, type Repository } from "./store.js";
import { TmsError } from "./tms/client.js";

const schema = `
  CREATE TABLE IF NOT EXISTS relay_conversations (
    id text PRIMARY KEY,
    awb text NOT NULL,
    ndr_id text NOT NULL,
    payload jsonb NOT NULL,
    sealed_key text,
    updated_at timestamptz NOT NULL,
    UNIQUE (awb, ndr_id)
  );
  CREATE TABLE IF NOT EXISTS relay_feed (
    awb text PRIMARY KEY,
    payload jsonb NOT NULL
  );
  CREATE TABLE IF NOT EXISTS relay_leases (
    name text PRIMARY KEY,
    owner text NOT NULL,
    expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS relay_rate (
    tenant text PRIMARY KEY,
    hits bigint[] NOT NULL
  );
`;

export class PostgresStore implements Repository {
  private readonly pool: Pool;
  private readonly encryptionKey: Buffer;

  constructor(url: string, secret: string) {
    if (secret.length < 32) throw new Error("RELAY_SECRET must contain at least 32 characters");
    this.encryptionKey = createHash("sha256").update(secret).digest();
    this.pool = new Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000 });
    this.pool.on("error", () => console.error("Idle database connection lost"));
  }

  async init() {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(812015)");
      await client.query(schema);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async close() { await this.pool.end(); }

  async listConversations() {
    const { rows } = await this.pool.query<{payload: Conversation}>(
      "SELECT payload FROM relay_conversations ORDER BY updated_at DESC");
    return rows.map(row => row.payload);
  }

  async getConversation(id: string) {
    const { rows } = await this.pool.query<{payload: Conversation}>(
      "SELECT payload FROM relay_conversations WHERE id = $1", [id]);
    return rows[0]?.payload;
  }

  async listNdrs() {
    const { rows } = await this.pool.query<{payload: NdrListItem}>("SELECT payload FROM relay_feed");
    return rows.map(row => row.payload);
  }

  async addNdrs(events: NdrEvent[]) {
    const items = events.map(event => listItem(event));
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("DELETE FROM relay_feed");
      await client.query(`
        INSERT INTO relay_feed (awb, payload)
        SELECT item->>'awb', item FROM jsonb_array_elements($1::jsonb) AS item
      `, [JSON.stringify(items)]);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async addConversation(c: Conversation, tenantKey?: string) {
    const sealed = tenantKey ? this.seal(c.id, tenantKey) : null;
    await this.pool.query(`
      INSERT INTO relay_conversations (id, awb, ndr_id, payload, sealed_key, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6)
    `, [c.id, c.awb, c.ndrId, c, sealed, c.updatedAt]);
    return c;
  }

  async saveConversation(c: Conversation) {
    const { rowCount } = await this.pool.query(`
      UPDATE relay_conversations SET payload = $2, updated_at = $3
      WHERE id = $1
    `, [c.id, c, c.updatedAt]);
    if (rowCount !== 1) throw new Error("Conversation not found");
  }

  private seal(id: string, key: string) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.encryptionKey, nonce);
    cipher.setAAD(Buffer.from(id));
    const encrypted = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64");
  }

  async readKey(id: string) {
    const { rows } = await this.pool.query<{sealed_key: string | null}>(
      "SELECT sealed_key FROM relay_conversations WHERE id = $1", [id]);
    if (!rows[0]?.sealed_key) return undefined;
    const blob = Buffer.from(rows[0].sealed_key, "base64");
    const cipher = createDecipheriv("aes-256-gcm", this.encryptionKey, blob.subarray(0, 12));
    cipher.setAAD(Buffer.from(id));
    cipher.setAuthTag(blob.subarray(12, 28));
    return Buffer.concat([cipher.update(blob.subarray(28)), cipher.final()]).toString("utf8");
  }

  // A lease spans the remote call, while each confirmed intent commits before the call.
  // The lease outlives the 300-second function limit so a killed invocation can recover.
  async withLock<T>(name: string, work: () => Promise<T>): Promise<T> {
    const owner = randomUUID();
    const deadline = Date.now() + 25000;
    while (true) {
      const result = await this.pool.query(`
        INSERT INTO relay_leases (name, owner, expires_at)
        VALUES ($1, $2, now() + interval '310 seconds')
        ON CONFLICT (name) DO UPDATE SET owner = EXCLUDED.owner, expires_at = EXCLUDED.expires_at
        WHERE relay_leases.expires_at <= now()
      `, [name, owner]);
      if (result.rowCount) break;
      if (Date.now() >= deadline) throw new TmsError("Conversation busy", 409);
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    try { return await work(); }
    finally {
      await this.pool.query("DELETE FROM relay_leases WHERE name = $1 AND owner = $2", [name, owner]);
    }
  }

  async reserveRequest(tenant: string, limit: number, windowMs = 60000): Promise<number> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("INSERT INTO relay_rate VALUES ($1, '{}') ON CONFLICT DO NOTHING", [tenant]);
      const { rows } = await client.query<{hits: string[]}>("SELECT hits FROM relay_rate WHERE tenant = $1 FOR UPDATE", [tenant]);
      const now = Date.now();
      const hits = rows[0].hits.map(Number).filter(time => now - time < windowMs);
      const wait = hits.length >= limit ? hits[0] + windowMs + 50 - now : 0;
      if (!wait) await client.query("UPDATE relay_rate SET hits = $2 WHERE tenant = $1", [tenant, [...hits, now]]);
      await client.query("COMMIT");
      return wait;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
