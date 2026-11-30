import crypto from "node:crypto";
import type { Pool } from "pg";
import { getAddress, verifyMessage, type Hex } from "viem";
import { config } from "../config.js";
import { AegisHttpError } from "../errors.js";
import type { DoubleEntryLedger, LedgerLeg } from "../ledger/double-entry.js";

export type CommerceMode = "BUY" | "RENT" | "PAY_PER_CALL";

export interface CreateListingInput {
  sellerWallet: string;
  title: string;
  description: string;
  mode: CommerceMode;
  priceMicrosUsdc: number;
  endpointUrl?: string;
  tags?: string[];
  maxCallsPerLease?: number;
  leaseTtlSeconds?: number;
  walletSignature?: Hex;
  signatureTimestamp?: number;
}

export async function createListing(db: Pool, input: CreateListingInput) {
  let sellerWallet: string;
  try {
    sellerWallet = getAddress(input.sellerWallet);
  } catch {
    throw new AegisHttpError(400, "INVALID_SELLER_WALLET");
  }

  if (input.walletSignature) {
    const ts = input.signatureTimestamp ?? 0;
    const nowSec = Math.floor(Date.now() / 1000);
    if (Math.abs(nowSec - ts) > 300) {
      throw new AegisHttpError(401, "LISTING_SIGNATURE_EXPIRED");
    }
    const msg = `aegis-x402:create-listing:${sellerWallet}:${input.title}:${input.priceMicrosUsdc}:${ts}`;
    const valid = await verifyMessage({
      address: sellerWallet as Hex,
      message: msg,
      signature: input.walletSignature,
    });
    if (!valid) {
      throw new AegisHttpError(401, "INVALID_WALLET_SIGNATURE");
    }
  } else if (config.X402_SETTLEMENT_MODE !== "sandbox") {
    throw new AegisHttpError(401, "WALLET_SIGNATURE_REQUIRED");
  }

  await db.query(
    `INSERT INTO wallets (wallet_address) VALUES ($1)
     ON CONFLICT (wallet_address) DO UPDATE SET last_seen_at = now()`,
    [sellerWallet]
  );

  const res = await db.query(
    `INSERT INTO commerce_listings
       (seller_wallet, title, description, mode, price_micros_usdc, endpoint_url, tags, max_calls_per_lease, lease_ttl_seconds)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING *`,
    [
      sellerWallet,
      input.title,
      input.description,
      input.mode,
      input.priceMicrosUsdc,
      input.endpointUrl ?? null,
      input.tags ?? [],
      input.mode === "RENT" ? input.maxCallsPerLease ?? 100 : null,
      input.mode === "RENT" ? input.leaseTtlSeconds ?? 3600 : null,
    ]
  );

  return res.rows[0];
}

export async function listDirectory(
  db: Pool,
  filters?: { mode?: CommerceMode; tag?: string; sellerWallet?: string }
) {
  const conditions = [`l.status = 'ACTIVE'`];
  const params: unknown[] = [];

  if (filters?.mode) {
    params.push(filters.mode);
    conditions.push(`l.mode = $${params.length}`);
  }
  if (filters?.sellerWallet) {
    params.push(getAddress(filters.sellerWallet));
    conditions.push(`l.seller_wallet = $${params.length}`);
  }
  if (filters?.tag) {
    params.push(filters.tag);
    conditions.push(`$${params.length} = ANY(l.tags)`);
  }

  const res = await db.query(
    `SELECT l.listing_id, l.seller_wallet, l.title, l.description, l.mode,
            l.price_micros_usdc, l.endpoint_url, l.tags, l.max_calls_per_lease,
            l.lease_ttl_seconds, l.created_at, w.trust_score AS seller_trust_score
     FROM commerce_listings l
     JOIN wallets w ON w.wallet_address = l.seller_wallet
     WHERE ${conditions.join(" AND ")}
     ORDER BY w.trust_score DESC, l.created_at DESC
     LIMIT 100`,
    params
  );

  return res.rows;
}

export async function getListingById(db: Pool, listingId: string) {
  const res = await db.query(`SELECT * FROM commerce_listings WHERE listing_id = $1 AND status = 'ACTIVE'`, [listingId]);
  if (!res.rowCount || res.rowCount === 0) {
    throw new AegisHttpError(404, "LISTING_NOT_FOUND");
  }
  return res.rows[0];
}

