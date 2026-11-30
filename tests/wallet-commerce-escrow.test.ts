import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Hex } from "viem";
import { buildAegisApp, type AegisAppContext } from "../src/app.js";
import { AegisX402Client, createRentalGateMiddleware } from "../src/sdk/aegis-x402-client.js";

const BUYER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as Hex;
const SELLER_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;

function createInjectFetch(ctx: AegisAppContext): typeof fetch {
  return async (input, init) => {
    const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const u = new URL(rawUrl);
    const headers: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          headers[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) headers[k] = v;
      } else {
        Object.assign(headers, init.headers);
      }
    }

    const res = await ctx.app.inject({
      method: (init?.method ?? "GET") as "GET" | "POST",
      url: u.pathname + u.search,
      headers,
      payload: typeof init?.body === "string" ? init.body : undefined,
    });

    return new Response(res.body, {
      status: res.statusCode,
      headers: res.headers as Record<string, string>,
    });
  };
}

describe("Wallet-Native A2A/MCP Commerce Clearinghouse & SDK", () => {
  let ctx: AegisAppContext;
  let buyer: AegisX402Client;
  let seller: AegisX402Client;
  let gate: ReturnType<typeof createRentalGateMiddleware>;

  beforeAll(async () => {
    ctx = await buildAegisApp({
      databaseUrl: "pglite://memory",
      redisUrl: "memory",
      publicBaseUrl: "http://localhost:8080",
      seedCommerce: false,
    });
    const fetchImpl = createInjectFetch(ctx);
    buyer = new AegisX402Client({ baseUrl: "http://localhost:8080", privateKey: BUYER_PK, fetchImpl });
    seller = new AegisX402Client({ baseUrl: "http://localhost:8080", privateKey: SELLER_PK, fetchImpl });
    gate = createRentalGateMiddleware({
      baseUrl: "http://localhost:8080",
      sellerWallet: seller.walletAddress,
      fetchImpl,
    });
  });

  afterAll(async () => {
    await ctx.close();
  });

  it("executes end-to-end BUY escrow (97/3 split), RENT metered leases, and DISPUTE refund", async () => {
    // 1. Seller lists a BUY skill & a RENT API lease
    const buyCreated = (await seller.createListing({
      title: "DeFi Liquidity Deep Audit Report",
      description: "Comprehensive security & slippage report on Base pools",
      mode: "BUY",
      priceMicrosUsdc: 100_000, // $0.10 USDC
      tags: ["defi", "audit"],
    })) as { listing: { listing_id: string } };

    const rentCreated = (await seller.createListing({
      title: "Alpha Signal MCP Stream (2-call lease)",
      description: "Metered access to real-time alpha agent endpoint",
      mode: "RENT",
      priceMicrosUsdc: 50_000, // $0.05 USDC
      tags: ["alpha", "mcp"],
      maxCallsPerLease: 2,
      leaseTtlSeconds: 600,
    })) as { listing: { listing_id: string } };

    // 2. Buyer discovers offers
    const dir = (await buyer.discoverOffers()) as { count: number; listings: Array<{ listing_id: string }> };
    expect(dir.count).toBe(2);

    // 3. Buyer funds BUY order via zero-signup x402
    const buyOrder = (await buyer.buyOrRent(buyCreated.listing.listing_id)) as {
      ok: boolean;
      order: { order_id: string; gross_micros_usdc: string; fee_micros_usdc: string; seller_net_micros_usdc: string };
    };
    expect(buyOrder.ok).toBe(true);
    expect(String(buyOrder.order.gross_micros_usdc)).toBe("100000");
    expect(String(buyOrder.order.fee_micros_usdc)).toBe("3000"); // 3%
    expect(String(buyOrder.order.seller_net_micros_usdc)).toBe("97000"); // 97%

    // 4. Seller fulfills BUY order & releases 97/3 split
    const fulfilled = (await seller.fulfillOrder(buyOrder.order.order_id, {
      reportSha256: "abc123",
      summary: "Pool safe",
    })) as { ok: boolean; order: { status: string } };
    expect(fulfilled.ok).toBe(true);
    expect(fulfilled.order.status).toBe("FULFILLED");

    // 5. Buyer rents RENT listing & receives metered lease token
    const rentOrder = (await buyer.buyOrRent(rentCreated.listing.listing_id)) as {
      ok: boolean;
      order: { order_id: string };
      leaseToken: string;
    };
    expect(rentOrder.leaseToken).toMatch(/^aegis_lease_/);

    // Verify 2 allowed calls succeed, 3rd fails
    const call1 = await gate(rentOrder.leaseToken);
    expect(call1.valid).toBe(true);
    expect(call1.remainingCalls).toBe(1);

    const call2 = await gate(rentOrder.leaseToken);
    expect(call2.valid).toBe(true);
    expect(call2.remainingCalls).toBe(0);

    const call3 = await gate(rentOrder.leaseToken);
    expect(call3.valid).toBe(false);
    expect(call3.error).toBe("LEASE_QUOTA_EXCEEDED");

    // Seller fulfills rent order
    await seller.fulfillOrder(rentOrder.order.order_id, { leaseProvisioned: true });

    // 6. Buyer creates another BUY order and disputes it -> 100% refund to buyer & seller trust penalized
    const disputeOrderBuy = (await buyer.buyOrRent(buyCreated.listing.listing_id)) as {
      order: { order_id: string };
    };
    const disputed = (await buyer.disputeOrder(disputeOrderBuy.order.order_id, "SLA timeout")) as {
      ok: boolean;
      refundedMicrosUsdc: string;
    };
    expect(disputed.ok).toBe(true);
    expect(disputed.refundedMicrosUsdc).toBe("100000");

    // 7. Verify payout balances, trust score, and balanced double-entry ledger
    const sellerSummary = (await seller.getWalletPayoutSummary()) as {
      profile: { trust_score: number };
      balancesMicrosUsdc: { sellerEarnedPayout: string };
    };
    // 97,000 + 48,500 = 145,500 micros
    expect(sellerSummary.balancesMicrosUsdc.sellerEarnedPayout).toBe("145500");
    expect(sellerSummary.profile.trust_score).toBe(90); // 100 -> 100 (capped) -> 90 (-10 on dispute)

    const buyerSummary = (await buyer.getWalletPayoutSummary()) as {
      balancesMicrosUsdc: { buyerRefundCredit: string };
    };
    expect(buyerSummary.balancesMicrosUsdc.buyerRefundCredit).toBe("100000");

    const metricsRes = await ctx.app.inject({ method: "GET", url: "/metrics" });
    const metrics = metricsRes.json();
    expect(metrics.doubleEntryLedgerBalanced).toBe(true);
    expect(metrics.ledgerNetSumMicros).toBe("0");
    expect(metrics.revenueMicrosUsdc.commerceFees).toBe("4500"); // 3000 + 1500
  });
});
