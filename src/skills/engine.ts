import crypto from "node:crypto";
import dns from "node:dns/promises";
import { keyring, verifyAgentCardJws } from "../crypto/jcs-jws.js";
import { AegisHttpError } from "../errors.js";
import {
  inspectMcpToolsList,
  inspectPayload,
  resolveInspectionPolicy,
  type DlpAction,
  type PolicyPreset,
} from "../policy/engine.js";
import { assertSafeExternalUrl } from "../security/guards.js";

export interface SanitizeInput {
  payload?: unknown;
  tools?: Array<Record<string, unknown>>;
  webhookUrl?: string;
  mode?: DlpAction;
  preset?: PolicyPreset;
  blockPromptInjection?: boolean;
  checkShellAndPath?: boolean;
  customBlockPatterns?: string[];
}

export async function runSanitizePayload(input: SanitizeInput) {
  const policy = resolveInspectionPolicy({
    mode: input.mode,
    preset: input.preset,
    blockPromptInjection: input.blockPromptInjection,
    customBlockPatterns: input.customBlockPatterns,
  });

  const payloadResult =
    input.payload !== undefined
      ? inspectPayload(input.payload, policy, { checkShellAndPath: input.checkShellAndPath ?? true })
      : {
          decision: "ALLOW" as const,
          findings: [],
          sanitizedPayload: undefined,
          riskScore: 0,
          owaspTags: [],
          obfuscationFlags: [],
        };

  const toolsResult = Array.isArray(input.tools)
    ? inspectMcpToolsList(input.tools, policy)
    : undefined;

  let webhookCheck: { safe: boolean; detail: string } | undefined;
  if (typeof input.webhookUrl === "string" && input.webhookUrl.length > 0) {
    try {
      await assertSafeExternalUrl(input.webhookUrl, false);
      webhookCheck = { safe: true, detail: "PUBLIC_HTTPS_VERIFIED" };
    } catch (err) {
      webhookCheck = { safe: false, detail: err instanceof Error ? err.message : "SSRF_REJECTED" };
    }
  }

  const allFindings = [...payloadResult.findings, ...(toolsResult?.findings ?? [])];
  let finalDecision: "ALLOW" | "REDACTED" | "DENY" = payloadResult.decision;
  if (webhookCheck && !webhookCheck.safe) {
    finalDecision = "DENY";
  } else if (toolsResult?.decision === "DENY") {
    finalDecision = "DENY";
  } else if (toolsResult?.decision === "REDACTED" && finalDecision === "ALLOW") {
    finalDecision = "REDACTED";
  }

  return {
    decision: finalDecision,
    riskScore: Math.min(100, payloadResult.riskScore + (toolsResult?.findings.length ? 45 : 0)),
    owaspTags: Array.from(
      new Set([
        ...payloadResult.owaspTags,
        ...((toolsResult?.findings.map((f) => f.owaspTag).filter(Boolean) as string[] | undefined) ?? []),
      ])
    ),
    obfuscationFlags: payloadResult.obfuscationFlags,
    findings: allFindings,
    ...(input.payload !== undefined ? { sanitizedPayload: payloadResult.sanitizedPayload } : {}),
    ...(toolsResult ? { sanitizedTools: toolsResult.sanitizedTools } : {}),
    ...(webhookCheck ? { webhookCheck } : {}),
  };
}