export async function createEscrowOrder(
  db: Pool,
  params: {
    listing: Record<string, unknown>;
    buyerWallet: string;
    x402ClaimId: string;
    grossMicrosUsdc: bigint;
  }
) {
  const feeMicros = (params.grossMicrosUsdc * BigInt(config.PLATFORM_FEE_BPS)) / 10_000n;
  const sellerNetMicros = params.grossMicrosUsdc - feeMicros;
  const mode = String(params.listing.mode) as CommerceMode;

  const orderRes = await db.query(
    `INSERT INTO commerce_orders
       (listing_id, buyer_wallet, seller_wallet, mode, gross_micros_usdc, fee_micros_usdc, seller_net_micros_usdc, status, x402_claim_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'ESCROW_HELD', $8)
     RETURNING *`,
    [
      params.listing.listing_id,
      getAddress(params.buyerWallet),
      getAddress(String(params.listing.seller_wallet)),
      mode,
      params.grossMicrosUsdc.toString(),
      feeMicros.toString(),
      sellerNetMicros.toString(),
      params.x402ClaimId,
    ]
  );

  const order = orderRes.rows[0];
  let leaseToken: string | undefined;
  let lease: Record<string, unknown> | undefined;

  if (mode === "RENT") {
    leaseToken = `aegis_lease_${crypto.randomBytes(24).toString("hex")}`;
    const tokenHash = crypto.createHash("sha256").update(leaseToken).digest("hex");
    const maxCalls = Number(params.listing.max_calls_per_lease ?? 100);
    const ttlSec = Number(params.listing.lease_ttl_seconds ?? 3600);

    const leaseRes = await db.query(
      `INSERT INTO commerce_leases
         (order_id, listing_id, buyer_wallet, seller_wallet, token_hash, max_calls, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))
       RETURNING lease_id, max_calls, used_calls, expires_at`,
      [
        order.order_id,
        params.listing.listing_id,
        order.buyer_wallet,
        order.seller_wallet,
        tokenHash,
        maxCalls,
        ttlSec,
      ]
    );
    lease = leaseRes.rows[0];
  }

  return { order, leaseToken, lease };
}

