import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { Redis } from "ioredis";
import { Pool, type PoolClient, type QueryResult } from "pg";

export interface RedisMultiLike {
  incr(key: string): RedisMultiLike;
  expire(key: string, seconds: number): RedisMultiLike;
  incrby(key: string, increment: number): RedisMultiLike;
  exec(): Promise<Array<[Error | null, unknown]> | null>;
}

export interface RedisLike {
  multi(): RedisMultiLike;
  set(key: string, value: string, ...args: Array<string | number>): Promise<string | null>;
  get(key: string): Promise<string | null>;
  quit(): Promise<unknown>;
}

interface MemoryEntry {
  value: string;
  expiresAtMs: number | null;
}

export class InMemoryRedis implements RedisLike {
  private readonly store = new Map<string, MemoryEntry>();

  private readEntry(key: string): MemoryEntry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAtMs !== null && Date.now() >= entry.expiresAtMs) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  async get(key: string): Promise<string | null> {
    return this.readEntry(key)?.value ?? null;
  }

  async set(key: string, value: string, ...args: Array<string | number>): Promise<string | null> {
    let ttlMs: number | null = null;
    let onlyIfAbsent = false;

    for (let i = 0; i < args.length; i++) {
      const token = String(args[i]).toUpperCase();
      if (token === "EX" && i + 1 < args.length) {
        ttlMs = Number(args[i + 1]) * 1000;
        i++;
      } else if (token === "PX" && i + 1 < args.length) {
        ttlMs = Number(args[i + 1]);
        i++;
      } else if (token === "NX") {
        onlyIfAbsent = true;
      }
    }

    if (onlyIfAbsent && this.readEntry(key) !== undefined) {
      return null;
    }
    this.store.set(key, {
      value,
      expiresAtMs: ttlMs !== null ? Date.now() + ttlMs : null,
    });
    return "OK";
  }

  multi(): RedisMultiLike {
    const ops: Array<() => unknown> = [];
    const api: RedisMultiLike = {
      incr: (key: string) => {
        ops.push(() => {
          const cur = this.readEntry(key);
          const next = (cur ? Number(cur.value) : 0) + 1;
          this.store.set(key, { value: String(next), expiresAtMs: cur?.expiresAtMs ?? null });
          return next;
        });
        return api;
      },
      incrby: (key: string, increment: number) => {
        ops.push(() => {
          const cur = this.readEntry(key);
          const next = (cur ? Number(cur.value) : 0) + increment;
          this.store.set(key, { value: String(next), expiresAtMs: cur?.expiresAtMs ?? null });
          return next;
        });
        return api;
      },
      expire: (key: string, seconds: number) => {
        ops.push(() => {
          const cur = this.readEntry(key);
          if (!cur) return 0;
          cur.expiresAtMs = Date.now() + seconds * 1000;
          return 1;
        });
        return api;
      },
      exec: async () => ops.map((fn) => [null, fn()]),
    };
    return api;
  }

  async quit(): Promise<string> {
    this.store.clear();
    return "OK";
  }
}

export class PostgresQuotaStore implements RedisLike {
  constructor(private readonly db: Pool) {}

  async get(key: string): Promise<string | null> {
    const { rows } = await this.db.query<{ count: string }>(
      `SELECT count::text AS count FROM quota_counters WHERE key = $1 AND expires_at > now()`,
      [key]
    );
    return rows[0]?.count ?? null;
  }

  async set(key: string, value: string, ...args: Array<string | number>): Promise<string | null> {
    let ttlSec = 86_400;
    let onlyIfAbsent = false;

    for (let i = 0; i < args.length; i++) {
      const token = String(args[i]).toUpperCase();
      if (token === "EX" && i + 1 < args.length) {
        ttlSec = Math.max(1, Number(args[i + 1]));
        i++;
      } else if (token === "PX" && i + 1 < args.length) {
        ttlSec = Math.max(1, Math.ceil(Number(args[i + 1]) / 1000));
        i++;
      } else if (token === "NX") {
        onlyIfAbsent = true;
      }
    }

    const numericVal = Number.isFinite(Number(value)) ? Math.trunc(Number(value)) : 0;
    if (onlyIfAbsent) {
      const res = await this.db.query(
        `INSERT INTO quota_counters (key, count, expires_at)
         VALUES ($1, $2, now() + ($3 * interval '1 second'))
         ON CONFLICT (key) DO UPDATE
           SET count = CASE WHEN quota_counters.expires_at <= now() THEN EXCLUDED.count ELSE quota_counters.count END,
               expires_at = CASE WHEN quota_counters.expires_at <= now() THEN EXCLUDED.expires_at ELSE quota_counters.expires_at END
         RETURNING (expires_at > now()) AS ok`,
        [key, numericVal, ttlSec]
      );
      return res.rowCount ? "OK" : null;
    }

    await this.db.query(
      `INSERT INTO quota_counters (key, count, expires_at)
       VALUES ($1, $2, now() + ($3 * interval '1 second'))
       ON CONFLICT (key) DO UPDATE
         SET count = EXCLUDED.count,
             expires_at = EXCLUDED.expires_at`,
      [key, numericVal, ttlSec]
    );
    return "OK";
  }