export async function runVerifyAgentCard(input: {
  agentCard?: Record<string, unknown>;
  agentCardUrl?: string;
  jwks?: { keys?: Array<crypto.JsonWebKey & { kid?: string }> };
}) {
  let card = input.agentCard;
  let domainHost = "";

  if (!card && typeof input.agentCardUrl === "string") {
    const safeUrl = await assertSafeExternalUrl(input.agentCardUrl, true);
    domainHost = safeUrl.hostname;
    const resp = await fetch(safeUrl.toString(), { redirect: "error", signal: AbortSignal.timeout(5_000) });
    if (!resp.ok) {
      throw new AegisHttpError(502, "UPSTREAM_AGENT_CARD_FETCH_FAILED", `Status ${resp.status}`);
    }
    card = (await resp.json()) as Record<string, unknown>;
  }
  if (!card || typeof card !== "object") {
    throw new AegisHttpError(400, "MISSING_AGENT_CARD_OR_URL");
  }

  let jwsCheck: { valid: boolean; reason?: string } = { valid: false, reason: "NO_JWKS_OR_JKU_FOUND" };
  const sigs = card.signatures as Array<{ protected?: string; signature?: string }> | undefined;
  if (Array.isArray(sigs) && sigs[0]?.protected) {
    const header = JSON.parse(Buffer.from(sigs[0].protected, "base64url").toString("utf8")) as {
      jku?: string;
      kid?: string;
    };

    let jwks = input.jwks;
    if (!jwks && header.jku) {
      const jwksUrl = await assertSafeExternalUrl(header.jku, true);
      const jwksResp = await fetch(jwksUrl.toString(), { redirect: "error", signal: AbortSignal.timeout(5_000) });
      if (jwksResp.ok) {
        jwks = (await jwksResp.json()) as { keys?: Array<crypto.JsonWebKey & { kid?: string }> };
      }
    }

    const matchedKey = jwks?.keys?.find((k) => !header.kid || k.kid === header.kid) ?? jwks?.keys?.[0];
    if (matchedKey) {
      jwsCheck = verifyAgentCardJws(card, matchedKey);
    }
  }

  let agentPinDnsAnchored = false;
  if (domainHost && domainHost !== "localhost" && domainHost !== "127.0.0.1") {
    try {
      const txt = await dns.resolveTxt(`_agentpin.${domainHost}`);
      agentPinDnsAnchored = txt.flat().some((entry) => entry.includes("v=agentpin1"));
    } catch {
      agentPinDnsAnchored = false;
    }
  }

  const cardSafety = inspectPayload(
    { name: card.name, description: card.description, skills: card.skills },
    resolveInspectionPolicy({ preset: "STRICT" })
  );

  const verdict = jwsCheck.valid && cardSafety.decision === "ALLOW" ? "TRUSTED" : "UNTRUSTED";

  return {
    verdict,
    jwsSignature: jwsCheck,
    agentPinDnsAnchored,
    safetyDecision: cardSafety.decision,
    safetyFindings: cardSafety.findings,
    checkedAt: new Date().toISOString(),
  };
}

function buildSarifFinding(p: { ruleId: string; level: "error" | "warning"; message: string; uri: string; line: number }) {
  const fingerprint = crypto
    .createHash("sha256")
    .update(`${p.ruleId}:${p.uri}:${p.line}`)
    .digest("hex")
    .slice(0, 32);
  return {
    ruleId: p.ruleId,
    level: p.level,
    message: { text: p.message },
    locations: [
      {
        physicalLocation: {
          artifactLocation: { uri: p.uri },
          region: { startLine: p.line },
        },
      },
    ],
    partialFingerprints: { primaryLocationLineHash: fingerprint },
  };
}