export async function fulfillOrder(
  db: Pool,
  ledger: DoubleEntryLedger,
  params: {
    orderId: string;
    sellerWallet: string;
    fulfillmentPayload?: unknown;
  }
) {
  const sellerWallet = getAddress(params.sellerWallet);
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    const ordRes = await client.query(
      `SELECT * FROM commerce_orders WHERE order_id = $1 FOR UPDATE`,
      [params.orderId]
    );
    if (!ordRes.rowCount || ordRes.rowCount === 0) {
      throw new AegisHttpError(404, "ORDER_NOT_FOUND");
    }
    const order = ordRes.rows[0];
    if (getAddress(order.seller_wallet) !== sellerWallet) {
      throw new AegisHttpError(403, "ONLY_SELLER_CAN_FULFILL_ORDER");
    }
    if (order.status !== "ESCROW_HELD") {
      throw new AegisHttpError(409, `ORDER_ALREADY_${order.status}`);
    }

    const gross = BigInt(order.gross_micros_usdc);
    const fee = BigInt(order.fee_micros_usdc);
    const sellerNet = BigInt(order.seller_net_micros_usdc);
    const sellerPayoutAccount = `seller:${sellerWallet}:payout_usdc`;

    const legs: LedgerLeg[] = [
      {
        accountId: "escrow:a2a_commerce_usdc",
        accountType: "LIABILITY",
        amountMicros: gross,
      },
      {
        accountId: sellerPayoutAccount,
        accountType: "LIABILITY",
        amountMicros: -sellerNet,
      },
    ];
    if (fee > 0n) {
      legs.push({
        accountId: "revenue:commerce_fee_usdc",
        accountType: "REVENUE",
        amountMicros: -fee,
      });
    }

    const ledgerRes = await ledger.postBalancedTransaction(client, {
      idempotencyKey: `commerce_fulfill:${params.orderId}`,
      eventType: "COMMERCE_FULFILL",
      walletAddress: sellerWallet,
      claimId: order.x402_claim_id,
      legs,
    });

    const updated = await client.query(
      `UPDATE commerce_orders
       SET status = 'FULFILLED', fulfillment_payload = $1::jsonb, settled_at = now()
       WHERE order_id = $2
       RETURNING *`,
      [JSON.stringify(params.fulfillmentPayload ?? {}), params.orderId]
    );

    await client.query(
      `UPDATE wallets
       SET total_earned_micros = total_earned_micros + $1,
           trust_score = LEAST(100, trust_score + 1),
           last_seen_at = now()
       WHERE wallet_address = $2`,
      [sellerNet.toString(), sellerWallet]
    );

    await client.query("COMMIT");
    return {
      order: updated.rows[0],
      ledgerReceiptHash: ledgerRes.receiptHashHex,
      sellerPayoutAccount,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function disputeOrder(
  db: Pool,
  ledger: DoubleEntryLedger,
  params: {
    orderId: string;
    buyerWallet: string;
    reason: string;
  }
) {
  const buyerWallet = getAddress(params.buyerWallet);
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    const ordRes = await client.query(
      `SELECT * FROM commerce_orders WHERE order_id = $1 FOR UPDATE`,
      [params.orderId]
    );
    if (!ordRes.rowCount || ordRes.rowCount === 0) {
      throw new AegisHttpError(404, "ORDER_NOT_FOUND");
    }
    const order = ordRes.rows[0];
    if (getAddress(order.buyer_wallet) !== buyerWallet) {
      throw new AegisHttpError(403, "ONLY_BUYER_CAN_DISPUTE_ORDER");
    }
    if (order.status !== "ESCROW_HELD") {
      throw new AegisHttpError(409, `CANNOT_DISPUTE_ORDER_IN_STATE_${order.status}`);
    }

    const gross = BigInt(order.gross_micros_usdc);
    const buyerCreditAccount = `wallet:${buyerWallet}:credit_usdc`;

    const ledgerRes = await ledger.postBalancedTransaction(client, {
      idempotencyKey: `commerce_refund:${params.orderId}`,
      eventType: "COMMERCE_DISPUTE_REFUND",
      walletAddress: buyerWallet,
      claimId: order.x402_claim_id,
      legs: [
        {
          accountId: "escrow:a2a_commerce_usdc",
          accountType: "LIABILITY",
          amountMicros: gross,
        },
        {
          accountId: buyerCreditAccount,
          accountType: "LIABILITY",
          amountMicros: -gross,
        },
      ],
    });

    const updated = await client.query(
      `UPDATE commerce_orders
       SET status = 'DISPUTED_REFUNDED', dispute_reason = $1, settled_at = now()
       WHERE order_id = $2
       RETURNING *`,
      [params.reason, params.orderId]
    );

    await client.query(`UPDATE commerce_leases SET revoked = TRUE WHERE order_id = $1`, [params.orderId]);
    await client.query(
      `UPDATE wallets SET trust_score = GREATEST(0, trust_score - 10) WHERE wallet_address = $1`,
      [order.seller_wallet]
    );

    await client.query("COMMIT");
    return {
      order: updated.rows[0],
      refundedMicrosUsdc: gross.toString(),
      buyerCreditAccount,
      ledgerReceiptHash: ledgerRes.receiptHashHex,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function verifyAndConsumeLease(
  db: Pool,
  params: {
    leaseToken: string;
    sellerWallet?: string;
    consumeCalls?: number;
  }
) {
  const tokenHash = crypto.createHash("sha256").update(params.leaseToken).digest("hex");
  const units = params.consumeCalls ?? 1;
  const client = await db.connect();

  try {
    await client.query("BEGIN");
    const res = await client.query(
      `SELECT * FROM commerce_leases WHERE token_hash = $1 FOR UPDATE`,
      [tokenHash]
    );
    if (!res.rowCount || res.rowCount === 0) {
      throw new AegisHttpError(404, "LEASE_TOKEN_NOT_FOUND");
    }
    const lease = res.rows[0];
    if (params.sellerWallet && getAddress(params.sellerWallet) !== getAddress(lease.seller_wallet)) {
      throw new AegisHttpError(403, "LEASE_SELLER_MISMATCH");
    }
    if (lease.revoked) {
      throw new AegisHttpError(403, "LEASE_REVOKED");
    }
    if (new Date(lease.expires_at) <= new Date()) {
      throw new AegisHttpError(403, "LEASE_EXPIRED");
    }
    if (Number(lease.used_calls) + units > Number(lease.max_calls)) {
      throw new AegisHttpError(403, "LEASE_QUOTA_EXCEEDED");
    }

    const updated = await client.query(
      `UPDATE commerce_leases
       SET used_calls = used_calls + $1
       WHERE lease_id = $2
       RETURNING lease_id, order_id, listing_id, buyer_wallet, seller_wallet, max_calls, used_calls, expires_at`,
      [units, lease.lease_id]
    );
    await client.query("COMMIT");

    const row = updated.rows[0];
    return {
      valid: true,
      leaseId: row.lease_id,
      orderId: row.order_id,
      listingId: row.listing_id,
      buyerWallet: row.buyer_wallet,
      sellerWallet: row.seller_wallet,
      maxCalls: Number(row.max_calls),
      usedCalls: Number(row.used_calls),
      remainingCalls: Number(row.max_calls) - Number(row.used_calls),
      expiresAt: row.expires_at,
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function getWalletSummary(db: Pool, ledger: DoubleEntryLedger, rawWallet: string) {
  const wallet = getAddress(rawWallet);
  const wRes = await db.query(`SELECT * FROM wallets WHERE wallet_address = $1`, [wallet]);
  const sellerPayoutMicros = await ledger.getAccountCreditBalanceMicros(`seller:${wallet}:payout_usdc`);
  const buyerRefundCreditMicros = await ledger.getAccountCreditBalanceMicros(`wallet:${wallet}:credit_usdc`);

  return {
    walletAddress: wallet,
    profile: wRes.rows[0] ?? null,
    balancesMicrosUsdc: {
      sellerEarnedPayout: sellerPayoutMicros.toString(),
      buyerRefundCredit: buyerRefundCreditMicros.toString(),
    },
  };
}
