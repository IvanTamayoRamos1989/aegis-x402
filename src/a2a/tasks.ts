import crypto from "node:crypto";
import type { Pool } from "pg";
import { AegisHttpError } from "../errors.js";

export type A2ATaskState =
  | "TASK_STATE_SUBMITTED"
  | "TASK_STATE_WORKING"
  | "TASK_STATE_INPUT_REQUIRED"
  | "TASK_STATE_COMPLETED"
  | "TASK_STATE_FAILED"
  | "TASK_STATE_CANCELED";

export interface A2ATaskRecord {
  id: string;
  contextId: string;
  status: {
    state: A2ATaskState;
    message?: string;
    timestamp: string;
  };
  history: Array<Record<string, unknown>>;
  artifacts: Array<Record<string, unknown>>;
  metadata: Record<string, unknown>;
}

const TERMINAL_STATES = new Set<A2ATaskState>([
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
]);

function rowToA2ATask(row: Record<string, unknown>): A2ATaskRecord {
  const metadata = (row.metadata as Record<string, unknown>) ?? {};
  const statusMsg = typeof metadata._statusMessage === "string" ? metadata._statusMessage : undefined;
  return {
    id: String(row.task_id),
    contextId: String(row.context_id),
    status: {
      state: String(row.state) as A2ATaskState,
      ...(statusMsg ? { message: statusMsg } : {}),
      timestamp: new Date(String(row.updated_at ?? row.created_at)).toISOString(),
    },
    history: Array.isArray(row.history) ? (row.history as Array<Record<string, unknown>>) : [],
    artifacts: Array.isArray(row.artifacts) ? (row.artifacts as Array<Record<string, unknown>>) : [],
    metadata,
  };
}

export async function createOrUpdateA2ATask(
  db: Pool,
  input: {
    taskId?: string;
    contextId?: string;
    payerWallet?: string;
    skillId: string;
    state: A2ATaskState;
    statusMessage?: string;
    history?: Array<Record<string, unknown>>;
    artifacts?: Array<Record<string, unknown>>;
    metadata?: Record<string, unknown>;
  }
): Promise<A2ATaskRecord> {
  const taskId = input.taskId ?? crypto.randomUUID();
  const contextId = input.contextId ?? crypto.randomUUID();
  const metadata = {
    ...(input.metadata ?? {}),
    ...(input.statusMessage ? { _statusMessage: input.statusMessage } : {}),
  };

  const res = await db.query(
    `INSERT INTO a2a_tasks
       (task_id, context_id, payer_wallet, skill_id, state, history, artifacts, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb)
     ON CONFLICT (task_id) DO UPDATE SET
       state = EXCLUDED.state,
       payer_wallet = COALESCE(EXCLUDED.payer_wallet, a2a_tasks.payer_wallet),
       history = EXCLUDED.history,
       artifacts = EXCLUDED.artifacts,
       metadata = EXCLUDED.metadata,
       updated_at = now()
     RETURNING *`,
    [
      taskId,
      contextId,
      input.payerWallet ?? null,
      input.skillId,
      input.state,
      JSON.stringify(input.history ?? []),
      JSON.stringify(input.artifacts ?? []),
      JSON.stringify(metadata),
    ]
  );

  return rowToA2ATask(res.rows[0]);
}

export async function getA2ATask(db: Pool, taskId: string): Promise<A2ATaskRecord> {
  const res = await db.query(`SELECT * FROM a2a_tasks WHERE task_id = $1`, [taskId]);
  if (!res.rowCount || res.rowCount === 0) {
    throw new AegisHttpError(404, "A2A_TASK_NOT_FOUND", `Task '${taskId}' not found`);
  }
  return rowToA2ATask(res.rows[0]);
}

export async function listA2ATasks(
  db: Pool,
  filters?: { contextId?: string; state?: string; limit?: number }
): Promise<{ tasks: A2ATaskRecord[]; totalSize: number }> {
  const conds: string[] = [];
  const params: unknown[] = [];

  if (filters?.contextId) {
    params.push(filters.contextId);
    conds.push(`context_id = $${params.length}`);
  }
  if (filters?.state) {
    params.push(filters.state);
    conds.push(`state = $${params.length}`);
  }

  const where = conds.length > 0 ? `WHERE ${conds.join(" AND ")}` : "";
  const limit = Math.min(100, Math.max(1, filters?.limit ?? 25));
  params.push(limit);

  const res = await db.query(
    `SELECT * FROM a2a_tasks ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
    params
  );

  return {
    tasks: res.rows.map(rowToA2ATask),
    totalSize: res.rows.length,
  };
}

export async function cancelA2ATask(db: Pool, taskId: string): Promise<A2ATaskRecord> {
  const existing = await getA2ATask(db, taskId);
  if (TERMINAL_STATES.has(existing.status.state)) {
    throw new AegisHttpError(
      409,
      "TASK_NOT_CANCELABLE",
      `Task '${taskId}' is already in terminal state '${existing.status.state}'`
    );
  }

  const res = await db.query(
    `UPDATE a2a_tasks
     SET state = 'TASK_STATE_CANCELED', updated_at = now()
     WHERE task_id = $1
     RETURNING *`,
    [taskId]
  );
  return rowToA2ATask(res.rows[0]);
}
