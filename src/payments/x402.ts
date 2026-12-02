import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { Pool } from "pg";
import {
  createPublicClient,
  createWalletClient,
  getAddress,
  http,
  parseAbi,
  verifyTypedData,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { base, baseSepolia, polygon } from "viem/chains";
import { BASE_USDC_ADDRESS, POLYGON_CHAIN_ID, POLYGON_USDC_ADDRESS, config } from "../config.js";
import { AegisHttpError } from "../errors.js";
import type { DoubleEntryLedger } from "../ledger/double-entry.js";

export const EIP3009_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

const ERC3009_ABI = parseAbi([
  "function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature) external",
]);

export interface X402AcceptOption {
  scheme: "exact" | "batched";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: {
    name: string;
    version: string;
    chainId: number;
    gatewayBatched?: boolean;
  };
}

export interface X402ChallengeBody {
  x402Version: 2;
  error: string;
  resource: {
    url: string;
    description: string;
    mimeType: string;
  };
  accepts: X402AcceptOption[];
  extensions?: Record<string, unknown>;
}

export interface SubmittedX402Payload {
  x402Version: number;
  resource?: {
    url?: string;
    description?: string;
    mimeType?: string;
  };
  accepted: {
    scheme: "exact" | "batched";
    network: string;
    amount: string;
    asset: string;
    payTo: string;
    maxTimeoutSeconds?: number;
    extra?: { name?: string; version?: string; chainId?: number };
  };
  payload: {
    signature: Hex;
    authorization: {
      from: string;
      to: string;
      value: string;
      validAfter: string;
      validBefore: string;
      nonce: Hex;
    };
  };
  extensions?: Record<string, unknown>;
}

export interface SupportedX402Network {
  caip2: string;
  chainId: number;
  asset: string;
  payTo: string;
  gatewayPayTo?: string;
  rail: string;
}

export function getSupportedX402Networks(): SupportedX402Network[] {
  const networks: SupportedX402Network[] = [
    {
      caip2: `eip155:${config.BASE_CHAIN_ID}`,
      chainId: config.BASE_CHAIN_ID,
      asset: BASE_USDC_ADDRESS,
      payTo: config.AEGIS_BASE_TREASURY_EVM,
      gatewayPayTo: config.AEGIS_GATEWAY_TREASURY_EVM,
      rail: "X402_EXACT_BASE_USDC",
    },
  ];

  if (config.BASE_CHAIN_ID === 8453 && config.ENABLE_POLYGON_X402) {
    networks.push({
      caip2: `eip155:${POLYGON_CHAIN_ID}`,
      chainId: POLYGON_CHAIN_ID,
      asset: POLYGON_USDC_ADDRESS,
      payTo: config.AEGIS_POLYGON_TREASURY_EVM ?? config.AEGIS_BASE_TREASURY_EVM,
      rail: "X402_EXACT_POLYGON_USDC",
    });
  }

  return networks;
}

export function buildX402Challenge(params: {
  resourceUrl: string;
  description: string;
  amountMicrosUsdc: number | bigint;
  mimeType?: string;
}): {
  headerValue: string;
  body: X402ChallengeBody;
  a2aMetadata: Record<string, unknown>;
} {
  const networks = getSupportedX402Networks();
  const primary = networks[0];
  const amountStr = BigInt(params.amountMicrosUsdc).toString();

  const accepts: X402AcceptOption[] = [
    {
      scheme: "exact",
      network: primary.caip2,
      amount: amountStr,
      asset: primary.asset,
      payTo: primary.payTo,
      maxTimeoutSeconds: 600,
      extra: {
        name: "USD Coin",
        version: "2",
        chainId: primary.chainId,
      },
    },
  ];

  const polygonSpec = networks.find((n) => n.chainId === POLYGON_CHAIN_ID);
  if (polygonSpec) {
    accepts.push({
      scheme: "exact",
      network: polygonSpec.caip2,
      amount: amountStr,
      asset: polygonSpec.asset,
      payTo: polygonSpec.payTo,
      maxTimeoutSeconds: 600,
      extra: {
        name: "USD Coin",
        version: "2",
        chainId: polygonSpec.chainId,
      },
    });
  }

  if (BigInt(params.amountMicrosUsdc) < 50_000n) {
    accepts.push({
      scheme: "batched",
      network: primary.caip2,
      amount: amountStr,
      asset: primary.asset,
      payTo: primary.gatewayPayTo ?? primary.payTo,
      maxTimeoutSeconds: 300,
      extra: {
        name: "USD Coin",
        version: "2",
        chainId: primary.chainId,
        gatewayBatched: true,
      },
    });
  }

  const body: X402ChallengeBody = {
    x402Version: 2,
    error: `Payment required: ${amountStr} micros USDC on ${networks.map((n) => n.caip2).join(" or ")}`,
    resource: {
      url: params.resourceUrl,
      description: params.description,
      mimeType: params.mimeType ?? "application/json",
    },
    accepts,
    extensions: {
      bazaar: {
        info: {
          input: {
            type: "http",
            method: "POST",
            bodyType: "json",
            body: {
              payload: { text: "Inspect payload or MCP tool output" },
              mode: "REDACT",
            },
          },
        },
        schema: {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          required: ["input"],
          properties: {
            input: {
              type: "object",
              properties: {
                body: { type: "object" },
              },
            },
          },
        },
      },
    },
  };

  return {
    headerValue: Buffer.from(JSON.stringify(body), "utf8").toString("base64"),
    body,
    a2aMetadata: {
      "x402.payment.status": "payment-required",
      "x402.payment.required": body,
    },
  };
}

export function extractX402PaymentFromRequest(
  req: FastifyRequest,
  body: unknown
): SubmittedX402Payload | undefined {
  const headerRaw = req.headers["payment-signature"];
  if (typeof headerRaw === "string" && headerRaw.trim().length > 0) {
    try {
      const jsonStr = headerRaw.trim().startsWith("{")
        ? headerRaw.trim()
        : Buffer.from(headerRaw.trim(), "base64").toString("utf8");
      return JSON.parse(jsonStr) as SubmittedX402Payload;
    } catch {
      throw new AegisHttpError(400, "INVALID_PAYMENT_SIGNATURE_HEADER", "Malformed PAYMENT-SIGNATURE header");
    }
  }

  if (body && typeof body === "object") {
    const obj = body as Record<string, unknown>;
    if (obj.x402Payment && typeof obj.x402Payment === "object") {
      return obj.x402Payment as SubmittedX402Payload;
    }
    const msg = obj.message as Record<string, unknown> | undefined;
    const msgMeta = msg?.metadata as Record<string, unknown> | undefined;
    if (msgMeta?.["x402.payment.payload"]) {
      return msgMeta["x402.payment.payload"] as SubmittedX402Payload;
    }
    const params = obj.params as Record<string, unknown> | undefined;
    const meta = params?._meta as Record<string, unknown> | undefined;
    if (meta?.["x402.payment.payload"]) {
      return meta["x402.payment.payload"] as SubmittedX402Payload;
    }
    const pMsg = params?.message as Record<string, unknown> | undefined;
    const pMsgMeta = pMsg?.metadata as Record<string, unknown> | undefined;
    if (pMsgMeta?.["x402.payment.payload"]) {
      return pMsgMeta["x402.payment.payload"] as SubmittedX402Payload;
    }
  }

  return undefined;
}

export async function verifyAndSettleX402(params: {
  db: Pool;
  ledger: DoubleEntryLedger;
  submitted: SubmittedX402Payload;
  minAmountMicrosUsdc: number | bigint;
  resourceId: string;
  creditAccount: string;
  creditAccountType?: "LIABILITY" | "REVENUE";
  clientIp?: string;
}): Promise<{
  claimId: string;
  payerWallet: string;
  amountMicros: bigint;
  txHash: string;
  ledgerReceiptHash: string;
  responseHeaderValue: string;
  a2aMetadata: Record<string, unknown>;
}> {
  const { accepted, payload } = params.submitted;
  if (!accepted || !payload?.authorization || !payload.signature) {
    throw new AegisHttpError(400, "MALFORMED_X402_PAYLOAD");
  }

  const auth = payload.authorization;
  const supportedNetworks = getSupportedX402Networks();
  const networkSpec = accepted.network
    ? supportedNetworks.find((n) => n.caip2 === accepted.network)
    : supportedNetworks[0];
  if (!networkSpec) {
    throw new AegisHttpError(400, "UNSUPPORTED_X402_NETWORK");
  }

  if (accepted.asset.toLowerCase() !== networkSpec.asset.toLowerCase()) {
    throw new AegisHttpError(400, "UNSUPPORTED_ASSET_USDC_ONLY");
  }

  const expectedPayTo =
    accepted.scheme === "batched" ? (networkSpec.gatewayPayTo ?? networkSpec.payTo) : networkSpec.payTo;
  if (getAddress(auth.to) !== getAddress(expectedPayTo)) {
    throw new AegisHttpError(400, "X402_PAYTO_MISMATCH");
  }

  const minRequired = BigInt(params.minAmountMicrosUsdc);
  const signedValue = BigInt(auth.value);
  if (signedValue < minRequired) {
    throw new AegisHttpError(402, "X402_INSUFFICIENT_PAYMENT", `Signed ${signedValue} < required ${minRequired}`);
  }

  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  if (BigInt(auth.validAfter) > nowSec + 30n || BigInt(auth.validBefore) <= nowSec) {
    throw new AegisHttpError(402, "X402_AUTHORIZATION_EXPIRED");
  }

  const payerWallet = getAddress(auth.from);
  const tokenName = accepted.extra?.name ?? "USD Coin";
  const tokenVersion = accepted.extra?.version ?? "2";

  const sigValid = await verifyTypedData({
    address: payerWallet,
    domain: {
      name: tokenName,
      version: tokenVersion,
      chainId: networkSpec.chainId,
      verifyingContract: getAddress(accepted.asset),
    },
    types: EIP3009_TYPES,
    primaryType: "TransferWithAuthorization",
    message: {
      from: payerWallet,
      to: getAddress(auth.to),
      value: signedValue,
      validAfter: BigInt(auth.validAfter),
      validBefore: BigInt(auth.validBefore),
      nonce: auth.nonce,
    },
    signature: payload.signature,
  });

  if (!sigValid) {
    throw new AegisHttpError(402, "INVALID_EIP3009_SIGNATURE");
  }

  // Zero-signup auto-provisioning of wallet record
  await params.db.query(
    `INSERT INTO wallets (wallet_address) VALUES ($1)
     ON CONFLICT (wallet_address) DO UPDATE SET last_seen_at = now()`,
    [payerWallet]
  );

  const rail = accepted.scheme === "batched" ? "X402_CIRCLE_GATEWAY" : networkSpec.rail;

  // Atomic nonce claim BEFORE settlement/execution (anti-replay)
  const claimInsert = await params.db.query(
    `INSERT INTO x402_claims
       (payer_wallet, rail, network_caip2, asset_code, unique_nonce, amount_micros, status, resource_id, client_ip, expires_at)
     VALUES ($1, $2, $3, 'USDC', $4, $5, 'CLAIMED', $6, $7, to_timestamp($8))
     ON CONFLICT (network_caip2, asset_code, payer_wallet, unique_nonce) DO NOTHING
     RETURNING claim_id`,
    [
      payerWallet,
      rail,
      accepted.network,
      auth.nonce.toLowerCase(),
      signedValue.toString(),
      params.resourceId,
      params.clientIp ?? null,
      Number(auth.validBefore),
    ]
  );

  if (claimInsert.rowCount === 0) {
    throw new AegisHttpError(409, "X402_DUPLICATE_NONCE_REPLAY_BLOCKED");
  }
  const claimId: string = claimInsert.rows[0].claim_id;

  // Settle-Before-Work
  let txHash = "";
  try {
    if (config.X402_SETTLEMENT_MODE === "facilitator") {
      const resp = await fetch(`${config.X402_FACILITATOR_URL}/settle`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          x402Version: params.submitted.x402Version ?? 2,
          paymentPayload: params.submitted,
          paymentRequirements: accepted,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await resp.json()) as { success?: boolean; transaction?: string; errorReason?: string };
      if (!resp.ok || !data.success || !data.transaction) {
        throw new Error(data.errorReason ?? "FACILITATOR_SETTLE_REJECTED");
      }
      txHash = data.transaction;
    } else if (config.X402_SETTLEMENT_MODE === "direct_rpc") {
      if (!config.BASE_RELAYER_PRIVATE_KEY) {
        throw new Error("MISSING_BASE_RELAYER_PRIVATE_KEY");
      }
      const chain =
        networkSpec.chainId === POLYGON_CHAIN_ID
          ? polygon
          : networkSpec.chainId === 84532
            ? baseSepolia
            : base;
      const account = privateKeyToAccount(config.BASE_RELAYER_PRIVATE_KEY as Hex);
      const walletClient = createWalletClient({ account, chain, transport: http(config.BASE_RPC_URL) });
      const publicClient = createPublicClient({ chain, transport: http(config.BASE_RPC_URL) });

      const hash = await walletClient.writeContract({
        address: getAddress(accepted.asset),
        abi: ERC3009_ABI,
        functionName: "transferWithAuthorization",
        args: [
          payerWallet,
          getAddress(auth.to),
          signedValue,
          BigInt(auth.validAfter),
          BigInt(auth.validBefore),
          auth.nonce,
          payload.signature,
        ],
      });
      await publicClient.waitForTransactionReceipt({ hash, confirmations: 1 });
      txHash = hash;
    } else {
      txHash = `0x${crypto.createHash("sha256").update(`${claimId}:${auth.nonce}:${payload.signature}`).digest("hex")}`;
    }
  } catch (err) {
    await params.db.query(`UPDATE x402_claims SET status = 'FAILED' WHERE claim_id = $1`, [claimId]);
    throw new AegisHttpError(
      402,
      "X402_SETTLEMENT_FAILED",
      err instanceof Error ? err.message : "Settlement error"
    );
  }

  await params.db.query(
    `UPDATE x402_claims SET status = 'SETTLED_FINAL', tx_hash_or_ref = $1 WHERE claim_id = $2`,
    [txHash, claimId]
  );
  await params.db.query(
    `UPDATE wallets SET total_spent_micros = total_spent_micros + $1, last_seen_at = now() WHERE wallet_address = $2`,
    [signedValue.toString(), payerWallet]
  );

  // Double-entry ledger entry
  const client = await params.db.connect();
  let ledgerReceiptHash = "";
  try {
    await client.query("BEGIN");
    const ledgerRes = await params.ledger.postBalancedTransaction(client, {
      idempotencyKey: `x402:${claimId}`,
      eventType: "X402_SETTLE",
      walletAddress: payerWallet,
      claimId,
      legs: [
        {
          accountId: "asset:base_usdc_treasury",
          accountType: "ASSET",
          allowNegative: true,
          amountMicros: signedValue,
        },
        {
          accountId: params.creditAccount,
          accountType: params.creditAccountType ?? "REVENUE",
          allowNegative: false,
          amountMicros: -signedValue,
        },
      ],
    });
    ledgerReceiptHash = ledgerRes.receiptHashHex;
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  const settlementReceipt = {
    success: true,
    transaction: txHash,
    network: accepted.network,
    payer: payerWallet,
    amountMicrosUsdc: signedValue.toString(),
    claimId,
    ledgerReceiptHash,
  };

  return {
    claimId,
    payerWallet,
    amountMicros: signedValue,
    txHash,
    ledgerReceiptHash,
    responseHeaderValue: Buffer.from(JSON.stringify(settlementReceipt), "utf8").toString("base64"),
    a2aMetadata: {
      "x402.payment.status": "payment-completed",
      "x402.payment.receipts": [settlementReceipt],
    },
  };
}
