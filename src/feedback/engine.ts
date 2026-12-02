import type { Pool } from "pg";
import { getAddress } from "viem";
import { z } from "zod";
import { ESW_PRODUCT_CODE } from "../config.js";
import { AegisHttpError } from "../errors.js";
import { runSanitizePayload } from "../skills/engine.js";

export const AgentFeedbackInputSchema = z.object({
  productCode: z.string().min(3).max(32).default(ESW_PRODUCT_CODE),
  category: z.enum([
    "SUPPORT_ISSUE",
    "FALSE_POSITIVE",
    "MISSED_THREAT",
    "PRODUCT_IMPROVEMENT",
    "NEW_PRODUCT_REQUEST",
    "NEW_SERVICE_REQUEST",
  ]),
  title: z.string().min(3).max(160),
  details: z.string().min(5).max(4000),
  relatedReceiptId: z.string().max(120).optional(),
  relatedSkillId: z.string().max(80).optional(),
  willingnessToPayMicrosUsdc: z.coerce.number().int().min(0).max(1_000_000_000).optional(),
  estimatedDailyVolume: z.coerce.number().int().min(0).max(100_000_000).optional(),
});

function supportGuidanceForCategory(category: z.infer<typeof AgentFeedbackInputSchema>["category"]): string {
  switch (category) {
    case "SUPPORT_ISSUE":
      return "Support ticket logged. Verify X-Aegis-Wallet or PAYMENT-SIGNATURE headers, and inspect /health for active chainId & usdcContract.";
    case "FALSE_POSITIVE":
      return "False-positive report queued for detector tuning. If possible, attach mode='REDACT' or preset='BALANCED' until reviewed.";
    case "MISSED_THREAT":
      return "Missed-threat sample prioritized for de-obfuscation & rule updates in the next ESW-P000001 release.";
    case "PRODUCT_IMPROVEMENT":
      return "Feature improvement logged on the ESW-P000001 roadmap with your stated demand signals.";
    case "NEW_PRODUCT_REQUEST":
      return "New ESW-P product demand signal recorded for Ecosystem Services World catalog prioritization.";
    case "NEW_SERVICE_REQUEST":
      return "New ESW-S service demand signal recorded for Ecosystem Services World clearinghouse prioritization.";
  }
}

/**
 * Validates, sanitizes (dogfooding ESW-P000001 REDACT), and stores an agent support ticket or product demand signal.
 */
export async function submitAgentFeedback(
  db: Pool,
  params: { walletAddress?: string; input: unknown }
) {
  const parsed = AgentFeedbackInputSchema.safeParse(params.input);
  if (!parsed.success) {
    throw new AegisHttpError(400, "INVALID_FEEDBACK_PAYLOAD", parsed.error.message);
  }

  let normalizedWallet: string | null = null;
  if (params.walletAddress && params.walletAddress.trim().length > 0) {
    try {
      normalizedWallet = getAddress(params.walletAddress.trim());
    } catch {
      throw new AegisHttpError(400, "INVALID_X_AEGIS_WALLET");
    }
  }

  const data = parsed.data;
  const sanitized = await runSanitizePayload({
    payload: { title: data.title, details: data.details },
    mode: "REDACT",
    blockPromptInjection: false,
    checkShellAndPath: false,
  });

  const clean = (sanitized.sanitizedPayload ?? { title: data.title, details: data.details }) as {
    title?: string;
    details?: string;
  };
  const cleanTitle = String(clean.title ?? data.title).slice(0, 160);
  const cleanDetails = String(clean.details ?? data.details).slice(0, 4000);

  const { rows } = await db.query<{
    feedback_id: string;
    product_code: string;
    category: string;
    sanitization_decision: string;
    status: string;
    created_at: Date;
  }>(
    `INSERT INTO agent_feedback
       (wallet_address, product_code, category, title, details, related_receipt_id, related_skill_id,
        willingness_to_pay_micros, estimated_daily_volume, sanitization_decision, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'OPEN')
     RETURNING feedback_id, product_code, category, sanitization_decision, status, created_at`,
    [
      normalizedWallet,
      data.productCode,
      data.category,
      cleanTitle,
      cleanDetails,
      data.relatedReceiptId ?? null,
      data.relatedSkillId ?? null,
      data.willingnessToPayMicrosUsdc ?? null,
      data.estimatedDailyVolume ?? null,
      sanitized.decision,
    ]
  );

  const row = rows[0];
  return {
    ok: true,
    ticketId: row.feedback_id,
    productCode: row.product_code,
    category: row.category,
    status: row.status,
    sanitizationDecision: row.sanitization_decision,
    supportGuidance: supportGuidanceForCategory(data.category),
    createdAt: row.created_at,
  };
}
