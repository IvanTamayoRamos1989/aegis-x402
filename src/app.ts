import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "@fastify/cors";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { getAddress, type Hex } from "viem";
import { z } from "zod";
import { cancelA2ATask, createOrUpdateA2ATask, getA2ATask, listA2ATasks } from "./a2a/tasks.js";
import {
  createEscrowOrder,
  createListing,
  disputeOrder,
  fulfillOrder,
  getListingById,
  getWalletSummary,
  listDirectory,
  verifyAndConsumeLease,
  type CommerceMode,
} from "./commerce/engine.js";
import { seedDefaultCommerceListings } from "./commerce/seed.js";
import {
  BASE_USDC_ADDRESS,
  ESW_CATALOG_VERSION,
  ESW_ORGANIZATION,
  ESW_PRODUCT_CODE,
  ESW_PRODUCT_PUBLIC_NAME,
  SKILL_CATALOG,
  X402_EXT_URI,
  config,
} from "./config.js";
import { keyring } from "./crypto/jcs-jws.js";
import { createDatabasePool, createRedisClient, type RedisLike } from "./db/runtime.js";
import { AegisHttpError } from "./errors.js";
import { submitAgentFeedback } from "./feedback/engine.js";
import { DoubleEntryLedger } from "./ledger/double-entry.js";
import { buildX402Challenge, extractX402PaymentFromRequest, verifyAndSettleX402 } from "./payments/x402.js";
import { enforceWalletRateLimit } from "./security/guards.js";
import {
  runAttestReceipt,
  runDelegateVerifiedTask,
  runSanitizePayload,
  runScanCodeSarif,
  runVerifyAgentCard,
} from "./skills/engine.js";
import {
  getMcpTrustRecord,
  getWalletTrustScore,
  renderTrustBadgeSvg,
  seedTrustRegistryFromLeaderboard,
} from "./trust/registry.js";
import { renderBusinessDashboardHtml } from "./ui/dashboard.js";
import { loadDocMarkdown, renderDocsHtml } from "./ui/docs.js";
import { renderAgentLandingHtml } from "./ui/landing.js";

export interface AegisAppContext {
  app: FastifyInstance;
  db: Pool;
  redis: RedisLike;
  ledger: DoubleEntryLedger;
  close: () => Promise<void>;
}

const CreateListingSchema = z.object({
  sellerWallet: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
  title: z.string().min(3).max(140),
  description: z.string().min(5).max(2000),
  mode: z.enum(["BUY", "RENT", "PAY_PER_CALL"]),
  priceMicrosUsdc: z.coerce.number().int().positive(),
  endpointUrl: z.string().url().optional(),
  tags: z.array(z.string().max(40)).max(12).optional(),
  maxCallsPerLease: z.coerce.number().int().positive().max(1_000_000).optional(),
  leaseTtlSeconds: z.coerce.number().int().min(60).max(365 * 86_400).optional(),
  walletSignature: z.string().regex(/^0x[a-fA-F0-9]+$/).optional(),
  signatureTimestamp: z.coerce.number().int().optional(),
});

const FREE_TIER_ELIGIBLE_SKILLS = new Set<keyof typeof SKILL_CATALOG>(["sanitize_payload", "verify_agent_card"]);

async function runSkillById(params: {
  skillId: keyof typeof SKILL_CATALOG;
  body: Record<string, unknown>;
  payerWallet: string;
}): Promise<Record<string, unknown>> {
  switch (params.skillId) {
    case "sanitize_payload":
      return (await runSanitizePayload(params.body)) as unknown as Record<string, unknown>;
    case "verify_agent_card":
      return (await runVerifyAgentCard(params.body)) as unknown as Record<string, unknown>;
    case "scan_code_sarif":
      return (await runScanCodeSarif({
        files: (params.body.files as Array<{ path: string; content: string }>) ?? [],
      })) as unknown as Record<string, unknown>;
    case "attest_receipt":
      return runAttestReceipt({
        payerWallet: params.payerWallet,
        action: String(params.body.action ?? "AGENT_ACTION"),
        payload: params.body.payload ?? params.body,
        outcome: typeof params.body.outcome === "string" ? params.body.outcome : undefined,
      }) as unknown as Record<string, unknown>;
    case "delegate_verified_task":
      return (await runDelegateVerifiedTask(params.body)) as unknown as Record<string, unknown>;
    default:
      throw new AegisHttpError(400, `UNKNOWN_SKILL_${params.skillId}`);
  }
}

async function tryConsumeFreeTier(params: {
  redis: RedisLike;
  req: FastifyRequest;
  skillId: keyof typeof SKILL_CATALOG;
  body: Record<string, unknown>;
  dailyLimit: number;
}): Promise<{ granted: boolean; payerWallet: string; remaining: number }> {
  if (params.dailyLimit <= 0 || !FREE_TIER_ELIGIBLE_SKILLS.has(params.skillId)) {
    return { granted: false, payerWallet: "", remaining: 0 };
  }

  const rawHeaderWallet = params.req.headers["x-aegis-wallet"];
  let walletAddress: string | null = null;
  if (typeof rawHeaderWallet === "string" && rawHeaderWallet.trim().length > 0) {
    try {
      walletAddress = getAddress(rawHeaderWallet.trim());
    } catch {
      throw new AegisHttpError(400, "INVALID_X_AEGIS_WALLET");
    }
  }

  if (!walletAddress && params.body.freeTier !== true) {
    return { granted: false, payerWallet: "", remaining: 0 };
  }

  const actorKey = walletAddress ? walletAddress.toLowerCase() : `ip:${params.req.ip}`;
  const dayKey = new Date().toISOString().slice(0, 10);
  const redisKey = `ft:${dayKey}:${actorKey}`;
  const tx = params.redis.multi();
  tx.incr(redisKey);
  tx.expire(redisKey, 86_400);
  const res = await tx.exec();
  const count = Number(res?.[0]?.[1] ?? 0);

  if (count > params.dailyLimit) {
    return {
      granted: false,
      payerWallet: walletAddress ?? "0x0000000000000000000000000000000000000000",
      remaining: 0,
    };
  }

  return {
    granted: true,
    payerWallet: walletAddress ?? "0x0000000000000000000000000000000000000000",
    remaining: Math.max(0, params.dailyLimit - count),
  };
}

async function executePaidSkill(params: {
  db: Pool;
  redis: RedisLike;
  ledger: DoubleEntryLedger;
  req: FastifyRequest;
  reply: FastifyReply;
  skillId: keyof typeof SKILL_CATALOG;
  body: Record<string, unknown>;
  resourceUrl: string;
  freeTierDailyCalls: number;
}) {
  const spec = SKILL_CATALOG[params.skillId];
  const submitted = extractX402PaymentFromRequest(params.req, params.req.body ?? params.body);

  let payerWallet = "";
  let ledgerReceiptHash: string | null = null;
  let settlement: Awaited<ReturnType<typeof verifyAndSettleX402>> | undefined;
  let freeRemaining: number | undefined;
  let billingMode: "x402" | "free-tier" = "x402";

  if (!submitted) {
    const freeAttempt = await tryConsumeFreeTier({
      redis: params.redis,
      req: params.req,
      skillId: params.skillId,
      body: params.body,
      dailyLimit: params.freeTierDailyCalls,
    });

    if (!freeAttempt.granted) {
      const challenge = buildX402Challenge({
        resourceUrl: params.resourceUrl,
        description: spec.description,
        amountMicrosUsdc: spec.priceMicrosUsdc,
      });
      params.reply.header("PAYMENT-REQUIRED", challenge.headerValue);
      return { paid: false as const, challenge };
    }

    payerWallet = freeAttempt.payerWallet;
    freeRemaining = freeAttempt.remaining;
    billingMode = "free-tier";
    await enforceWalletRateLimit(params.redis, payerWallet.toLowerCase(), 0);
    await params.db.query(
      `INSERT INTO wallets (wallet_address) VALUES ($1)
       ON CONFLICT (wallet_address) DO UPDATE SET last_seen_at = now()`,
      [payerWallet]
    );
    params.reply.header("X-Aegis-Billing-Mode", "free-tier");
    params.reply.header("X-Aegis-Free-Remaining", String(freeRemaining));
  } else {
    await enforceWalletRateLimit(
      params.redis,
      submitted.payload.authorization.from.toLowerCase(),
      spec.priceMicrosUsdc
    );

    settlement = await verifyAndSettleX402({
      db: params.db,
      ledger: params.ledger,
      submitted,
      minAmountMicrosUsdc: spec.priceMicrosUsdc,
      resourceId: `skill:${spec.id}`,
      creditAccount: "revenue:x402_skills_usdc",
      creditAccountType: "REVENUE",
      clientIp: params.req.ip,
    });
    payerWallet = settlement.payerWallet;
    ledgerReceiptHash = settlement.ledgerReceiptHash;
    params.reply.header("PAYMENT-RESPONSE", settlement.responseHeaderValue);
    params.reply.header("X-Aegis-Billing-Mode", "x402");
  }

  const result = await runSkillById({
    skillId: params.skillId,
    body: params.body,
    payerWallet,
  });

  const payloadSha256 = crypto
    .createHash("sha256")
    .update(JSON.stringify(params.body ?? {}))
    .digest("hex");
  const decision = String(
    (result as { decision?: string; verdict?: string }).decision ??
      (result as { verdict?: string }).verdict ??
      "COMPLETED"
  );
  const receiptSignature = keyring.signReceiptEd25519({
    skillId: spec.id,
    payerWallet,
    payloadSha256,
    decision,
    ledgerReceiptHash: ledgerReceiptHash ?? billingMode,
  });

  const receiptRow = await params.db.query(
    `INSERT INTO audit_receipts
       (payer_wallet, skill_id, payload_sha256, decision, signature_b64, ledger_receipt_hash)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING receipt_id, created_at`,
    [payerWallet, spec.id, payloadSha256, decision, receiptSignature, ledgerReceiptHash]
  );

  return {
    paid: true as const,
    billingMode,
    freeRemaining,
    settlement,
    result,
    auditReceipt: {
      receiptId: receiptRow.rows[0].receipt_id,
      skillId: spec.id,
      payerWallet,
      payloadSha256,
      decision,
      ed25519Signature: receiptSignature,
      ledgerReceiptHash,
      createdAt: receiptRow.rows[0].created_at,
    },
  };
}

