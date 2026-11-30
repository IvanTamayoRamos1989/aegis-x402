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

export function createRedisClient(redisUrl: string): RedisLike {
  if (redisUrl === "memory" || redisUrl.startsWith("memory://")) {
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

async function applySqlMigrationsToPglite(pg: PGlite): Promise<void> {
  const existing = await pg.query<{ exists: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'wallets') AS exists`
  );
  if (existing.rows[0]?.exists) {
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
    if (existing.rows[0]?.exists && hasTasks.rows[0]?.exists) {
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
      if (existing.rows[0]?.exists && !/a2a_tasks/i.test(stmt)) {
        continue;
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
