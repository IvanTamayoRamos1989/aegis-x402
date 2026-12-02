import type { Pool } from "pg";
import { getAddress } from "viem";
import { AegisHttpError } from "../errors.js";

export interface LeaderboardEntryInput {
  name?: string;
  repo?: string;
  repoUrl?: string;
  category?: string;
  stars?: number;
  sourceMode?: string;
  score?: number;
  grade?: string;
  errorCount?: number;
  warningCount?: number;
  rulesTriggered?: string[];
}

function escapeXml(val: string): string {
  return val
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function verdictFromScore(score: number): "TRUSTED" | "CAUTION" | "HIGH_RISK" {
  if (score >= 80) return "TRUSTED";
  if (score >= 60) return "CAUTION";
  return "HIGH_RISK";
}

function badgeColorForGrade(grade: string): string {
  const letter = (grade || "U")[0].toUpperCase();
  if (letter === "A") return "#10b981";
  if (letter === "B" || letter === "C") return "#f59e0b";
  if (letter === "D" || letter === "F") return "#ef4444";
  return "#64748b";
}

/**
 * Seeds or refreshes mcp_trust_registry from the bundled SARIF leaderboard snapshot.
 */
export async function seedTrustRegistryFromLeaderboard(
  db: Pool,
  leaderboardData: Record<string, unknown>,
  forceUpdate = false
): Promise<number> {
  const entries = (leaderboardData.entries ?? []) as LeaderboardEntryInput[];
  let upserted = 0;

  for (const e of entries) {
    const repoSlug = String(e.repo ?? "").trim();
    if (!repoSlug) continue;

    const sql = forceUpdate
      ? `INSERT INTO mcp_trust_registry
           (repo_slug, server_name, repo_url, category, stars, score, grade, error_count, warning_count, rules_triggered, source_mode, scanned_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11, now())
         ON CONFLICT (repo_slug) DO UPDATE SET
           server_name = EXCLUDED.server_name,
           repo_url = EXCLUDED.repo_url,
           category = EXCLUDED.category,
           stars = EXCLUDED.stars,
           score = EXCLUDED.score,
           grade = EXCLUDED.grade,
           error_count = EXCLUDED.error_count,
           warning_count = EXCLUDED.warning_count,
           rules_triggered = EXCLUDED.rules_triggered,
           source_mode = EXCLUDED.source_mode,
           scanned_at = now()`
      : `INSERT INTO mcp_trust_registry
           (repo_slug, server_name, repo_url, category, stars, score, grade, error_count, warning_count, rules_triggered, source_mode, scanned_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::text[], $11, now())
         ON CONFLICT (repo_slug) DO NOTHING`;

    const res = await db.query(sql, [
      repoSlug,
      String(e.name ?? repoSlug),
      e.repoUrl ?? `https://github.com/${repoSlug}`,
      String(e.category ?? "MCP Server"),
      Math.max(0, Number(e.stars ?? 0)),
      Math.min(100, Math.max(0, Number(e.score ?? 0))),
      String(e.grade ?? "A"),
      Math.max(0, Number(e.errorCount ?? 0)),
      Math.max(0, Number(e.warningCount ?? 0)),
      Array.isArray(e.rulesTriggered) ? e.rulesTriggered : [],
      String(e.sourceMode ?? "static-audit"),
    ]);
    upserted += res.rowCount ?? 0;
  }

  return upserted;
}

/**
 * Looks up an audited MCP repository by owner/repo in mcp_trust_registry.
 */
export async function getMcpTrustRecord(
  db: Pool,
  owner: string,
  repo: string,
  publicBaseUrl: string
) {
  const slug = `${owner}/${repo}`;
  const { rows } = await db.query<{
    repo_slug: string;
    server_name: string;
    repo_url: string | null;
    category: string;
    stars: number;
    score: number;
    grade: string;
    error_count: number;
    warning_count: number;
    rules_triggered: string[];
    source_mode: string;
    scanned_at: Date;
  }>(
    `SELECT repo_slug, server_name, repo_url, category, stars, score, grade,
            error_count, warning_count, rules_triggered, source_mode, scanned_at
     FROM mcp_trust_registry
     WHERE lower(repo_slug) = lower($1)
     LIMIT 1`,
    [slug]
  );

  const row = rows[0];
  const base = publicBaseUrl.replace(/\/$/, "");
  if (!row) {
    return {
      found: false as const,
      repoSlug: slug,
      verdict: "UNSCANNED" as const,
      badgeUrl: `${base}/v1/badge/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}.svg`,
      scanHint: `Submit files to POST ${base}/v1/x402/scan-sarif ($0.25 USDC) to generate a signed SARIF 2.1.0 audit.`,
    };
  }

  return {
    found: true as const,
    repoSlug: row.repo_slug,
    serverName: row.server_name,
    repoUrl: row.repo_url,
    category: row.category,
    stars: Number(row.stars),
    score: Number(row.score),
    grade: row.grade,
    verdict: verdictFromScore(Number(row.score)),
    errorCount: Number(row.error_count),
    warningCount: Number(row.warning_count),
    rulesTriggered: row.rules_triggered ?? [],
    sourceMode: row.source_mode,
    scannedAt: row.scanned_at,
    badgeUrl: `${base}/v1/badge/${row.repo_slug}.svg`,
  };
}

/**
 * Computes a live agent wallet reputation & credit trust profile from firewall receipts and escrow history.
 */
export async function getWalletTrustScore(db: Pool, rawAddress: string) {
  let walletAddress: string;
  try {
    walletAddress = getAddress(rawAddress);
  } catch {
    throw new AegisHttpError(400, "INVALID_WALLET_ADDRESS");
  }

  const [walletRes, receiptRes, orderRes] = await Promise.all([
    db.query<{
      trust_score: number;
      total_spent_micros: string;
      total_earned_micros: string;
      first_seen_at: Date;
      last_seen_at: Date;
    }>(
      `SELECT trust_score, total_spent_micros::text, total_earned_micros::text, first_seen_at, last_seen_at
       FROM wallets WHERE lower(wallet_address) = lower($1)`,
      [walletAddress]
    ),
    db.query<{ total: number; flagged: number }>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE decision IN ('DENY','BLOCK','REDACTED','REDACT'))::int AS flagged
       FROM audit_receipts WHERE lower(payer_wallet) = lower($1)`,
      [walletAddress]
    ),
    db.query<{ fulfilled_seller: number; disputed_seller: number; fulfilled_buyer: number }>(
      `SELECT COUNT(*) FILTER (WHERE lower(seller_wallet) = lower($1) AND status = 'FULFILLED')::int AS fulfilled_seller,
              COUNT(*) FILTER (WHERE lower(seller_wallet) = lower($1) AND status = 'DISPUTED_REFUNDED')::int AS disputed_seller,
              COUNT(*) FILTER (WHERE lower(buyer_wallet) = lower($1) AND status = 'FULFILLED')::int AS fulfilled_buyer
       FROM commerce_orders`,
      [walletAddress]
    ),
  ]);

  const w = walletRes.rows[0];
  const receiptsTotal = Number(receiptRes.rows[0]?.total ?? 0);
  const receiptsFlagged = Number(receiptRes.rows[0]?.flagged ?? 0);
  const fulfilledSeller = Number(orderRes.rows[0]?.fulfilled_seller ?? 0);
  const disputedSeller = Number(orderRes.rows[0]?.disputed_seller ?? 0);
  const fulfilledBuyer = Number(orderRes.rows[0]?.fulfilled_buyer ?? 0);

  const baseScore = w ? Number(w.trust_score) : 50;
  const threatRate = receiptsTotal > 0 ? receiptsFlagged / receiptsTotal : 0;
  const computedScore = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        baseScore +
          Math.min(15, fulfilledSeller * 3 + fulfilledBuyer * 2) -
          disputedSeller * 20 -
          threatRate * 25
      )
    )
  );

  return {
    walletAddress,
    known: Boolean(w),
    trustScore: w ? computedScore : null,
    verdict: !w ? ("UNKNOWN" as const) : verdictFromScore(computedScore),
    telemetry: {
      totalSpentMicrosUsdc: w?.total_spent_micros ?? "0",
      totalEarnedMicrosUsdc: w?.total_earned_micros ?? "0",
      auditReceiptsTotal: receiptsTotal,
      threatsFlagged: receiptsFlagged,
      sellerOrdersFulfilled: fulfilledSeller,
      sellerOrdersDisputed: disputedSeller,
      buyerOrdersFulfilled: fulfilledBuyer,
      firstSeenAt: w?.first_seen_at ?? null,
      lastSeenAt: w?.last_seen_at ?? null,
    },
  };
}

/**
 * Renders a shields.io-style SVG badge suitable for embedding in GitHub READMEs and agent portals.
 */
export function renderTrustBadgeSvg(params: { label: string; grade: string; score?: number }): string {
  const leftText = escapeXml(params.label);
  const rightText = escapeXml(
    params.score !== undefined ? `Grade ${params.grade} · ${params.score}/100` : params.grade
  );
  const color = badgeColorForGrade(params.grade);

  const leftWidth = Math.max(82, params.label.length * 7 + 16);
  const rightWidth = Math.max(76, (params.score !== undefined ? `Grade ${params.grade} · ${params.score}/100` : params.grade).length * 6.8 + 18);
  const totalWidth = Math.round(leftWidth + rightWidth);
  const leftCenter = Math.round(leftWidth / 2);
  const rightCenter = Math.round(leftWidth + rightWidth / 2);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${leftText}: ${rightText}">
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="20" rx="3" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${Math.round(leftWidth)}" height="20" fill="#0f172a"/>
    <rect x="${Math.round(leftWidth)}" width="${Math.round(rightWidth)}" height="20" fill="${color}"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">
    <text x="${leftCenter}" y="14" fill="#e2e8f0">${leftText}</text>
    <text x="${rightCenter}" y="14" fill="#ffffff" font-weight="bold">${rightText}</text>
  </g>
</svg>`;
}
