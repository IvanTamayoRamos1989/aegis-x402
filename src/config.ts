import fs from "node:fs";
import dotenv from "dotenv";
import { z } from "zod";

if (fs.existsSync(".env.local")) {
  dotenv.config({ path: ".env.local" });
}
dotenv.config();

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(8080),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:8080"),

  DATABASE_URL: z.string().default("pglite://memory"),
  DATABASE_URL_UNPOOLED: z.string().optional(),
  NEON_BRANCH: z.string().optional(),
  REDIS_URL: z.string().default("memory"),

  X402_SETTLEMENT_MODE: z.enum(["sandbox", "facilitator", "direct_rpc"]).default("sandbox"),
  X402_FACILITATOR_URL: z.string().url().default("https://x402.org/facilitator"),
  BASE_CHAIN_ID: z.coerce.number().int().default(8453),
  BASE_RPC_URL: z.string().url().default("https://mainnet.base.org"),
  AEGIS_BASE_TREASURY_EVM: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/)
    .default("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"),
  AEGIS_GATEWAY_TREASURY_EVM: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/)
    .default("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"),
  ENABLE_POLYGON_X402: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  AEGIS_POLYGON_TREASURY_EVM: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/)
    .optional(),
  AEGIS_CONTACT_EMAIL: z.string().email().default("contact@ecosystemservicesworld.com"),
  BASE_RELAYER_PRIVATE_KEY: z.string().optional(),

  PLATFORM_FEE_BPS: z.coerce.number().int().min(0).max(2000).default(300),
  WALLET_MAX_RPM: z.coerce.number().int().positive().default(600),
  HOURLY_SPEND_CAP_MICROS_USD: z.coerce.number().int().positive().default(250_000_000),
  FREE_TIER_DAILY_CALLS: z.coerce.number().int().min(0).default(100),
  AEGIS_ADMIN_TOKEN: z.string().optional(),
  SEED_COMMERCE_DIRECTORY: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  AEGIS_ES256_KID: z.string().default("aegis-x402-es256-1"),
  AEGIS_ES256_PRIVATE_KEY_B64: z.string().optional(),
  AEGIS_ED25519_PRIVATE_KEY_B64: z.string().optional(),
});

export const config = EnvSchema.parse(process.env);

export const ESW_ORGANIZATION = "Ecosystem Services World";
export const ESW_PRODUCT_CODE = "ESW-P000001";
export const ESW_PRODUCT_PUBLIC_NAME = "ESW-P000001 · Seguridad para agentes";
export const ESW_CATALOG_VERSION = "1.1.0";

export const BASE_USDC_ADDRESS =
  config.BASE_CHAIN_ID === 84532
    ? "0x036CbD53842c5426634e7929541eC2318f3dCF7e"
    : "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

export const POLYGON_CHAIN_ID = 137;
export const POLYGON_USDC_ADDRESS = "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359";

export const X402_EXT_URI = "https://github.com/google-agentic-commerce/a2a-x402/v0.2";

export interface SkillSpec {
  id: string;
  name: string;
  description: string;
  priceMicrosUsdc: number;
  priceUsdLabel: string;
  endpointPath: string;
}

export const SKILL_CATALOG: Record<string, SkillSpec> = {
  sanitize_payload: {
    id: "sanitize_payload",
    name: "Zero-Signup Payload & MCP Tool Firewall",
    description:
      "Multi-layer de-obfuscation, DLP (Luhn PAN, Mod-97 IBAN, secrets, PII), prompt-injection, shell/SQLi/SSRF, and MCP tool-poisoning inspection & redaction.",
    priceMicrosUsdc: 2_000, // $0.002
    priceUsdLabel: "$0.002",
    endpointPath: "/v1/x402/sanitize",
  },
  verify_agent_card: {
    id: "verify_agent_card",
    name: "Cryptographic A2A AgentCard Verifier",
    description:
      "Verifies ES256/Ed25519 detached JWS signatures over RFC 8785 JCS canonicalized AgentCards, checks DNS AgentPin & scans skill metadata for poisoning.",
    priceMicrosUsdc: 2_000, // $0.002
    priceUsdLabel: "$0.002",
    endpointPath: "/v1/x402/verify-card",
  },
  scan_code_sarif: {
    id: "scan_code_sarif",
    name: "Static Agent & MCP SARIF 2.1.0 Security Scanner",
    description:
      "Deterministic static scanner for MCP servers, TS/JS/Python agents, iOS AppIntents, and Android AppFunctions emitting OASIS SARIF 2.1.0.",
    priceMicrosUsdc: 250_000, // $0.25
    priceUsdLabel: "$0.25",
    endpointPath: "/v1/x402/scan-sarif",
  },
  attest_receipt: {
    id: "attest_receipt",
    name: "Signed Ed25519 Action Attestation Receipt",
    description:
      "Issues a tamper-evident Ed25519 cryptographic attestation over an agent payload SHA-256 digest and inspection outcome.",
    priceMicrosUsdc: 3_000, // $0.003
    priceUsdLabel: "$0.003",
    endpointPath: "/v1/x402/attest-receipt",
  },
  delegate_verified_task: {
    id: "delegate_verified_task",
    name: "Verified Opaque A2A Cross-Agent Task Relay",
    description:
      "Discovers & verifies an external peer's ES256/Ed25519 AgentCard, sanitizes outbound/inbound payloads, and collaborates directly over A2A v1.0 HTTP+JSON without tool-wrapping.",
    priceMicrosUsdc: 5_000, // $0.005
    priceUsdLabel: "$0.005",
    endpointPath: "/v1/x402/delegate-task",
  },
};
