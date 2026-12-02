import crypto from "node:crypto";
import { getAddress, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { EIP3009_TYPES, type X402AcceptOption, type X402ChallengeBody } from "../payments/x402.js";

export interface AegisX402ClientOptions {
  baseUrl: string;
  privateKey: Hex;
  fetchImpl?: typeof fetch;
  useFreeTier?: boolean;
}

export class AegisX402Client {
  private readonly baseUrl: string;
  private readonly account: PrivateKeyAccount;
  private readonly fetchImpl: typeof fetch;
  private readonly useFreeTier: boolean;

  constructor(opts: AegisX402ClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, "");
    this.account = privateKeyToAccount(opts.privateKey);
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.useFreeTier = opts.useFreeTier ?? false;
  }

  get walletAddress(): string {
    return this.account.address;
  }

  async signChallenge(challenge: X402ChallengeBody, schemePref?: "exact" | "batched") {
    const option: X402AcceptOption =
      (schemePref ? challenge.accepts.find((a) => a.scheme === schemePref) : undefined) ?? challenge.accepts[0];
    if (!option) {
      throw new Error("NO_ACCEPTABLE_X402_OPTION");
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const validAfter = "0";
    const validBefore = String(nowSec + 600);
    const nonce = `0x${crypto.randomBytes(32).toString("hex")}` as Hex;

    const signature = await this.account.signTypedData({
      domain: {
        name: option.extra.name,
        version: option.extra.version,
        chainId: option.extra.chainId,
        verifyingContract: getAddress(option.asset),
      },
      types: EIP3009_TYPES,
      primaryType: "TransferWithAuthorization",
      message: {
        from: this.account.address,
        to: getAddress(option.payTo),
        value: BigInt(option.amount),
        validAfter: BigInt(validAfter),
        validBefore: BigInt(validBefore),
        nonce,
      },
    });

    const submitted = {
      x402Version: 2,
      ...(challenge.resource ? { resource: challenge.resource } : {}),
      accepted: option,
      payload: {
        signature,
        authorization: {
          from: this.account.address,
          to: getAddress(option.payTo),
          value: option.amount,
          validAfter,
          validBefore,
          nonce,
        },
      },
      ...(challenge.extensions ? { extensions: challenge.extensions } : {}),
    };

    return {
      submitted,
      headerValue: Buffer.from(JSON.stringify(submitted), "utf8").toString("base64"),
    };
  }

  private async postWithX402<T = unknown>(endpointPath: string, body: Record<string, unknown>): Promise<T> {
    const url = `${this.baseUrl}${endpointPath}`;
    const initialHeaders: Record<string, string> = { "Content-Type": "application/json" };
    if (this.useFreeTier && !endpointPath.startsWith("/v1/commerce")) {
      initialHeaders["X-Aegis-Wallet"] = this.account.address;
    }
    const first = await this.fetchImpl(url, {
      method: "POST",
      headers: initialHeaders,
      body: JSON.stringify(body),
    });

    if (first.status !== 402) {
      const json = (await first.json()) as T;
      if (!first.ok) {
        throw new Error(`HTTP_${first.status}: ${JSON.stringify(json)}`);
      }
      return json;
    }

    const reqHeader = first.headers.get("payment-required");
    const challenge: X402ChallengeBody = reqHeader
      ? (JSON.parse(Buffer.from(reqHeader, "base64").toString("utf8")) as X402ChallengeBody)
      : ((await first.json()) as X402ChallengeBody);

    const { headerValue } = await this.signChallenge(challenge);
    const second = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": headerValue,
      },
      body: JSON.stringify(body),
    });

    const json = (await second.json()) as T;
    if (!second.ok) {
      throw new Error(`HTTP_${second.status}: ${JSON.stringify(json)}`);
    }
    return json;
  }

  sanitize(
    payload: unknown,
    opts?: {
      tools?: Array<Record<string, unknown>>;
      webhookUrl?: string;
      mode?: "BLOCK" | "REDACT" | "AUDIT";
      preset?: "STRICT" | "BALANCED" | "REDACT" | "AUDIT";
    }
  ) {
    return this.postWithX402("/v1/x402/sanitize", { payload, ...opts });
  }

  verifyAgentCard(input: { agentCard?: Record<string, unknown>; agentCardUrl?: string; jwks?: unknown }) {
    return this.postWithX402("/v1/x402/verify-card", input);
  }

  scanCodeSarif(files: Array<{ path: string; content: string }>) {
    return this.postWithX402("/v1/x402/scan-sarif", { files });
  }

  attestReceipt(action: string, payload: unknown, outcome?: string) {
    return this.postWithX402("/v1/x402/attest-receipt", { action, payload, outcome });
  }

  async callMcpTool(name: string, args: Record<string, unknown>) {
    const rpcBody = (id: number) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
    const first = await this.fetchImpl(`${this.baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rpcBody(1),
    });

    if (first.status !== 402) {
      return first.json();
    }

    const reqHeader = first.headers.get("payment-required");
    let challenge: X402ChallengeBody;
    if (reqHeader) {
      challenge = JSON.parse(Buffer.from(reqHeader, "base64").toString("utf8")) as X402ChallengeBody;
    } else {
      const rpcErr = (await first.json()) as { error?: { data?: { x402?: X402ChallengeBody } } };
      if (!rpcErr.error?.data?.x402) throw new Error("MCP_402_MISSING_CHALLENGE");
      challenge = rpcErr.error.data.x402;
    }

    const { headerValue } = await this.signChallenge(challenge);
    const second = await this.fetchImpl(`${this.baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-SIGNATURE": headerValue,
      },
      body: rpcBody(2),
    });
    return second.json();
  }

  async discoverOffers(filters?: { mode?: "BUY" | "RENT" | "PAY_PER_CALL"; tag?: string }) {
    const qs = new URLSearchParams();
    if (filters?.mode) qs.set("mode", filters.mode);
    if (filters?.tag) qs.set("tag", filters.tag);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    const resp = await this.fetchImpl(`${this.baseUrl}/v1/commerce/directory${suffix}`);
    return resp.json();
  }

  async createListing(input: {
    title: string;
    description: string;
    mode: "BUY" | "RENT" | "PAY_PER_CALL";
    priceMicrosUsdc: number;
    endpointUrl?: string;
    tags?: string[];
    maxCallsPerLease?: number;
    leaseTtlSeconds?: number;
  }) {
    const ts = Math.floor(Date.now() / 1000);
    const msg = `aegis-x402:create-listing:${this.account.address}:${input.title}:${input.priceMicrosUsdc}:${ts}`;
    const walletSignature = await this.account.signMessage({ message: msg });
    const resp = await this.fetchImpl(`${this.baseUrl}/v1/commerce/listings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sellerWallet: this.account.address,
        ...input,
        walletSignature,
        signatureTimestamp: ts,
      }),
    });
    const json = await resp.json();
    if (!resp.ok) throw new Error(`HTTP_${resp.status}: ${JSON.stringify(json)}`);
    return json;
  }

  buyOrRent(listingId: string) {
    return this.postWithX402("/v1/commerce/orders", { listingId });
  }

  async fulfillOrder(orderId: string, fulfillmentPayload: unknown) {
    const resp = await this.fetchImpl(`${this.baseUrl}/v1/commerce/orders/${orderId}/fulfill`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sellerWallet: this.account.address,
        fulfillmentPayload,
      }),
    });
    const json = await resp.json();
    if (!resp.ok) throw new Error(`HTTP_${resp.status}: ${JSON.stringify(json)}`);
    return json;
  }

  async disputeOrder(orderId: string, reason: string) {
    const resp = await this.fetchImpl(`${this.baseUrl}/v1/commerce/orders/${orderId}/dispute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        buyerWallet: this.account.address,
        reason,
      }),
    });
    const json = await resp.json();
    if (!resp.ok) throw new Error(`HTTP_${resp.status}: ${JSON.stringify(json)}`);
    return json;
  }

  async verifyLease(leaseToken: string, sellerWallet?: string) {
    const resp = await this.fetchImpl(`${this.baseUrl}/v1/commerce/leases/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leaseToken, sellerWallet }),
    });
    const json = await resp.json();
    if (!resp.ok) throw new Error(`HTTP_${resp.status}: ${JSON.stringify(json)}`);
    return json;
  }

  async getWalletPayoutSummary(wallet = this.account.address) {
    const resp = await this.fetchImpl(`${this.baseUrl}/v1/commerce/payouts/${wallet}`);
    return resp.json();
  }
}

export function createRentalGateMiddleware(opts: {
  baseUrl: string;
  sellerWallet: string;
  fetchImpl?: typeof fetch;
}) {
  const fetchFn = opts.fetchImpl ?? fetch;
  const endpoint = `${opts.baseUrl.replace(/\/$/, "")}/v1/commerce/leases/verify`;
  return async (leaseToken: string | undefined) => {
    if (!leaseToken) {
      return { valid: false as const, error: "MISSING_LEASE_TOKEN" };
    }
    const resp = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ leaseToken, sellerWallet: opts.sellerWallet }),
    });
    const json = (await resp.json()) as Record<string, unknown>;
    return resp.ok ? { valid: true as const, ...json } : { valid: false as const, ...json };
  };
}
