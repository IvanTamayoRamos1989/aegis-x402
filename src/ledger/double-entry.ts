import crypto from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { canonicalizeJcs } from "../crypto/jcs-jws.js";

export interface LedgerLeg {
  accountId: string;
  accountType?: "ASSET" | "LIABILITY" | "REVENUE" | "EXPENSE" | "EQUITY";
  allowNegative?: boolean;
  amountMicros: bigint; // +Debit / -Credit; sum must equal 0
}

export class DoubleEntryLedger {
  constructor(private readonly db: Pool) {}

  async ensureAccount(
    client: PoolClient,
    accountId: string,
    accountType: "ASSET" | "LIABILITY" | "REVENUE" | "EXPENSE" | "EQUITY" = "LIABILITY",
    allowNegative = false
  ): Promise<void> {
    await client.query(
      `INSERT INTO ledger_accounts (account_id, account_type, currency, allow_negative)
       VALUES ($1, $2, 'USDC', $3)
       ON CONFLICT (account_id) DO NOTHING`,
      [accountId, accountType, allowNegative]
    );
  }

  /**
   * Posts a balanced double-entry ledger transaction chained with SHA-256 over the global chain head.
   */
  async postBalancedTransaction(
    client: PoolClient,
    params: {
      idempotencyKey: string;
      eventType: string;
      walletAddress?: string;
      claimId?: string;
      legs: LedgerLeg[];
    }
  ): Promise<{ txId: string; seq: number; receiptHashHex: string }> {
    const existing = await client.query(
      `SELECT tx_id, seq, encode(receipt_hash, 'hex') AS hash_hex
       FROM ledger_transactions WHERE idempotency_key = $1`,
      [params.idempotencyKey]
    );
    if (existing.rowCount && existing.rowCount > 0) {
      return {
        txId: existing.rows[0].tx_id,
        seq: Number(existing.rows[0].seq),
        receiptHashHex: existing.rows[0].hash_hex,
      };
    }

    let sum = 0n;
    for (const leg of params.legs) sum += leg.amountMicros;
    if (sum !== 0n) {
      throw new Error(`LEDGER_UNBALANCED_PRECHECK_${sum.toString()}`);
    }

    for (const leg of params.legs) {
      await this.ensureAccount(
        client,
        leg.accountId,
        leg.accountType ?? "LIABILITY",
        leg.allowNegative ?? false
      );
    }

    const headRes = await client.query(
      `SELECT last_seq, last_hash FROM ledger_chain_head WHERE singleton = TRUE FOR UPDATE`
    );
    const nextSeq = Number(headRes.rows[0].last_seq) + 1;
    const rawPrev = headRes.rows[0].last_hash;
    const prevHash: Buffer = Buffer.isBuffer(rawPrev) ? rawPrev : Buffer.from(rawPrev);

    const hashPayload = canonicalizeJcs({
      seq: nextSeq,
      idempotencyKey: params.idempotencyKey,
      eventType: params.eventType,
      walletAddress: params.walletAddress ?? null,
      claimId: params.claimId ?? null,
      prevHashHex: prevHash.toString("hex"),
      legs: params.legs.map((l) => ({ a: l.accountId, m: l.amountMicros.toString() })),
    });
    const receiptHash = crypto.createHash("sha256").update(hashPayload, "utf8").digest();

    const txInsert = await client.query(
      `INSERT INTO ledger_transactions
         (seq, idempotency_key, event_type, wallet_address, claim_id, prev_hash, receipt_hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING tx_id`,
      [
        nextSeq,
        params.idempotencyKey,
        params.eventType,
        params.walletAddress ?? null,
        params.claimId ?? null,
        prevHash,
        receiptHash,
      ]
    );
    const txId: string = txInsert.rows[0].tx_id;

    for (const leg of params.legs) {
      if (leg.amountMicros === 0n) continue;
      await client.query(
        `INSERT INTO ledger_entries (tx_id, account_id, amount_micros) VALUES ($1, $2, $3)`,
        [txId, leg.accountId, leg.amountMicros.toString()]
      );
    }

    await client.query(
      `UPDATE ledger_chain_head SET last_seq = $1, last_hash = $2 WHERE singleton = TRUE`,
      [nextSeq, receiptHash]
    );

    return { txId, seq: nextSeq, receiptHashHex: receiptHash.toString("hex") };
  }

  async getAccountCreditBalanceMicros(accountId: string): Promise<bigint> {
    const { rows } = await this.db.query(
      `SELECT COALESCE(-SUM(amount_micros), 0) AS bal FROM ledger_entries WHERE account_id = $1`,
      [accountId]
    );
    return BigInt(rows[0].bal);
  }

  async verifyGlobalBalance(): Promise<{ balanced: boolean; netSumMicros: string }> {
    const { rows } = await this.db.query(
      `SELECT COALESCE(SUM(amount_micros), 0) AS net_sum FROM ledger_entries`
    );
    const netSum = BigInt(rows[0].net_sum);
    return { balanced: netSum === 0n, netSumMicros: netSum.toString() };
  }
}