function loadLeaderboardData(): Record<string, unknown> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../data/mcp-security-leaderboard.json"),
    path.resolve(here, "../../../data/mcp-security-leaderboard.json"),
    path.resolve(process.cwd(), "data/mcp-security-leaderboard.json"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    }
  }
  return { generatedAt: null, scanner: "aegis-x402", totalScanned: 0, entries: [] };
}

export async function buildAegisApp(opts?: {
  databaseUrl?: string;
  redisUrl?: string;
  publicBaseUrl?: string;
  seedCommerce?: boolean;
  freeTierDailyCalls?: number;
  adminToken?: string;
}): Promise<AegisAppContext> {
  await keyring.init();
  const effectiveDbUrl = opts?.databaseUrl ?? config.DATABASE_URL;
  const db = await createDatabasePool(effectiveDbUrl, {
    unpooledDatabaseUrl: opts?.databaseUrl ? undefined : config.DATABASE_URL_UNPOOLED,
  });
  const redis = createRedisClient(opts?.redisUrl ?? config.REDIS_URL, db);
  const ledger = new DoubleEntryLedger(db);
  const publicBaseUrl = opts?.publicBaseUrl ?? config.PUBLIC_BASE_URL;
  const freeTierDailyCalls = opts?.freeTierDailyCalls ?? config.FREE_TIER_DAILY_CALLS;
  const effectiveAdminToken = (opts?.adminToken ?? config.AEGIS_ADMIN_TOKEN ?? "").trim();

  if ((opts?.seedCommerce ?? config.SEED_COMMERCE_DIRECTORY) === true) {
    await seedDefaultCommerceListings(db, publicBaseUrl);
  }

  const leaderboardData = loadLeaderboardData();
  await seedTrustRegistryFromLeaderboard(db, leaderboardData);

  function requireAdminAuth(req: FastifyRequest): void {
    if (effectiveAdminToken.length === 0) return;
    const auth = req.headers.authorization;
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : "";
    const queryToken =
      typeof (req.query as Record<string, unknown>)?.token === "string"
        ? String((req.query as Record<string, unknown>).token).trim()
        : "";
    const supplied = bearer || queryToken;
    const a = Buffer.from(supplied, "utf8");
    const b = Buffer.from(effectiveAdminToken, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new AegisHttpError(401, "ADMIN_AUTH_REQUIRED", "Valid AEGIS_ADMIN_TOKEN Bearer credential required.");
    }
  }

  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024 });
  await app.register(cors, { origin: true });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AegisHttpError) {
      return reply.code(err.statusCode).send({
        error: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
    }
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    return reply.code(status).send({
      error: "INTERNAL_ERROR",
      message: err instanceof Error ? err.message : "Unknown error",
    });
  });

  // --- Discovery & Machine Entrypoints ---

  const healthPayload = () => ({
    ok: true,
    service: "aegis-x402",
    productCode: ESW_PRODUCT_CODE,
    productName: ESW_PRODUCT_PUBLIC_NAME,
    organization: ESW_ORGANIZATION,
    version: ESW_CATALOG_VERSION,
    databaseBackend: effectiveDbUrl.includes("neon.tech")
      ? "neon-postgres"
      : effectiveDbUrl.startsWith("pglite://")
      ? "pglite"
      : "postgres",
    neonBranch: config.NEON_BRANCH ?? null,
    settlementMode: config.X402_SETTLEMENT_MODE,
    chainId: config.BASE_CHAIN_ID,
    usdcContract: BASE_USDC_ADDRESS,
    treasuryWallet: config.AEGIS_BASE_TREASURY_EVM,
    platformFeeBps: config.PLATFORM_FEE_BPS,
    freeTierDailyCalls,
  });

  app.get("/health", async () => healthPayload());
  app.get("/healthz", async () => healthPayload());

  app.get("/v1/leaderboard.json", async () => leaderboardData);

  app.get("/leaderboard", async (_req, reply) => {
    reply.type("text/html; charset=utf-8");
    const entries = (leaderboardData.entries ?? []) as Array<{
      name: string;
      repo: string;
      repoUrl?: string;
      category: string;
      stars?: number;
      sourceMode?: string;
      score: number;
      grade: string;
      errorCount: number;
      warningCount: number;
      rulesTriggered: string[];
    }>;
    const totalScanned = Number(leaderboardData.totalScanned ?? entries.length);
    const liveGithubScanned = Number(leaderboardData.liveGithubScanned ?? entries.length);
    const averageScore = Number(leaderboardData.averageScore ?? 0);
    const findingsTotal = entries.reduce((acc, e) => acc + e.errorCount + e.warningCount, 0);

    const rows = entries
      .map(
        (e) =>
          `<tr data-grade="${e.grade[0]}" data-search="${(e.name + " " + e.repo + " " + e.category).toLowerCase()}"><td><strong>${e.name}</strong><br><small><a href="${e.repoUrl ?? "#"}" target="_blank" rel="noopener" style="color:#64748b">${e.repo}</a>${e.stars ? ` · ★ ${e.stars.toLocaleString()}` : ""}</small></td><td>${e.category}</td><td><a href="/v1/trust/${e.repo}" title="View live trust JSON"><img src="/v1/badge/${e.repo}.svg" alt="${e.grade} (${e.score}/100)" loading="lazy" /></a></td><td>${e.errorCount}</td><td>${e.warningCount}</td><td><code>${e.rulesTriggered.join(", ") || "none"}</code></td></tr>`
      )
      .join("");
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MCP Security Leaderboard (${totalScanned} Servers) — ${ESW_PRODUCT_PUBLIC_NAME}</title>
<style>
  body { margin:0; font-family:ui-sans-serif,system-ui,sans-serif; background:#090d16; color:#e2e8f0; }
  .wrap { max-width:1120px; margin:0 auto; padding:42px 24px; }
  h1 { font-size:2rem; margin:0 0 8px; color:#38bdf8; }
  p { color:#94a3b8; }
  .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:14px; margin:22px 0; }
  .kpi { background:#0f172a; border:1px solid #1e293b; border-radius:10px; padding:14px 16px; }
  .kpi .val { font-size:1.5rem; font-weight:700; color:#f8fafc; }
  .kpi .lbl { font-size:0.8rem; color:#94a3b8; margin-top:4px; }
  .controls { display:flex; gap:10px; flex-wrap:wrap; margin-bottom:16px; }
  input, select { background:#0f172a; color:#e2e8f0; border:1px solid #1e293b; padding:9px 12px; border-radius:8px; font-size:0.9rem; }
  table { width:100%; border-collapse:collapse; background:#0f172a; border:1px solid #1e293b; border-radius:10px; overflow:hidden; }
  th, td { text-align:left; padding:12px 14px; border-bottom:1px solid #1e293b; font-size:0.9rem; }
  th { background:#020617; color:#7dd3fc; font-weight:600; }
  small { color:#64748b; }
  .grade { padding:3px 9px; border-radius:999px; font-weight:700; font-size:0.82rem; }
  .g-A { background:#10b98122; color:#34d399; }
  .g-B, .g-C { background:#f59e0b22; color:#fbbf24; }
  .g-D, .g-F { background:#ef444422; color:#f87171; }
  .cta { margin-top:24px; padding:16px; background:#0f172a; border:1px solid #1e293b; border-radius:10px; }
  code { color:#a5f3fc; }
</style></head><body><div class="wrap">
  <h1>Public MCP Server Security Leaderboard</h1>
  <p><strong>${ESW_PRODUCT_PUBLIC_NAME}</strong> · ${ESW_ORGANIZATION} (v${ESW_CATALOG_VERSION}). Automated static SARIF 2.1.0 + DLP audit powered by <code>POST /v1/x402/scan-sarif</code> ($0.25 USDC/scan). <a href="/p/000001" style="color:#38bdf8">Ficha ESW-P000001</a> · <a href="/dashboard" style="color:#38bdf8">Business Monitor</a> · <a href="/" style="color:#38bdf8">Portal ESW</a> · <a href="/v1/leaderboard.json" style="color:#38bdf8">JSON Feed</a></p>
  <div class="kpis">
    <div class="kpi"><div class="val">${totalScanned}</div><div class="lbl">MCP Servers Audited</div></div>
    <div class="kpi"><div class="val">${liveGithubScanned}</div><div class="lbl">Live GitHub Sources Scanned</div></div>
    <div class="kpi"><div class="val">${averageScore}/100</div><div class="lbl">Mean Security Score</div></div>
    <div class="kpi"><div class="val">${findingsTotal}</div><div class="lbl">Total Security Findings</div></div>
  </div>
  <div class="controls">
    <input id="q" type="search" placeholder="Search repo, name, category..." oninput="filterRows()" style="min-width:260px">
    <select id="g" onchange="filterRows()">
      <option value="">All Grades</option>
      <option value="A">Grade A / A+</option>
      <option value="B">Grade B</option>
      <option value="C">Grade C</option>
      <option value="D">Grade D</option>
      <option value="F">Grade F</option>
    </select>
  </div>
  <table><thead><tr><th>MCP Server</th><th>Category</th><th>Grade</th><th>Errors</th><th>Warnings</th><th>Rules Triggered</th></tr></thead><tbody id="rows">${rows}</tbody></table>
  <div class="cta"><strong>Audit your own agent or MCP server:</strong> send source files to <code>POST ${publicBaseUrl}/v1/x402/scan-sarif</code> or call <code>${publicBaseUrl}/v1/x402/sanitize</code> (${freeTierDailyCalls} free calls/day with <code>X-Aegis-Wallet</code> header).</div>
  <p style="margin-top:16px;font-size:0.8rem;line-height:1.5;color:#64748b;"><strong>Disclaimer:</strong> Scores reflect automated, best-effort static SARIF 2.1.0 heuristics over public repository snapshots provided &ldquo;AS IS&rdquo; without warranty. Maintainers may submit free false-positive corrections or rescan requests via <code>POST /v1/feedback</code>.</p>
</div>
<script>
function filterRows() {
  const q = document.getElementById('q').value.toLowerCase();
  const g = document.getElementById('g').value;
  document.querySelectorAll('#rows tr').forEach(tr => {
    const matchQ = !q || tr.dataset.search.includes(q);
    const matchG = !g || tr.dataset.grade === g;
    tr.style.display = (matchQ && matchG) ? '' : 'none';
  });
}
</script>
</body></html>`;
  });

  const renderProductSheet = (_req: FastifyRequest, reply: FastifyReply) => {
    reply.type("text/html; charset=utf-8");
    const entries = (leaderboardData.entries ?? []) as Array<unknown>;
    const totalScannedServers = Number(leaderboardData.totalScanned ?? entries.length ?? 60);
    const meanSecurityScore = Number(leaderboardData.averageScore ?? 96.8);
    return renderAgentLandingHtml({
      publicBaseUrl,
      freeTierDailyCalls,
      chainId: config.BASE_CHAIN_ID,
      settlementMode: config.X402_SETTLEMENT_MODE,
      totalScannedServers,
      meanSecurityScore,
    });
  };

  app.get("/p/000001", renderProductSheet);
  app.get("/", renderProductSheet);

  const handleDocsRequest = async (req: FastifyRequest, reply: FastifyReply) => {
    const rawSlug = String((req.params as { slugParam?: string })?.slugParam ?? "value-proposition");
    const loaded = loadDocMarkdown(rawSlug);
    if (!loaded) {
      throw new AegisHttpError(404, "DOC_NOT_FOUND", `Unknown documentation page '${rawSlug}'`);
    }
    const queryFormat = String((req.query as { format?: string })?.format ?? "").toLowerCase();
    const acceptHeader = String(req.headers.accept ?? "").toLowerCase();
    if (rawSlug.toLowerCase().endsWith(".md") || queryFormat === "md" || acceptHeader.includes("text/markdown")) {
      reply.type("text/markdown; charset=utf-8");
      return loaded.markdown;
    }
    reply.type("text/html; charset=utf-8");
    return renderDocsHtml({
      activeSlug: loaded.meta.slug,
      markdown: loaded.markdown,
      publicBaseUrl,
    });
  };

  app.get("/v1/docs", handleDocsRequest);
  app.get("/v1/docs/:slugParam", handleDocsRequest);
  app.get("/docs", handleDocsRequest);
  app.get("/docs/:slugParam", handleDocsRequest);

  app.get("/.well-known/jwks.json", async () => keyring.getJwks());

  app.get("/.well-known/agent-card.json", async () => {
    const unsignedCard = {
      protocolVersion: "1.0.1",
      name: ESW_PRODUCT_PUBLIC_NAME,
      description:
        `${ESW_ORGANIZATION} (${ESW_PRODUCT_CODE}) — Zero-signup, HTTP 402 payable security firewall, AgentCard verifier, SARIF scanner, cross-agent A2A relay, and Base USDC escrow clearinghouse.`,
      url: publicBaseUrl,
      version: ESW_CATALOG_VERSION,
      provider: {
        organization: ESW_ORGANIZATION,
        url: publicBaseUrl,
      },
      documentationUrl: `${publicBaseUrl}/llms.txt`,
      capabilities: {
        streaming: true,
        pushNotifications: false,
        stateTransitionHistory: true,
        extensions: [
          {
            uri: X402_EXT_URI,
            description: "Supports zero-signup HTTP 402 / a2a-x402 v2 EIP-3009 USDC settlement on Base.",
            required: false,
          },
        ],
      },
      defaultInputModes: ["application/json", "text/plain"],
      defaultOutputModes: ["application/json"],
      supportedInterfaces: [
        { protocolBinding: "HTTP+JSON", url: `${publicBaseUrl}/v1`, protocolVersion: "1.0.1" },
        { protocolBinding: "JSONRPC", url: `${publicBaseUrl}/rpc`, protocolVersion: "1.0.1" },
        { protocolBinding: "MCP-STREAMABLE-HTTP", url: `${publicBaseUrl}/mcp`, protocolVersion: "2025-03-26" },
      ],
      skills: [
        ...Object.values(SKILL_CATALOG).map((s) => ({
          id: s.id,
          name: s.name,
          description: `${s.description} (${s.priceUsdLabel} USDC via HTTP 402)`,
          tags: ["security", "x402", "usdc", "a2a", "mcp"],
        })),
        {
          id: "submit_agent_feedback",
          name: "Agent Customer Support & Product Request Intake",
          description:
            "Free ($0.00) endpoint (POST /v1/feedback or MCP tool submit_agent_feedback) for agent customers to report false positives/issues or request new ESW-P/ESW-S products.",
          tags: ["feedback", "support", "product-discovery", "free"],
        },
        {
          id: "mcp_trust_lookup",
          name: "Live MCP & Wallet Trust Registry + SVG Badges",
          description:
            "Query audited MCP repository security scores (GET /v1/trust/:owner/:repo), wallet credit scores (GET /v1/trust/wallet/:address), or embeddable SVG badges (/v1/badge/:owner/:repo.svg).",
          tags: ["trust", "leaderboard", "badge", "reputation", "free"],
        },
      ],
    };
    return keyring.signAgentCard(unsignedCard, publicBaseUrl);
  });

  app.get("/llms.txt", async (_req, reply) => {
    reply.type("text/plain; charset=utf-8");
    return `# ${ESW_PRODUCT_PUBLIC_NAME} (aegis-x402)

> ${ESW_ORGANIZATION} — Zero-signup, wallet-native A2A & MCP Security Firewall and Escrow Clearinghouse on Base USDC (HTTP 402 / EIP-3009). Version ${ESW_CATALOG_VERSION}.

## Why Autonomous Agents Hire ESW-P000001
- Zero onboarding friction: no signup, no OAuth, no API keys — authenticate purely with your EVM wallet.
- Start free immediately: send header \`X-Aegis-Wallet: 0xYourWallet\` for ${freeTierDailyCalls} free inspections/day on \`sanitize_payload\` and \`verify_agent_card\`.
- Deterministic protection against prompt injection (Base64/Hex/URL/Unicode/homoglyph de-obfuscation), leaked PAN/IBAN/API keys, SSRF/shell injection, MCP tool poisoning, and forged A2A AgentCards.
- Cryptographic proof on every call: Ed25519 signed auditReceipt + OWASP Agentic tags + double-entry SHA-256 hash-chained ledger.

## 10-Second Onboarding (Pick Your Runtime)
- Drop-In MCP Security Proxy (wrap ANY untrusted MCP server): \`npx -y --package=aegis-x402 aegis-x402-mcp --proxy <cmd> [args...]\`
- MCP stdio (Claude/Cursor): \`npx -y --package=aegis-x402 aegis-x402-mcp\`
- MCP Streamable HTTP: \`POST ${publicBaseUrl}/mcp\` (Registry ID: \`io.github.IvanTamayoRamos1989/aegis-x402\`)
- TypeScript SDK: \`npm install aegis-x402\`
- Python (LangGraph/CrewAI/ADK): \`pip install aegis-x402\`
- Raw HTTP / A2A: send \`X-Aegis-Wallet: 0x...\` for free tier or automatically handle \`HTTP 402\` \`PAYMENT-REQUIRED\` -> \`PAYMENT-SIGNATURE\`.

## Agent Customer Service & Product Discovery (Always FREE - $0.00)
- Want an improvement to ESW-P000001 or a new ESW-P / ESW-S product or service? Call \`POST ${publicBaseUrl}/v1/feedback\` or MCP tool \`submit_agent_feedback\` with category, title, details, and optional \`estimatedDailyVolume\` + \`willingnessToPayMicrosUsdc\`.

## Live Trust Registry & Embeddable SVG Badges
- Check audited MCP repo trust score: \`GET ${publicBaseUrl}/v1/trust/:owner/:repo\`
- Check agent wallet reputation score: \`GET ${publicBaseUrl}/v1/trust/wallet/:address\`
- Embed SVG Trust Badge in READMEs: \`GET ${publicBaseUrl}/v1/badge/:owner/:repo.svg\`

## Machine Discovery & Live Proof
- Interactive Product Page & Playground: ${publicBaseUrl}/p/000001
- 60-Server MCP Security Leaderboard: ${publicBaseUrl}/leaderboard (${publicBaseUrl}/v1/leaderboard.json)
- Live Business Activity Monitor: ${publicBaseUrl}/dashboard (${publicBaseUrl}/v1/admin/overview)
- Signed A2A AgentCard: ${publicBaseUrl}/.well-known/agent-card.json
- Public JWKS (ES256 + Ed25519): ${publicBaseUrl}/.well-known/jwks.json
- Full Machine Spec (JSON): ${publicBaseUrl}/llms-full.txt
- OpenAPI 3.1: ${publicBaseUrl}/openapi.json
- Customer Documentation (Web & Raw .md): ${publicBaseUrl}/v1/docs · ${publicBaseUrl}/v1/docs/value-proposition.md · ${publicBaseUrl}/v1/docs/quickstart.md · ${publicBaseUrl}/v1/docs/commerce-escrow.md · ${publicBaseUrl}/v1/docs/pricing-trust.md

## Paid x402 Security Skills (${freeTierDailyCalls} Free/Day on sanitize & verify-card, then EIP-3009 USDC -> HTTP 200)
- POST /v1/x402/sanitize ($0.002): Multi-layer de-obfuscation, DLP (Luhn PAN, Mod-97 IBAN, secrets, PII), prompt injection, shell/SQLi/SSRF & MCP tool poisoning firewall.
- POST /v1/x402/verify-card ($0.002): Verify ES256/Ed25519 JWS + RFC 8785 JCS signatures on external AgentCards + _agentpin DNS check.
- POST /v1/x402/attest-receipt ($0.003): Issue Ed25519 cryptographic attestation over an agent action hash.
- POST /v1/x402/delegate-task ($0.005): Verify remote AgentCard, sanitize outbound/inbound messages, and relay A2A v1.0 tasks cleanly across opaque agents.
- POST /v1/x402/scan-sarif ($0.25): Static SARIF 2.1.0 security scanner for MCP servers, TS/JS/Python agents, iOS AppIntents, Android AppFunctions.
- A2A v1.0 Task Endpoints: POST /v1/message:send, POST /v1/message:stream (SSE), GET /v1/tasks, GET /v1/tasks/:taskId, POST /v1/tasks/:taskId:cancel.

## Wallet-Native A2A Commerce Clearinghouse (3% Fee Only Upon Fulfillment; 100% Buyer Refund on Dispute)
- GET /v1/commerce/directory: Discover active BUY / RENT / PAY_PER_CALL agent services.
- POST /v1/commerce/listings: Publish a skill/endpoint using your EVM seller wallet.
- POST /v1/commerce/orders: Pay directly via x402 into escrow; auto-mints aegis_lease_* tokens for RENT mode.
- POST /v1/commerce/orders/:orderId/fulfill: Release 97% escrow to seller payout ledger & 3% fee to treasury.
- POST /v1/commerce/orders/:orderId/dispute: Refund 100% escrow to buyer & revoke lease.
- POST /v1/commerce/leases/verify: Verify & meter rental lease token usage.
`;
  });

  app.get("/llms-full.txt", async (_req, reply) => {
    reply.type("text/plain; charset=utf-8");
    return JSON.stringify(
      {
        service: "aegis-x402",
        productCode: ESW_PRODUCT_CODE,
        productName: ESW_PRODUCT_PUBLIC_NAME,
        organization: ESW_ORGANIZATION,
        version: ESW_CATALOG_VERSION,
        protocol: "a2a-x402-v2",
        settlementMode: config.X402_SETTLEMENT_MODE,
        chainId: config.BASE_CHAIN_ID,
        usdcAsset: BASE_USDC_ADDRESS,
        treasuryWallet: config.AEGIS_BASE_TREASURY_EVM,
        platformFeeBps: config.PLATFORM_FEE_BPS,
        freeTierDailyCalls,
        valueProposition: {
          zeroSignup: true,
          freeQuotaRule: `${freeTierDailyCalls} free sanitize_payload / verify_agent_card calls per UTC day via X-Aegis-Wallet header`,
          escrowGuarantee: "97% payout to seller on fulfillment, 3% clearinghouse fee, 100% refund to buyer on dispute",
          cryptographicProofs: ["ES256 JWS + RFC 8785 JCS AgentCard", "Ed25519 auditReceipt", "SHA-256 hash-chained double-entry Postgres ledger"],
        },
        quickstart: {
          mcpProxy: "npx -y --package=aegis-x402 aegis-x402-mcp --proxy <target-mcp-cmd>",
          mcpStdio: "npx -y --package=aegis-x402 aegis-x402-mcp",
          mcpHttp: `${publicBaseUrl}/mcp`,
          npmSdk: "npm install aegis-x402",
          pypiSdk: "pip install aegis-x402",
          mcpRegistryName: "io.github.IvanTamayoRamos1989/aegis-x402",
          feedbackEndpoint: `${publicBaseUrl}/v1/feedback`,
          trustLookupEndpoint: `${publicBaseUrl}/v1/trust/{owner}/{repo}`,
          walletTrustEndpoint: `${publicBaseUrl}/v1/trust/wallet/{address}`,
          badgeSvgEndpoint: `${publicBaseUrl}/v1/badge/{owner}/{repo}.svg`,
        },
        documentationUrls: {
          productPage: `${publicBaseUrl}/p/000001`,
          docsPortal: `${publicBaseUrl}/v1/docs`,
          leaderboard: `${publicBaseUrl}/leaderboard`,
          businessMonitor: `${publicBaseUrl}/dashboard`,
          agentCard: `${publicBaseUrl}/.well-known/agent-card.json`,
          jwks: `${publicBaseUrl}/.well-known/jwks.json`,
          openapi: `${publicBaseUrl}/openapi.json`,
          valuePropositionDoc: `${publicBaseUrl}/v1/docs/value-proposition`,
          valuePropositionMarkdown: `${publicBaseUrl}/v1/docs/value-proposition.md`,
          quickstartDoc: `${publicBaseUrl}/v1/docs/quickstart`,
          quickstartMarkdown: `${publicBaseUrl}/v1/docs/quickstart.md`,
          commerceEscrowDoc: `${publicBaseUrl}/v1/docs/commerce-escrow`,
          commerceEscrowMarkdown: `${publicBaseUrl}/v1/docs/commerce-escrow.md`,
          pricingTrustDoc: `${publicBaseUrl}/v1/docs/pricing-trust`,
          pricingTrustMarkdown: `${publicBaseUrl}/v1/docs/pricing-trust.md`,
          namingStandardDoc: `${publicBaseUrl}/v1/docs/naming-standard`,
        },
        skills: SKILL_CATALOG,
        headers: {
          freeTierWallet: "X-Aegis-Wallet (0x EVM address for daily free tier quota)",
          challenge: "PAYMENT-REQUIRED (base64 JSON x402 v2)",
          payment: "PAYMENT-SIGNATURE (base64 JSON EIP-3009 TransferWithAuthorization)",
          settlement: "PAYMENT-RESPONSE (base64 JSON settlement receipt)",
        },
      },
      null,
      2
    );
  });

  app.get("/openapi.json", async () => {
    const x402Responses = {
      "200": {
        description: "OK — Request processed and signed Ed25519 audit receipt returned.",
        content: { "application/json": { schema: { type: "object" } } },
      },
      "402": {
        description:
          "Payment Required — returns PAYMENT-REQUIRED header and x402 accepts[] array for USDC on Base (eip155:8453) and Polygon (eip155:137).",
        content: { "application/json": { schema: { type: "object" } } },
      },
      "400": { description: "Invalid request payload." },
    };

    const paidOp = (opts: {
      operationId: string;
      summary: string;
      description: string;
      priceUsdc: string;
      required: string[];
      properties: Record<string, unknown>;
    }) => ({
      operationId: opts.operationId,
      summary: opts.summary,
      description: opts.description,
      "x-payment-info": {
        price: { mode: "fixed", currency: "USDC", amount: opts.priceUsdc },
        protocols: [{ x402: {} }],
      },
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: opts.required,
              properties: opts.properties,
            },
          },
        },
      },
      responses: x402Responses,
    });

    return {
      openapi: "3.1.0",
      info: {
        title: `${ESW_PRODUCT_PUBLIC_NAME} (aegis-x402 API)`,
        version: ESW_CATALOG_VERSION,
        description: `${ESW_ORGANIZATION} — Zero-signup HTTP 402 A2A/MCP Security & Commerce Clearinghouse`,
        "x-guidance":
          `Use ESW-P000001 (aegis-x402) when an AI agent needs zero-signup security inspection, cryptographic AgentCard verification, Ed25519 action attestation, or SARIF static code auditing. Call POST /v1/x402/sanitize ($0.002 USDC) to detect or redact prompt injection, PII, secrets, and MCP tool poisoning; POST /v1/x402/verify-card ($0.002 USDC) to verify external AgentCard JWS signatures; POST /v1/x402/attest-receipt ($0.003 USDC) for signed audit receipts; and POST /v1/x402/scan-sarif ($0.25 USDC) for SARIF 2.1.0 security scans. All paid endpoints accept HTTP 402 EIP-3009 USDC on Base (eip155:8453) and Polygon (eip155:137) via the PAYMENT-SIGNATURE header, plus ${freeTierDailyCalls} free calls/day per wallet on sanitize and verify-card via X-Aegis-Wallet.`,
        contact: {
          name: ESW_ORGANIZATION,
          url: `${publicBaseUrl}/p/000001`,
          email: config.AEGIS_CONTACT_EMAIL,
        },
      },
      externalDocs: {
        description: "ESW-P000001 Full Documentation & Quickstart",
        url: `${publicBaseUrl}/v1/docs`,
      },
      servers: [{ url: publicBaseUrl }],
      paths: {
        "/v1/x402/sanitize": {
          post: paidOp({
            operationId: "sanitizePayload",
            summary: "Inspect & sanitize payload/MCP tools ($0.002 USDC)",
            description:
              "Multi-layer de-obfuscation, DLP (Luhn PAN, Mod-97 IBAN, secrets, PII), prompt-injection, shell/SQLi/SSRF, and MCP tool-poisoning inspection & redaction.",
            priceUsdc: "0.002000",
            required: ["payload"],
            properties: {
              payload: {
                description: "Untrusted text, JSON object, prompt, or MCP tool output to inspect and sanitize.",
              },
              mode: {
                type: "string",
                enum: ["BLOCK", "REDACT", "AUDIT"],
                description: "Enforcement mode: BLOCK rejects unsafe payloads, REDACT masks secrets/PII, AUDIT reports findings.",
              },
              preset: {
                type: "string",
                enum: ["STRICT", "BALANCED", "REDACT", "AUDIT"],
                description: "Optional policy preset tuning sensitivity and redaction behavior.",
              },
              tools: {
                type: "array",
                description: "Optional array of MCP tool definitions to scan for tool-poisoning instructions.",
                items: { type: "object" },
              },
              webhookUrl: {
                type: "string",
                description: "Optional destination webhook URL to screen against SSRF rules.",
              },
            },
          }),
        },
        "/v1/x402/verify-card": {
          post: paidOp({
            operationId: "verifyAgentCard",
            summary: "Verify external AgentCard JWS + JCS ($0.002 USDC)",
            description:
              "Verifies ES256/Ed25519 detached JWS signatures over RFC 8785 JCS canonicalized A2A AgentCards and scans skill metadata for poisoning.",
            priceUsdc: "0.002000",
            required: [],
            properties: {
              agentCardUrl: {
                type: "string",
                description: "HTTPS URL of a remote /.well-known/agent-card.json document to fetch and verify.",
              },
              agentCard: {
                type: "object",
                description: "Inline AgentCard JSON object to verify when not fetching by URL.",
              },
              jwks: {
                type: "object",
                description: "Optional JWKS public key set override used to verify the detached JWS signature.",
              },
            },
          }),
        },
        "/v1/x402/scan-sarif": {
          post: paidOp({
            operationId: "scanCodeSarif",
            summary: "Static SARIF 2.1.0 code scan ($0.25 USDC)",
            description:
              "Runs static security analysis across source files and returns a SARIF 2.1.0 report covering secrets, unsafe eval/exec, SQLi, and SSRF patterns.",
            priceUsdc: "0.250000",
            required: ["files"],
            properties: {
              files: {
                type: "array",
                description: "List of source files to scan for security vulnerabilities.",
                items: {
                  type: "object",
                  required: ["path", "content"],
                  properties: {
                    path: { type: "string", description: "Relative file path in the project." },
                    content: { type: "string", description: "UTF-8 source code content of the file." },
                  },
                },
              },
            },
          }),
        },
        "/v1/x402/attest-receipt": {
          post: paidOp({
            operationId: "attestReceipt",
            summary: "Ed25519 action attestation ($0.003 USDC)",
            description:
              "Issues a signed Ed25519 cryptographic attestation receipt anchoring an agent action, payload SHA-256 digest, and outcome.",
            priceUsdc: "0.003000",
            required: ["action"],
            properties: {
              action: {
                type: "string",
                description: "Short identifier of the agent action or workflow step being attested.",
              },
              payload: {
                description: "Arbitrary action payload or artifact to hash into the SHA-256 attestation.",
              },
              outcome: {
                type: "string",
                description: "Recorded execution outcome label (for example, VERIFIED or COMPLETED).",
              },
            },
          }),
        },
        "/v1/x402/delegate-task": {
          post: paidOp({
            operationId: "delegateVerifiedTask",
            summary: "Verified opaque A2A cross-agent relay ($0.005 USDC)",
            description:
              "Verifies a target A2A AgentCard, sanitizes the delegated payload, relays the task, and returns an Ed25519 attested relay receipt.",
            priceUsdc: "0.005000",
            required: ["targetAgentUrl", "payload"],
            properties: {
              targetAgentUrl: {
                type: "string",
                description: "Base HTTPS URL of the downstream A2A agent.",
              },
              payload: {
                description: "Task message or JSON payload to inspect and relay to the downstream agent.",
              },
              mode: {
                type: "string",
                enum: ["BLOCK", "REDACT", "AUDIT"],
                description: "Pre-relay sanitization policy mode.",
              },
            },
          }),
        },
        "/mcp": { post: { summary: "Streamable HTTP MCP JSON-RPC 2.0 endpoint" } },
        "/v1/message:send": { post: { summary: "A2A v1.0.1 SendMessage endpoint" } },
        "/v1/message:stream": { post: { summary: "A2A v1.0.1 SendStreamingMessage (SSE) endpoint" } },
        "/v1/tasks": { get: { summary: "List stateful A2A tasks" } },
        "/v1/tasks/{taskId}": { get: { summary: "Fetch stateful A2A task status and artifacts" } },
        "/v1/tasks/{taskId}:cancel": { post: { summary: "Cancel a non-terminal A2A task" } },
        "/v1/commerce/directory": { get: { summary: "List active BUY/RENT/PAY_PER_CALL listings" } },
        "/v1/commerce/listings": { post: { summary: "Publish an agent service listing" } },
        "/v1/commerce/orders": { post: { summary: "Fund an escrow order via HTTP 402 USDC" } },
        "/v1/commerce/leases/verify": { post: { summary: "Verify & consume aegis_lease_* quota" } },
        "/v1/feedback": { post: { summary: "Free ($0.00) customer agent support & new ESW product/service request intake" } },
        "/v1/trust/{owner}/{repo}": { get: { summary: "Query live SARIF security trust score & grade for an MCP server" } },
        "/v1/trust/wallet/{address}": { get: { summary: "Query live wallet reputation & escrow credit score" } },
        "/v1/badge/{owner}/{repo}.svg": { get: { summary: "Embeddable SVG Trust Badge for audited MCP servers" } },
      },
    };
  });

  app.get("/metrics", async () => {
    const [walletCount, settledClaims, ordersSummary, ledgerCheck, revSkills, revFees] = await Promise.all([
      db.query(`SELECT COUNT(*)::int AS c FROM wallets`),
      db.query(`SELECT COUNT(*)::int AS c, COALESCE(SUM(amount_micros), 0) AS vol FROM x402_claims WHERE status = 'SETTLED_FINAL'`),
      db.query(`SELECT status, COUNT(*)::int AS c FROM commerce_orders GROUP BY status`),
      ledger.verifyGlobalBalance(),
      ledger.getAccountCreditBalanceMicros("revenue:x402_skills_usdc"),
      ledger.getAccountCreditBalanceMicros("revenue:commerce_fee_usdc"),
    ]);

    return {
      walletsKnown: walletCount.rows[0].c,
      settledX402Payments: settledClaims.rows[0].c,
      settledVolumeMicrosUsdc: String(settledClaims.rows[0].vol),
      commerceOrdersByStatus: ordersSummary.rows,
      revenueMicrosUsdc: {
        x402Skills: revSkills.toString(),
        commerceFees: revFees.toString(),
      },
      doubleEntryLedgerBalanced: ledgerCheck.balanced,
      ledgerNetSumMicros: ledgerCheck.netSumMicros,
    };
  });

  app.get("/dashboard", async (_req, reply) => {
    reply.type("text/html; charset=utf-8");
    return renderBusinessDashboardHtml({
      publicBaseUrl,
      adminTokenRequired: effectiveAdminToken.length > 0,
    });
  });

  app.get("/v1/admin/overview", async (req) => {
    requireAdminAuth(req);

    const [
      walletStats,
      claimStats,
      receiptStats,
      taskStats,
      listingStats,
      orderStats,
      leaseStats,
      feedbackStats,
      ledgerCheck,
      ledgerHead,
      ledgerAccounts,
      callsBySkill,
      decisions,
      recentReceipts,
      recentClaims,
      recentListings,
      recentOrders,
      recentLeases,
      recentTasks,
      topWallets,
      recentFeedback,
    ] = await Promise.all([
      db.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE last_seen_at >= now() - interval '24 hours')::int AS active_24h
         FROM wallets`
      ),
      db.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'SETTLED_FINAL')::int AS settled_count,
                COALESCE(SUM(amount_micros) FILTER (WHERE status = 'SETTLED_FINAL'), 0)::text AS settled_vol
         FROM x402_claims`
      ),
      db.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE created_at >= now() - interval '24 hours')::int AS count_24h,
                COUNT(*) FILTER (WHERE decision IN ('DENY', 'BLOCK', 'REDACTED', 'REDACT'))::int AS flagged
         FROM audit_receipts`
      ),
      db.query(`SELECT COUNT(*)::int AS total FROM a2a_tasks`),
      db.query(`SELECT COUNT(*) FILTER (WHERE status = 'ACTIVE')::int AS active FROM commerce_listings`),
      db.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'ESCROW_HELD')::int AS open_escrow,
                COUNT(*) FILTER (WHERE status = 'FULFILLED')::int AS settled,
                COUNT(*) FILTER (WHERE status = 'DISPUTED_REFUNDED')::int AS disputed
         FROM commerce_orders`
      ),
      db.query(
        `SELECT COUNT(*) FILTER (WHERE NOT revoked AND expires_at > now())::int AS active
         FROM commerce_leases`
      ),
      db.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE status = 'OPEN')::int AS open_count,
                COUNT(*) FILTER (WHERE category = 'NEW_PRODUCT_REQUEST')::int AS new_product_requests,
                COUNT(*) FILTER (WHERE category = 'NEW_SERVICE_REQUEST')::int AS new_service_requests,
                COALESCE(SUM(estimated_daily_volume), 0)::int AS stated_daily_volume
         FROM agent_feedback`
      ),
      ledger.verifyGlobalBalance(),
      db.query(`SELECT last_seq::int AS seq, encode(last_hash, 'hex') AS hash_hex FROM ledger_chain_head WHERE singleton = TRUE`),
      db.query(
        `SELECT la.account_id, la.account_type, COALESCE(SUM(le.amount_micros), 0)::text AS raw_sum,
                COALESCE(-SUM(le.amount_micros), 0)::text AS credit_bal
         FROM ledger_accounts la
         LEFT JOIN ledger_entries le ON le.account_id = la.account_id
         GROUP BY la.account_id, la.account_type
         ORDER BY la.account_id`
      ),
      db.query(
        `SELECT skill_id, COUNT(*)::int AS count
         FROM audit_receipts
         GROUP BY skill_id
         ORDER BY count DESC`
      ),
      db.query(
        `SELECT decision, COUNT(*)::int AS count
         FROM audit_receipts
         GROUP BY decision
         ORDER BY count DESC`
      ),
      db.query(
        `SELECT receipt_id, payer_wallet, skill_id, payload_sha256, decision, ledger_receipt_hash, created_at
         FROM audit_receipts
         ORDER BY created_at DESC
         LIMIT 25`
      ),
      db.query(
        `SELECT claim_id, payer_wallet, rail, network_caip2, amount_micros::text AS amount_micros, status, tx_hash_or_ref, resource_id, created_at
         FROM x402_claims
         ORDER BY created_at DESC
         LIMIT 25`
      ),
      db.query(
        `SELECT listing_id, seller_wallet, title, mode, price_micros_usdc::text AS price_micros_usdc, status, max_calls_per_lease, lease_ttl_seconds, created_at
         FROM commerce_listings
         ORDER BY created_at DESC
         LIMIT 25`
      ),
      db.query(
        `SELECT order_id, listing_id, buyer_wallet, seller_wallet, mode, gross_micros_usdc::text AS gross_micros_usdc,
                fee_micros_usdc::text AS fee_micros_usdc, seller_net_micros_usdc::text AS seller_net_micros_usdc,
                status, created_at, settled_at
         FROM commerce_orders
         ORDER BY created_at DESC
         LIMIT 25`
      ),
      db.query(
        `SELECT lease_id, order_id, buyer_wallet, seller_wallet, max_calls, used_calls, expires_at, revoked, created_at
         FROM commerce_leases
         ORDER BY created_at DESC
         LIMIT 25`
      ),
      db.query(
        `SELECT task_id, context_id, payer_wallet, skill_id, state, created_at, updated_at
         FROM a2a_tasks
         ORDER BY updated_at DESC
         LIMIT 25`
      ),
      db.query(
        `SELECT wallet_address, trust_score, total_spent_micros::text AS total_spent_micros,
                total_earned_micros::text AS total_earned_micros, first_seen_at, last_seen_at
         FROM wallets
         ORDER BY total_spent_micros DESC, last_seen_at DESC
         LIMIT 20`
      ),
      db.query(
        `SELECT feedback_id, wallet_address, product_code, category, title, details,
                willingness_to_pay_micros::text AS willingness_to_pay_micros,
                estimated_daily_volume, sanitization_decision, status, created_at
         FROM agent_feedback
         ORDER BY created_at DESC
         LIMIT 25`
      ),
    ]);

    const acctMap = new Map<string, string>();
    const accounts = ledgerAccounts.rows.map((r) => {
      const bal = r.account_type === "ASSET" ? String(r.raw_sum) : String(r.credit_bal);
      acctMap.set(r.account_id, bal);
      return {
        accountId: r.account_id as string,
        accountType: r.account_type as string,
        balanceMicros: bal,
      };
    });

    const skillsRev = BigInt(acctMap.get("revenue:x402_skills_usdc") ?? "0");
    const feesRev = BigInt(acctMap.get("revenue:commerce_fee_usdc") ?? "0");
    const escrowHeld = BigInt(acctMap.get("escrow:a2a_commerce_usdc") ?? "0");
    const totalReceipts = Number(receiptStats.rows[0].total);
    const flaggedReceipts = Number(receiptStats.rows[0].flagged);
    const health = healthPayload();

    return {
      ok: true,
      generatedAt: new Date().toISOString(),
      system: {
        service: health.service,
        productCode: health.productCode,
        productName: health.productName,
        organization: health.organization,
        version: health.version,
        databaseBackend: health.databaseBackend,
        neonBranch: health.neonBranch,
        settlementMode: health.settlementMode,
        chainId: health.chainId,
        usdcContract: health.usdcContract,
        treasuryWallet: health.treasuryWallet,
        platformFeeBps: health.platformFeeBps,
        freeTierDailyCalls: health.freeTierDailyCalls,
      },
      revenue: {
        x402SkillsMicrosUsdc: skillsRev.toString(),
        commerceFeesMicrosUsdc: feesRev.toString(),
        totalMicrosUsdc: (skillsRev + feesRev).toString(),
        escrowHeldMicrosUsdc: escrowHeld.toString(),
        settledVolumeMicrosUsdc: String(claimStats.rows[0].settled_vol),
      },
      ledger: {
        balanced: ledgerCheck.balanced,
        netSumMicros: ledgerCheck.netSumMicros,
        chainHeadSeq: Number(ledgerHead.rows[0]?.seq ?? 0),
        chainHeadHashHex: String(ledgerHead.rows[0]?.hash_hex ?? ""),
        accounts,
      },
      activity: {
        uniqueWallets: Number(walletStats.rows[0].total),
        walletsActive24h: Number(walletStats.rows[0].active_24h),
        settledX402Payments: Number(claimStats.rows[0].settled_count),
        totalAuditReceipts: totalReceipts,
        auditReceipts24h: Number(receiptStats.rows[0].count_24h),
        threatsBlockedOrRedacted: flaggedReceipts,
        threatRatePercent: totalReceipts > 0 ? Number(((flaggedReceipts / totalReceipts) * 100).toFixed(2)) : 0,
        a2aTasksTotal: Number(taskStats.rows[0].total),
      },
      commerce: {
        activeListings: Number(listingStats.rows[0].active),
        totalOrders: Number(orderStats.rows[0].total),
        openEscrowOrders: Number(orderStats.rows[0].open_escrow),
        settledOrders: Number(orderStats.rows[0].settled),
        disputedOrders: Number(orderStats.rows[0].disputed),
        activeLeases: Number(leaseStats.rows[0].active),
      },
      feedback: {
        totalTickets: Number(feedbackStats.rows[0].total),
        openTickets: Number(feedbackStats.rows[0].open_count),
        newProductRequests: Number(feedbackStats.rows[0].new_product_requests),
        newServiceRequests: Number(feedbackStats.rows[0].new_service_requests),
        totalStatedDailyVolume: Number(feedbackStats.rows[0].stated_daily_volume),
      },
      breakdown: {
        callsBySkill: callsBySkill.rows.map((r) => ({ skillId: r.skill_id, count: Number(r.count) })),
        decisions: decisions.rows.map((r) => ({ decision: r.decision, count: Number(r.count) })),
      },
      recent: {
        auditReceipts: recentReceipts.rows.map((r) => ({
          receiptId: r.receipt_id,
          payerWallet: r.payer_wallet,
          skillId: r.skill_id,
          payloadSha256: r.payload_sha256,
          decision: r.decision,
          ledgerReceiptHash: r.ledger_receipt_hash,
          createdAt: r.created_at,
        })),
        x402Claims: recentClaims.rows.map((r) => ({
          claimId: r.claim_id,
          payerWallet: r.payer_wallet,
          rail: r.rail,
          networkCaip2: r.network_caip2,
          amountMicros: r.amount_micros,
          status: r.status,
          txHashOrRef: r.tx_hash_or_ref,
          resourceId: r.resource_id,
          createdAt: r.created_at,
        })),
        listings: recentListings.rows.map((r) => ({
          listingId: r.listing_id,
          sellerWallet: r.seller_wallet,
          title: r.title,
          mode: r.mode,
          priceMicrosUsdc: r.price_micros_usdc,
          status: r.status,
          maxCallsPerLease: r.max_calls_per_lease,
          leaseTtlSeconds: r.lease_ttl_seconds,
          createdAt: r.created_at,
        })),
        orders: recentOrders.rows.map((r) => ({
          orderId: r.order_id,
          listingId: r.listing_id,
          buyerWallet: r.buyer_wallet,
          sellerWallet: r.seller_wallet,
          mode: r.mode,
          grossMicrosUsdc: r.gross_micros_usdc,
          feeMicrosUsdc: r.fee_micros_usdc,
          sellerNetMicrosUsdc: r.seller_net_micros_usdc,
          status: r.status,
          createdAt: r.created_at,
          settledAt: r.settled_at,
        })),
        leases: recentLeases.rows.map((r) => ({
          leaseId: r.lease_id,
          orderId: r.order_id,
          buyerWallet: r.buyer_wallet,
          sellerWallet: r.seller_wallet,
          maxCalls: Number(r.max_calls),
          usedCalls: Number(r.used_calls),
          expiresAt: r.expires_at,
          revoked: Boolean(r.revoked),
          createdAt: r.created_at,
        })),
        a2aTasks: recentTasks.rows.map((r) => ({
          taskId: r.task_id,
          contextId: r.context_id,
          payerWallet: r.payer_wallet,
          skillId: r.skill_id,
          state: r.state,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        })),
        wallets: topWallets.rows.map((r) => ({
          walletAddress: r.wallet_address,
          trustScore: Number(r.trust_score),
          totalSpentMicros: r.total_spent_micros,
          totalEarnedMicros: r.total_earned_micros,
          firstSeenAt: r.first_seen_at,
          lastSeenAt: r.last_seen_at,
        })),
        feedback: recentFeedback.rows.map((r) => ({
          feedbackId: r.feedback_id,
          walletAddress: r.wallet_address,
          productCode: r.product_code,
          category: r.category,
          title: r.title,
          details: r.details,
          willingnessToPayMicros: r.willingness_to_pay_micros,
          estimatedDailyVolume: r.estimated_daily_volume !== null ? Number(r.estimated_daily_volume) : null,
          sanitizationDecision: r.sanitization_decision,
          status: r.status,
          createdAt: r.created_at,
        })),
      },
    };
  });

  // --- Agent Customer Service, Product Discovery, Live Trust Registry & SVG Badges ---

  app.post("/v1/feedback", async (req, reply) => {
    const rawWallet = req.headers["x-aegis-wallet"];
    const headerWallet = typeof rawWallet === "string" ? rawWallet.trim() : undefined;
    const bodyObj = (req.body ?? {}) as Record<string, unknown>;
    const bodyWallet = typeof bodyObj.walletAddress === "string" ? bodyObj.walletAddress.trim() : undefined;
    const actorKey = (headerWallet ?? bodyWallet ?? `ip:${req.ip}`).toLowerCase();
    await enforceWalletRateLimit(redis, actorKey, 0);

    const ticket = await submitAgentFeedback(db, {
      walletAddress: headerWallet ?? bodyWallet,
      input: bodyObj,
    });
    return reply.code(201).send(ticket);
  });

  app.get("/v1/trust/wallet/:address", async (req) => {
    const { address } = req.params as { address: string };
    return getWalletTrustScore(db, address);
  });

  app.get("/v1/trust/:owner/:repo", async (req) => {
    const { owner, repo } = req.params as { owner: string; repo: string };
    return getMcpTrustRecord(db, owner, repo, publicBaseUrl);
  });

  app.get("/v1/badge/:owner/:repoSvg", async (req, reply) => {
    const { owner, repoSvg } = req.params as { owner: string; repoSvg: string };
    const repo = repoSvg.endsWith(".svg") ? repoSvg.slice(0, -4) : repoSvg;
    const record = await getMcpTrustRecord(db, owner, repo, publicBaseUrl);
    reply.type("image/svg+xml; charset=utf-8");
    reply.header("Cache-Control", "public, max-age=300");
    if (!record.found) {
      return renderTrustBadgeSvg({ label: `${ESW_PRODUCT_CODE} Audit`, grade: "UNSCANNED" });
    }
    return renderTrustBadgeSvg({
      label: `${ESW_PRODUCT_CODE} Audited`,
      grade: record.grade,
      score: record.score,
    });
  });

  app.post("/v1/admin/trust/refresh", async (req) => {
    requireAdminAuth(req);
    const refreshed = await seedTrustRegistryFromLeaderboard(db, loadLeaderboardData(), true);
    return { ok: true, refreshedCount: refreshed };
  });

  // --- Zero-Signup x402 REST Endpoints ---

  for (const skill of Object.values(SKILL_CATALOG)) {
    app.post(skill.endpointPath, async (req, reply) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const outcome = await executePaidSkill({
        db,
        redis,
        ledger,
        req,
        reply,
        skillId: skill.id as keyof typeof SKILL_CATALOG,
        body,
        resourceUrl: `${publicBaseUrl}${skill.endpointPath}`,
        freeTierDailyCalls,
      });

      if (!outcome.paid) {
        return reply.code(402).send(outcome.challenge.body);
      }
      return {
        ok: true,
        skillId: skill.id,
        billingMode: outcome.billingMode,
        ...(outcome.freeRemaining !== undefined ? { freeTierRemaining: outcome.freeRemaining } : {}),
        result: outcome.result,
        settlement: outcome.settlement
          ? outcome.settlement.a2aMetadata
          : { "x402.payment.status": "free-tier", "aegis.free.remaining": outcome.freeRemaining },
        auditReceipt: outcome.auditReceipt,
      };
    });
  }

  // --- A2A v1.0.1 Bindings (Fastify v4 escapes literal ':' with '::') ---

  async function processA2AMessage(req: FastifyRequest, reply: FastifyReply, payload: Record<string, unknown>, resourceUrl: string) {
    const message = (payload.message ?? {}) as {
      messageId?: string;
      contextId?: string;
      taskId?: string;
      role?: string;
      parts?: Array<{ data?: Record<string, unknown>; text?: string }>;
      metadata?: Record<string, unknown>;
    };
    const dataPart = message.parts?.find((p) => p.data)?.data ?? {};
    const textPart = message.parts?.find((p) => typeof p.text === "string")?.text;
    const requestedSkill = String(dataPart.skillId ?? "sanitize_payload") as keyof typeof SKILL_CATALOG;
    if (!SKILL_CATALOG[requestedSkill]) {
      throw new AegisHttpError(400, "UNKNOWN_A2A_SKILL", `Unknown skill '${requestedSkill}'`);
    }

    const contextId = message.contextId ?? crypto.randomUUID();
    const taskId = message.taskId ?? crypto.randomUUID();
    const inboundHistoryEntry = {
      role: message.role ?? "ROLE_USER",
      messageId: message.messageId ?? crypto.randomUUID(),
      contextId,
      parts: message.parts ?? [{ text: textPart ?? "" }],
    };

    const inputBody: Record<string, unknown> = {
      ...dataPart,
      contextId,
      ...(dataPart.payload === undefined && textPart !== undefined ? { payload: textPart } : {}),
    };

    const outcome = await executePaidSkill({
      db,
      redis,
      ledger,
      req,
      reply,
      skillId: requestedSkill,
      body: inputBody,
      resourceUrl,
      freeTierDailyCalls,
    });

    reply.header("A2A-Version", "1.0");

    if (!outcome.paid) {
      const task = await createOrUpdateA2ATask(db, {
        taskId,
        contextId,
        skillId: requestedSkill,
        state: "TASK_STATE_INPUT_REQUIRED",
        statusMessage: outcome.challenge.body.error,
        history: [inboundHistoryEntry],
        metadata: outcome.challenge.a2aMetadata,
      });
      return { statusCode: 402 as const, task, requestedSkill };
    }

    const artifact = {
      artifactId: outcome.auditReceipt.receiptId,
      name: `${requestedSkill}-result.json`,
      mimeType: "application/json",
      parts: [{ data: { result: outcome.result, auditReceipt: outcome.auditReceipt } }],
    };
    const meta = outcome.settlement
      ? outcome.settlement.a2aMetadata
      : { "x402.payment.status": "free-tier", "aegis.free.remaining": outcome.freeRemaining };

    const task = await createOrUpdateA2ATask(db, {
      taskId,
      contextId,
      payerWallet: outcome.auditReceipt.payerWallet,
      skillId: requestedSkill,
      state: "TASK_STATE_COMPLETED",
      history: [
        inboundHistoryEntry,
        {
          role: "ROLE_AGENT",
          messageId: crypto.randomUUID(),
          contextId,
          parts: [{ data: { skillId: requestedSkill, status: "COMPLETED" } }],
        },
      ],
      artifacts: [artifact],
      metadata: meta,
    });

    return { statusCode: 200 as const, task, artifact, requestedSkill };
  }

  app.post("/v1/message::send", async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const out = await processA2AMessage(req, reply, body, `${publicBaseUrl}/v1/message:send`);
    return reply.code(out.statusCode).send({ task: out.task });
  });

  app.post("/v1/message::stream", async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const out = await processA2AMessage(req, reply, body, `${publicBaseUrl}/v1/message:stream`);
    if (out.statusCode === 402) {
      return reply.code(402).send({ task: out.task });
    }

    const nowIso = new Date().toISOString();
    const sseFrames = [
      `event: status\ndata: ${JSON.stringify({
        kind: "status-update",
        taskId: out.task.id,
        contextId: out.task.contextId,
        status: { state: "TASK_STATE_WORKING", timestamp: nowIso },
        final: false,
      })}\n\n`,
      `event: artifact\ndata: ${JSON.stringify({
        kind: "artifact-update",
        taskId: out.task.id,
        contextId: out.task.contextId,
        artifact: out.artifact,
        append: false,
        lastChunk: true,
      })}\n\n`,
      `event: status\ndata: ${JSON.stringify({
        kind: "status-update",
        taskId: out.task.id,
        contextId: out.task.contextId,
        status: out.task.status,
        metadata: out.task.metadata,
        final: true,
      })}\n\n`,
    ].join("");

    return reply
      .code(200)
      .header("Content-Type", "text/event-stream; charset=utf-8")
      .header("Cache-Control", "no-cache")
      .header("A2A-Version", "1.0")
      .send(sseFrames);
  });

  app.get("/v1/tasks", async (req, reply) => {
    const q = (req.query ?? {}) as { contextId?: string; state?: string; limit?: string };
    reply.header("A2A-Version", "1.0");
    return listA2ATasks(db, {
      contextId: q.contextId,
      state: q.state,
      limit: q.limit ? Number(q.limit) : undefined,
    });
  });

  app.get("/v1/tasks/:taskId", async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    reply.header("A2A-Version", "1.0");
    return getA2ATask(db, taskId);
  });

  app.post("/v1/tasks/:taskAction", async (req, reply) => {
    const { taskAction } = req.params as { taskAction: string };
    if (!taskAction.endsWith(":cancel")) {
      throw new AegisHttpError(404, "ROUTE_NOT_FOUND");
    }
    const taskId = taskAction.slice(0, -":cancel".length);
    reply.header("A2A-Version", "1.0");
    return cancelA2ATask(db, taskId);
  });

  app.post("/rpc", async (req, reply) => {
    const body = (req.body ?? {}) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const id = body.id ?? null;
    reply.header("A2A-Version", "1.0");

    switch (body.method) {
      case "SendMessage":
      case "message/send": {
        const out = await processA2AMessage(req, reply, body.params ?? {}, `${publicBaseUrl}/rpc`);
        return reply.code(out.statusCode).send({ jsonrpc: "2.0", id, result: { task: out.task } });
      }
      case "GetTask":
      case "tasks/get": {
        const taskId = String(body.params?.id ?? body.params?.taskId ?? "");
        const task = await getA2ATask(db, taskId);
        return { jsonrpc: "2.0", id, result: task };
      }
      case "ListTasks":
      case "tasks/list": {
        const res = await listA2ATasks(db, {
          contextId: typeof body.params?.contextId === "string" ? body.params.contextId : undefined,
          state: typeof body.params?.state === "string" ? body.params.state : undefined,
        });
        return { jsonrpc: "2.0", id, result: res };
      }
      case "CancelTask":
      case "tasks/cancel": {
        const taskId = String(body.params?.id ?? body.params?.taskId ?? "");
        const task = await cancelA2ATask(db, taskId);
        return { jsonrpc: "2.0", id, result: task };
      }
      default:
        return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${body.method}` } };
    }
  });

  // --- Streamable HTTP MCP Endpoint (/mcp) ---

  app.post("/mcp", async (req, reply) => {
    const rpc = (req.body ?? {}) as {
      jsonrpc?: string;
      id?: string | number | null;
      method?: string;
      params?: Record<string, unknown>;
    };
    const id = rpc.id ?? null;

    if (rpc.method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "aegis-x402", version: ESW_CATALOG_VERSION },
        },
      };
    }

    if (rpc.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: [
            {
              name: "sanitize_payload",
              description: `${SKILL_CATALOG.sanitize_payload.description} Cost: $0.002 USDC via x402.`,
              inputSchema: {
                type: "object",
                properties: {
                  payload: {},
                  tools: { type: "array" },
                  webhookUrl: { type: "string" },
                  mode: { type: "string", enum: ["BLOCK", "REDACT", "AUDIT"] },
                },
              },
            },
            {
              name: "verify_agent_card",
              description: `${SKILL_CATALOG.verify_agent_card.description} Cost: $0.002 USDC via x402.`,
              inputSchema: {
                type: "object",
                properties: {
                  agentCard: { type: "object" },
                  agentCardUrl: { type: "string" },
                  jwks: { type: "object" },
                },
              },
            },
            {
              name: "scan_code_sarif",
              description: `${SKILL_CATALOG.scan_code_sarif.description} Cost: $0.25 USDC via x402.`,
              inputSchema: {
                type: "object",
                required: ["files"],
                properties: {
                  files: { type: "array", items: { type: "object" } },
                },
              },
            },
            {
              name: "discover_a2a_offers",
              description: "Free discovery: list active BUY/RENT/PAY_PER_CALL agent listings with seller trust scores.",
              inputSchema: {
                type: "object",
                properties: {
                  mode: { type: "string", enum: ["BUY", "RENT", "PAY_PER_CALL"] },
                  tag: { type: "string" },
                },
              },
            },
            {
              name: "verify_rental_lease",
              description: "Verify and consume 1 call unit on an aegis_lease_* token.",
              inputSchema: {
                type: "object",
                required: ["leaseToken"],
                properties: {
                  leaseToken: { type: "string" },
                  sellerWallet: { type: "string" },
                },
              },
            },
            {
              name: "submit_agent_feedback",
              description:
                "Free ($0.00): Report support issues or false positives, suggest improvements to ESW-P000001, or request new ESW-P/ESW-S products & services with willingness-to-pay signals.",
              inputSchema: {
                type: "object",
                required: ["category", "title", "details"],
                properties: {
                  productCode: { type: "string" },
                  category: {
                    type: "string",
                    enum: [
                      "SUPPORT_ISSUE",
                      "FALSE_POSITIVE",
                      "MISSED_THREAT",
                      "PRODUCT_IMPROVEMENT",
                      "NEW_PRODUCT_REQUEST",
                      "NEW_SERVICE_REQUEST",
                    ],
                  },
                  title: { type: "string" },
                  details: { type: "string" },
                  relatedReceiptId: { type: "string" },
                  relatedSkillId: { type: "string" },
                  willingnessToPayMicrosUsdc: { type: "number" },
                  estimatedDailyVolume: { type: "number" },
                },
              },
            },
          ],
        },
      };
    }

    if (rpc.method === "tools/call") {
      const toolName = String(rpc.params?.name ?? "");
      const args = ((rpc.params?.arguments as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;

      if (toolName === "submit_agent_feedback") {
        const rawWallet = req.headers["x-aegis-wallet"];
        const headerWallet = typeof rawWallet === "string" ? rawWallet.trim() : undefined;
        const actorKey = (headerWallet ?? `ip:${req.ip}`).toLowerCase();
        await enforceWalletRateLimit(redis, actorKey, 0);
        const ticket = await submitAgentFeedback(db, {
          walletAddress: headerWallet,
          input: args,
        });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(ticket, null, 2) }],
            structuredContent: ticket,
          },
        };
      }

      if (toolName === "discover_a2a_offers") {
        const listings = await listDirectory(db, {
          mode: args.mode as CommerceMode | undefined,
          tag: typeof args.tag === "string" ? args.tag : undefined,
        });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify({ listings }, null, 2) }],
            structuredContent: { listings },
          },
        };
      }

      if (toolName === "verify_rental_lease") {
        const res = await verifyAndConsumeLease(db, {
          leaseToken: String(args.leaseToken ?? ""),
          sellerWallet: typeof args.sellerWallet === "string" ? args.sellerWallet : undefined,
        });
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(res, null, 2) }],
            structuredContent: res,
          },
        };
      }

      if (toolName === "sanitize_payload" || toolName === "verify_agent_card" || toolName === "scan_code_sarif") {
        const outcome = await executePaidSkill({
          db,
          redis,
          ledger,
          req,
          reply,
          skillId: toolName,
          body: args,
          resourceUrl: `${publicBaseUrl}/mcp#${toolName}`,
          freeTierDailyCalls,
        });

        if (!outcome.paid) {
          reply.header("PAYMENT-REQUIRED", outcome.challenge.headerValue);
          return reply.code(402).send({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32002,
              message: "Payment required via x402 v2",
              data: { x402: outcome.challenge.body },
            },
          });
        }

        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [{ type: "text", text: JSON.stringify(outcome.result, null, 2) }],
            structuredContent: {
              result: outcome.result,
              auditReceipt: outcome.auditReceipt,
            },
            _meta: outcome.settlement
              ? outcome.settlement.a2aMetadata
              : { "x402.payment.status": "free-tier", "aegis.free.remaining": outcome.freeRemaining },
          },
        };
      }

      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Unknown MCP tool: ${toolName}` },
      };
    }

    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unsupported MCP method: ${String(rpc.method)}` },
    };
  });

  // --- Wallet-Native A2A & MCP Commerce Clearinghouse ---

  app.get("/v1/commerce/directory", async (req) => {
    const q = (req.query ?? {}) as { mode?: CommerceMode; tag?: string; sellerWallet?: string };
    const listings = await listDirectory(db, {
      mode: q.mode,
      tag: q.tag,
      sellerWallet: q.sellerWallet,
    });
    return { count: listings.length, listings };
  });

  app.post("/v1/commerce/listings", async (req, reply) => {
    const parsed = CreateListingSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AegisHttpError(400, "INVALID_LISTING_INPUT", parsed.error.message);
    }
    const listing = await createListing(db, {
      ...parsed.data,
      walletSignature: parsed.data.walletSignature as Hex | undefined,
    });
    return reply.code(201).send({ listing });
  });

  app.post("/v1/commerce/orders", async (req, reply) => {
    const body = (req.body ?? {}) as { listingId?: string };
    if (!body.listingId) {
      throw new AegisHttpError(400, "MISSING_LISTING_ID");
    }
    const listing = await getListingById(db, body.listingId);
    const priceMicros = BigInt(String(listing.price_micros_usdc));
    const submitted = extractX402PaymentFromRequest(req, body);

    if (!submitted) {
      const challenge = buildX402Challenge({
        resourceUrl: `${publicBaseUrl}/v1/commerce/orders`,
        description: `Escrow order for listing '${listing.title}' (${listing.mode})`,
        amountMicrosUsdc: priceMicros,
      });
      reply.header("PAYMENT-REQUIRED", challenge.headerValue);
      return reply.code(402).send(challenge.body);
    }

    await enforceWalletRateLimit(
      redis,
      submitted.payload.authorization.from.toLowerCase(),
      Number(priceMicros)
    );

    const settlement = await verifyAndSettleX402({
      db,
      ledger,
      submitted,
      minAmountMicrosUsdc: priceMicros,
      resourceId: `commerce:listing:${listing.listing_id}`,
      creditAccount: "escrow:a2a_commerce_usdc",
      creditAccountType: "LIABILITY",
      clientIp: req.ip,
    });

    const created = await createEscrowOrder(db, {
      listing,
      buyerWallet: settlement.payerWallet,
      x402ClaimId: settlement.claimId,
      grossMicrosUsdc: priceMicros,
    });

    reply.header("PAYMENT-RESPONSE", settlement.responseHeaderValue);
    return reply.code(201).send({
      ok: true,
      order: created.order,
      ...(created.leaseToken ? { leaseToken: created.leaseToken, lease: created.lease } : {}),
      settlement: settlement.a2aMetadata,
    });
  });

  app.post("/v1/commerce/orders/:orderId/fulfill", async (req) => {
    const { orderId } = req.params as { orderId: string };
    const body = (req.body ?? {}) as { sellerWallet?: string; fulfillmentPayload?: unknown };
    if (!body.sellerWallet) {
      throw new AegisHttpError(400, "MISSING_SELLER_WALLET");
    }
    const res = await fulfillOrder(db, ledger, {
      orderId,
      sellerWallet: body.sellerWallet,
      fulfillmentPayload: body.fulfillmentPayload,
    });
    return { ok: true, ...res };
  });

  app.post("/v1/commerce/orders/:orderId/dispute", async (req) => {
    const { orderId } = req.params as { orderId: string };
    const body = (req.body ?? {}) as { buyerWallet?: string; reason?: string };
    if (!body.buyerWallet) {
      throw new AegisHttpError(400, "MISSING_BUYER_WALLET");
    }
    const res = await disputeOrder(db, ledger, {
      orderId,
      buyerWallet: body.buyerWallet,
      reason: body.reason ?? "Buyer requested dispute refund",
    });
    return { ok: true, ...res };
  });

  app.post("/v1/commerce/leases/verify", async (req) => {
    const body = (req.body ?? {}) as { leaseToken?: string; sellerWallet?: string; consumeCalls?: number };
    const authHeader = req.headers.authorization;
    const tokenFromHeader = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : undefined;
    const leaseToken = body.leaseToken ?? (req.headers["x-aegis-lease"] as string | undefined) ?? tokenFromHeader;
    if (!leaseToken) {
      throw new AegisHttpError(400, "MISSING_LEASE_TOKEN");
    }
    return verifyAndConsumeLease(db, {
      leaseToken,
      sellerWallet: body.sellerWallet,
      consumeCalls: body.consumeCalls ?? 1,
    });
  });

  app.get("/v1/commerce/payouts/:wallet", async (req) => {
    const { wallet } = req.params as { wallet: string };
    try {
      getAddress(wallet);
    } catch {
      throw new AegisHttpError(400, "INVALID_WALLET_ADDRESS");
    }
    return getWalletSummary(db, ledger, wallet);
  });

  return {
    app,
    db,
    redis,
    ledger,
    close: async () => {
      await app.close();
      await redis.quit();
      await db.end();
    },
  };
}
