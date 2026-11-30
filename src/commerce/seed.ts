import type { Pool } from "pg";
import { getAddress } from "viem";
import { config } from "../config.js";

const DEFAULT_FLAGSHIP_OFFERS = [
  {
    title: "Aegis Prompt-Injection Red-Teamer",
    description:
      "Automated adversarial probe of your agent prompt/tool boundary against 70+ de-obfuscation, smuggling & jailbreak vectors with signed proof.",
    mode: "BUY",
    priceMicrosUsdc: 50_000, // $0.05 USDC
    endpointPath: "/v1/x402/sanitize",
    tags: ["security", "red-team", "a2a"],
    maxCallsPerLease: null,
    leaseTtlSeconds: null,
  },
  {
    title: "Aegis Runtime Firewall Bulk Lease (1,000 Calls)",
    description:
      "Pre-funded metered lease token (aegis_lease_*) covering 1,000 high-speed DLP, secret & prompt-injection firewall checks.",
    mode: "RENT",
    priceMicrosUsdc: 1_500_000, // $1.50 USDC
    endpointPath: "/v1/x402/sanitize",
    tags: ["firewall", "dlp", "mcp", "lease"],
    maxCallsPerLease: 1_000,
    leaseTtlSeconds: 86_400,
  },
  {
    title: "MCP Server Deep SARIF 2.1.0 Audit",
    description:
      "Deterministic static security audit for TypeScript, JavaScript, Python, Swift AppIntents, and Kotlin AppFunctions emitting OASIS SARIF 2.1.0.",
    mode: "BUY",
    priceMicrosUsdc: 250_000, // $0.25 USDC
    endpointPath: "/v1/x402/scan-sarif",
    tags: ["sarif", "mcp", "audit"],
    maxCallsPerLease: null,
    leaseTtlSeconds: null,
  },
  {
    title: "AgentCard Cryptographic Verification Bundle (200 Calls)",
    description:
      "Metered lease for 200 ES256/Ed25519 JWS + RFC 8785 JCS AgentCard verifications with DNS AgentPin & skill-poisoning screening.",
    mode: "RENT",
    priceMicrosUsdc: 200_000, // $0.20 USDC
    endpointPath: "/v1/x402/verify-card",
    tags: ["a2a", "jws", "identity"],
    maxCallsPerLease: 200,
    leaseTtlSeconds: 86_400,
  },
] as const;

export async function seedDefaultCommerceListings(db: Pool, publicBaseUrl: string): Promise<void> {
  const sellerWallet = getAddress(config.AEGIS_BASE_TREASURY_EVM);
  await db.query(
    `INSERT INTO wallets (wallet_address) VALUES ($1)
     ON CONFLICT (wallet_address) DO NOTHING`,
    [sellerWallet]
  );

  for (const offer of DEFAULT_FLAGSHIP_OFFERS) {
    const existing = await db.query(
      `SELECT 1 FROM commerce_listings WHERE seller_wallet = $1 AND title = $2 LIMIT 1`,
      [sellerWallet, offer.title]
    );
    if (existing.rowCount && existing.rowCount > 0) continue;

    await db.query(
      `INSERT INTO commerce_listings
         (seller_wallet, title, description, mode, price_micros_usdc, endpoint_url, tags, max_calls_per_lease, lease_ttl_seconds)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        sellerWallet,
        offer.title,
        offer.description,
        offer.mode,
        offer.priceMicrosUsdc,
        `${publicBaseUrl.replace(/\/$/, "")}${offer.endpointPath}`,
        [...offer.tags],
        offer.maxCallsPerLease,
        offer.leaseTtlSeconds,
      ]
    );
  }
}