  multi(): RedisMultiLike {
    const ops: Array<() => Promise<unknown>> = [];
    const pendingTtl = new Map<string, number>();

    const upsertDelta = async (key: string, delta: number): Promise<number> => {
      const ttlSec = pendingTtl.get(key) ?? 86_400;
      const { rows } = await this.db.query<{ count: string }>(
        `INSERT INTO quota_counters (key, count, expires_at)
         VALUES ($1, $2, now() + ($3 * interval '1 second'))
         ON CONFLICT (key) DO UPDATE
           SET count = CASE
                 WHEN quota_counters.expires_at <= now() THEN EXCLUDED.count
                 ELSE quota_counters.count + EXCLUDED.count
               END,
               expires_at = CASE
                 WHEN quota_counters.expires_at <= now() THEN EXCLUDED.expires_at
                 ELSE quota_counters.expires_at
               END
         RETURNING count::text AS count`,
        [key, delta, ttlSec]
      );
      return Number(rows[0]?.count ?? 0);
    };

    const api: RedisMultiLike = {
      incr: (key: string) => {
        ops.push(() => upsertDelta(key, 1));
        return api;
      },
      incrby: (key: string, increment: number) => {
        ops.push(() => upsertDelta(key, Math.trunc(increment)));
        return api;
      },
      expire: (key: string, seconds: number) => {
        const ttlSec = Math.max(1, Math.trunc(seconds));
        pendingTtl.set(key, ttlSec);
        ops.push(async () => {
          const res = await this.db.query(
            `UPDATE quota_counters SET expires_at = now() + ($2 * interval '1 second') WHERE key = $1`,
            [key, ttlSec]
          );
          return res.rowCount ?? 0;
        });
        return api;
      },
      exec: async () => {
        const out: Array<[Error | null, unknown]> = [];
        for (const fn of ops) {
          out.push([null, await fn()]);
        }
        return out;
      },
    };
    return api;
  }

  async quit(): Promise<string> {
    return "OK";
  }
}

export function createRedisClient(redisUrl: string, db?: Pool): RedisLike {
  if ((redisUrl === "postgres" || redisUrl.startsWith("postgres://")) && db) {
    return new PostgresQuotaStore(db);
  }
  if (redisUrl === "memory" || redisUrl.startsWith("memory://") || redisUrl === "postgres") {
    return new InMemoryRedis();
  }
  return new Redis(redisUrl) as unknown as RedisLike;
}

function resolveProjectRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidate = path.resolve(here, "../..");
  if (fs.existsSync(path.join(candidate, "sql"))) return candidate;
  const distCandidate = path.resolve(here, "../../..");
  if (fs.existsSync(path.join(distCandidate, "sql"))) return distCandidate;
  return process.cwd();
}

function normalizePgValue(val: unknown): unknown {
  if (val instanceof Uint8Array && !Buffer.isBuffer(val)) {
    return Buffer.from(val);
  }
  return val;
}

function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k] = normalizePgValue(v);
  }
  return out;
}

function splitSqlStatementsOutsideDollarQuotes(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inSingle = false;
  let dollarTag: string | null = null;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];

    if (!inSingle && !dollarTag && ch === "-" && sql[i + 1] === "-") {
      const nl = sql.indexOf("\n", i);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }

    if (!dollarTag && ch === "'") {
      if (inSingle && sql[i + 1] === "'") {
        current += "''";
        i += 2;
        continue;
      }
      inSingle = !inSingle;
      current += ch;
      i++;
      continue;
    }

    if (!inSingle && ch === "$") {
      const match = /^\$[a-zA-Z_]*\$/.exec(sql.slice(i));
      if (match) {
        const tag = match[0];
        if (dollarTag === tag) {
          dollarTag = null;
        } else if (!dollarTag) {
          dollarTag = tag;
        }
        current += tag;
        i += tag.length;
        continue;
      }
    }

    if (!inSingle && !dollarTag && ch === ";") {
      const trimmed = current.trim();
      if (trimmed.length > 0) statements.push(trimmed);
      current = "";
      i++;
      continue;
    }

    current += ch;
    i++;
  }

  const tail = current.trim();
  if (tail.length > 0) statements.push(tail);
  return statements;
}

const V110_EXTENSION_TABLES = ["quota_counters", "agent_feedback", "mcp_trust_registry"];

function isV110ExtensionStatement(stmt: string): boolean {
  return /(quota_counters|agent_feedback|mcp_trust_registry)/i.test(stmt);
}