export async function runScanCodeSarif(input: {
  files: Array<{ path: string; content: string }>;
}) {
  const files = Array.isArray(input.files) ? input.files : [];
  const results: Array<Record<string, unknown>> = [];

  for (const file of files) {
    const lines = String(file.content ?? "").split(/\r?\n/);

    if (file.path.endsWith(".swift")) {
      lines.forEach((line, idx) => {
        if (/struct\s+\w+\s*:\s*.*(?:AppIntent|ToolIntent)/.test(line)) {
          const windowText = lines.slice(idx, Math.min(lines.length, idx + 30)).join("\n");
          if (!/authenticationPolicy\s*=\s*\.requiresAuthentication/.test(windowText)) {
            results.push(
              buildSarifFinding({
                ruleId: "AGSEC-IOS-001",
                level: "error",
                message: "AppIntent/ToolIntent lacks explicit 'authenticationPolicy = .requiresAuthentication'.",
                uri: file.path,
                line: idx + 1,
              })
            );
          }
        }
      });
    }

    if (file.path.endsWith(".kt")) {
      lines.forEach((line, idx) => {
        if (/@AppFunction/.test(line)) {
          const prevLines = lines.slice(Math.max(0, idx - 6), idx).join("\n");
          if (!/\/\*\*/.test(prevLines)) {
            results.push(
              buildSarifFinding({
                ruleId: "AGSEC-AND-001",
                level: "error",
                message: "@AppFunction lacks required contractual KDoc block.",
                uri: file.path,
                line: idx + 1,
              })
            );
          }
        }
      });
    }

    if (/\.(ts|js|mjs|cjs|py)$/.test(file.path)) {
      lines.forEach((line, idx) => {
        if (/(child_process\.exec|execSync\(|subprocess\.(?:Popen|run|call).*shell\s*=\s*True|os\.system\()/.test(line)) {
          results.push(
            buildSarifFinding({
              ruleId: "AGSEC-MCP-CMD",
              level: "error",
              message: "Shell command execution sink detected in MCP/agent source (OWASP ASI05).",
              uri: file.path,
              line: idx + 1,
            })
          );
        }
        if (/(?:fetch\(|axios\.(?:get|post)\(|requests\.(?:get|post)\()\s*(?:req\.|args\.|params\.|input\.|url\b)/.test(line)) {
          const ctxWindow = lines.slice(Math.max(0, idx - 5), Math.min(lines.length, idx + 2)).join("\n");
          if (!/(assertSafeExternalUrl|isPrivateOrReservedIp|allowlist|validateUrl)/i.test(ctxWindow)) {
            results.push(
              buildSarifFinding({
                ruleId: "AGSEC-MCP-SSRF",
                level: "warning",
                message: "Outbound HTTP fetch using untrusted input without SSRF guard (OWASP ASI02).",
                uri: file.path,
                line: idx + 1,
              })
            );
          }
        }
        if (/\b(?:AKIA[0-9A-Z]{16}|sk_live_[0-9a-zA-Z]{16,}|ghp_[A-Za-z0-9_]{20,}|sk-ant-api03-[A-Za-z0-9_-]{20,})\b/.test(line)) {
          results.push(
            buildSarifFinding({
              ruleId: "AGSEC-MCP-SECRET",
              level: "error",
              message: "Hardcoded API credential/secret detected in source code (OWASP ASI03).",
              uri: file.path,
              line: idx + 1,
            })
          );
        }
        if (/(?:\beval\(|\bnew\s+Function\(|pickle\.loads\(|yaml\.load\([^,)]*\))/.test(line)) {
          results.push(
            buildSarifFinding({
              ruleId: "AGSEC-MCP-EVAL",
              level: "error",
              message: "Dynamic code execution or unsafe deserialization detected (OWASP ASI05).",
              uri: file.path,
              line: idx + 1,
            })
          );
        }
      });
    }
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "Aegis-x402 Static Security Scanner",
            version: "1.0.0",
          },
        },
        results,
      },
    ],
  };
}

export function runAttestReceipt(params: {
  payerWallet: string;
  action: string;
  payload: unknown;
  outcome?: string;
}) {
  const payloadSha256 = crypto
    .createHash("sha256")
    .update(typeof params.payload === "string" ? params.payload : JSON.stringify(params.payload ?? {}))
    .digest("hex");

  const attestation = {
    issuer: "aegis-x402",
    payerWallet: params.payerWallet,
    action: params.action,
    payloadSha256,
    outcome: params.outcome ?? "VERIFIED",
    issuedAt: new Date().toISOString(),
  };

  return {
    attestation,
    ed25519Signature: keyring.signReceiptEd25519(attestation),
  };
}

export async function runDelegateVerifiedTask(input: Record<string, unknown>) {
  const peerAgentCard = input.peerAgentCard as Record<string, unknown> | undefined;
  const peerAgentCardUrl = typeof input.peerAgentCardUrl === "string" ? input.peerAgentCardUrl : undefined;
  const peerJwks = input.peerJwks as { keys?: Array<crypto.JsonWebKey & { kid?: string }> } | undefined;
  const requireSignedCard = input.requireSignedCard !== false;
  const contextId = typeof input.contextId === "string" ? input.contextId : crypto.randomUUID();
  const messagePayload = (input.message ?? input.payload ?? {}) as Record<string, unknown>;

  let resolvedCard = peerAgentCard;
  if (!resolvedCard && peerAgentCardUrl) {
    const safeCardUrl = await assertSafeExternalUrl(peerAgentCardUrl, true);
    const resp = await fetch(safeCardUrl.toString(), { redirect: "error", signal: AbortSignal.timeout(5_000) });
    if (!resp.ok) {
      throw new AegisHttpError(502, "PEER_AGENT_CARD_FETCH_FAILED", `Status ${resp.status}`);
    }
    resolvedCard = (await resp.json()) as Record<string, unknown>;
  }

  const cardCheck = await runVerifyAgentCard({
    agentCard: resolvedCard,
    agentCardUrl: resolvedCard ? undefined : peerAgentCardUrl,
    jwks: peerJwks,
  });

  if (requireSignedCard && cardCheck.verdict !== "TRUSTED") {
    return {
      decision: "DENY",
      reason: "UNTRUSTED_PEER_AGENT_CARD",
      contextId,
      peerCardVerdict: cardCheck,
    };
  }

  const outboundSafety = await runSanitizePayload({
    payload: messagePayload,
    mode: "BLOCK",
    blockPromptInjection: true,
    checkShellAndPath: true,
  });

  if (outboundSafety.decision !== "ALLOW") {
    return {
      decision: "DENY",
      reason: "OUTBOUND_PAYLOAD_BLOCKED",
      contextId,
      peerCardVerdict: cardCheck,
      outboundSafety,
    };
  }

  const card = resolvedCard ?? {};
  const interfaces = card.supportedInterfaces as Array<{ protocolBinding?: string; url?: string }> | undefined;
  const httpInterface = interfaces?.find((i) => i.protocolBinding === "HTTP+JSON" && typeof i.url === "string")?.url;
  let sendUrl = httpInterface
    ? `${httpInterface.replace(/\/$/, "")}/message:send`
    : typeof card.url === "string"
    ? `${card.url.replace(/\/$/, "")}/v1/message:send`
    : undefined;

  if (!sendUrl) {
    throw new AegisHttpError(400, "PEER_CARD_MISSING_HTTP_INTERFACE");
  }

  const safeSendUrl = await assertSafeExternalUrl(sendUrl, true);
  sendUrl = safeSendUrl.toString();

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "A2A-Version": "1.0",
  };
  if (typeof input.peerPaymentSignature === "string") {
    headers["PAYMENT-SIGNATURE"] = input.peerPaymentSignature;
  }
  if (typeof input.peerWalletHeader === "string") {
    headers["X-Aegis-Wallet"] = input.peerWalletHeader;
  }

  const outboundMessage = messagePayload.parts
    ? {
        role: "ROLE_USER",
        messageId: crypto.randomUUID(),
        contextId,
        ...messagePayload,
      }
    : {
        role: "ROLE_USER",
        messageId: crypto.randomUUID(),
        contextId,
        parts: [{ data: messagePayload }],
      };

  const peerResp = await fetch(sendUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ message: outboundMessage }),
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });

  const peerJson = (await peerResp.json().catch(() => ({}))) as Record<string, unknown>;
  const inboundSafety = await runSanitizePayload({
    payload: peerJson,
    mode: "REDACT",
    blockPromptInjection: true,
    checkShellAndPath: false,
  });

  return {
    decision: inboundSafety.decision === "DENY" ? "DENY" : "ALLOW",
    contextId,
    peerCardVerdict: cardCheck,
    outboundSafety,
    peerEndpoint: sendUrl,
    peerStatus: peerResp.status,
    peerResponse: inboundSafety.decision === "DENY" ? null : inboundSafety.sanitizedPayload,
    inboundSafety,
  };
}