async function applySqlMigrationsToPglite(pg: PGlite): Promise<void> {
  const existing = await pg.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'wallets') AS exists`
  );
  const v110 = await pg.query<{ cnt: number }>(
    `SELECT COUNT(*)::int AS cnt FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [V110_EXTENSION_TABLES]
  );
  const hasCore = Boolean(existing.rows[0]?.exists);
  const hasAllV110 = Number(v110.rows[0]?.cnt ?? 0) === V110_EXTENSION_TABLES.length;
  if (hasCore && hasAllV110) {
    return;
  }

  const sqlDir = path.join(resolveProjectRoot(), "sql");
  const fullPath = path.join(sqlDir, "001_aegis_x402.sql");
  if (!fs.existsSync(fullPath)) {
    throw new Error(`MISSING_SCHEMA_FILE_${fullPath}`);
  }
  const rawSql = fs
    .readFileSync(fullPath, "utf8")
    .replace(/CREATE\s+EXTENSION\s+IF\s+NOT\s+EXISTS\s+pgcrypto\s*;/gi, "");
  const stmts = splitSqlStatementsOutsideDollarQuotes(rawSql);
  for (const stmt of stmts) {
    if (hasCore && !isV110ExtensionStatement(stmt)) {
      continue;
    }
    await pg.exec(stmt);
  }
}

async function applySqlMigrationsToPostgresPool(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    const existing = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'wallets') AS exists`
    );
    const hasTasks = await client.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'a2a_tasks') AS exists`
    );
    const v110 = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
      [V110_EXTENSION_TABLES]
    );
    const hasCore = Boolean(existing.rows[0]?.exists);
    const hasTasksTable = Boolean(hasTasks.rows[0]?.exists);
    const hasAllV110 = Number(v110.rows[0]?.cnt ?? 0) === V110_EXTENSION_TABLES.length;
    if (hasCore && hasTasksTable && hasAllV110) {
      return;
    }

    const sqlDir = path.join(resolveProjectRoot(), "sql");
    const fullPath = path.join(sqlDir, "001_aegis_x402.sql");
    if (!fs.existsSync(fullPath)) {
      throw new Error(`MISSING_SCHEMA_FILE_${fullPath}`);
    }
    const rawSql = fs.readFileSync(fullPath, "utf8");
    const stmts = splitSqlStatementsOutsideDollarQuotes(rawSql);

    await client.query("BEGIN");
    for (const stmt of stmts) {
      if (hasCore) {
        const shouldRunTasks = !hasTasksTable && /a2a_tasks/i.test(stmt);
        const shouldRunV110 = !hasAllV110 && isV110ExtensionStatement(stmt);
        if (!shouldRunTasks && !shouldRunV110) {
          continue;
        }
      }
      await client.query(stmt);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

function createPgPool(connectionString: string, maxConnections = 10): Pool {
  return new Pool({
    connectionString,
    max: maxConnections,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

export async function createDatabasePool(
  databaseUrl: string,
  opts?: { unpooledDatabaseUrl?: string }
): Promise<Pool> {
  if (!databaseUrl.startsWith("pglite://")) {
    // Follow Neon best practice: run DDL migrations over the direct (unpooled) URL when available,
    // and serve application queries through the pooled (-pooler) URL.
    const migrationUrl = opts?.unpooledDatabaseUrl && opts.unpooledDatabaseUrl.length > 0
      ? opts.unpooledDatabaseUrl
      : databaseUrl;

    if (migrationUrl !== databaseUrl) {
      const migrationPool = createPgPool(migrationUrl, 2);
      try {
        await applySqlMigrationsToPostgresPool(migrationPool);
      } finally {
        await migrationPool.end();
      }
      return createPgPool(databaseUrl, 10);
    }

    const pool = createPgPool(databaseUrl, 10);
    await applySqlMigrationsToPostgresPool(pool);
    return pool;
  }

  const target = databaseUrl.slice("pglite://".length);
  const pg = target === "memory" || target === "" ? new PGlite() : new PGlite(target);
  await pg.waitReady;
  await applySqlMigrationsToPglite(pg);

  let lockChain: Promise<void> = Promise.resolve();

  const acquireLock = async (): Promise<() => void> => {
    let releaseFn!: () => void;
    const next = new Promise<void>((resolve) => {
      releaseFn = resolve;
    });
    const prev = lockChain;
    lockChain = prev.then(() => next);
    await prev;
    return releaseFn;
  };

  const runDirectQuery = async (sqlText: string, params?: unknown[]): Promise<QueryResult> => {
    const res = await pg.query(sqlText, params);
    const rows = (res.rows ?? []).map((r) => normalizeRow(r as Record<string, unknown>));
    return {
      rows,
      rowCount: rows.length || (res.affectedRows ?? 0),
      command: "",
      oid: 0,
      fields: [],
    };
  };

  const adapter = {
    query: async (sqlText: string, params?: unknown[]): Promise<QueryResult> => {
      const release = await acquireLock();
      try {
        return await runDirectQuery(sqlText, params);
      } finally {
        release();
      }
    },
    connect: async (): Promise<PoolClient> => {
      const release = await acquireLock();
      let released = false;
      const client = {
        query: (sqlText: string, params?: unknown[]) => runDirectQuery(sqlText, params),
        release: () => {
          if (!released) {
            released = true;
            release();
          }
        },
      };
      return client as unknown as PoolClient;
    },
    end: async (): Promise<void> => {
      await pg.close();
    },
  };

  return adapter as unknown as Pool;
}
