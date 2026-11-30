import { TtlCache } from "./cache.js";
import { UNICODE_SMUGGLING_RX, normalizeAndDeobfuscate } from "./deobfuscate.js";
import {
  HTML_IMG_EXFIL_RX,
  MARKDOWN_EXFIL_RX,
  PATH_TRAVERSAL_RX,
  PII_PATTERNS,
  PROMPT_INJECTION_REGEXES,
  SECRET_PATTERNS,
  SHELL_INJECTION_RX,
  SQL_INJECTION_RX,
  SSRF_IN_ARGS_RX,
  detectHighEntropyAssignedSecrets,
  passesIbanMod97,
  passesLuhn,
  passesSpanishDniNie,
} from "./detectors.js";

export { passesIbanMod97, passesLuhn, passesSpanishDniNie, normalizeAndDeobfuscate };

export type DlpAction = "BLOCK" | "REDACT" | "AUDIT";
export type PolicyPreset = "STRICT" | "BALANCED" | "REDACT" | "AUDIT";

export interface InspectionPolicy {
  dlpAction: DlpAction;
  blockPromptInjection: boolean;
  blockSsrfWebhooks: boolean;
  customBlockPatterns: string[];
}

export interface PolicyFinding {
  category:
    | "PCI_PAN"
    | "IBAN"
    | "SECRET"
    | "PII"
    | "PROMPT_INJECTION"
    | "UNICODE_SMUGGLING"
    | "MARKDOWN_EXFILTRATION"
    | "SHELL_INJECTION"
    | "SQL_INJECTION"
    | "SSRF_IN_ARGS"
    | "PATH_TRAVERSAL"
    | "CUSTOM_PATTERN"
    | "MCP_TOOL_POISONING";
  severity: "CRITICAL" | "HIGH" | "MEDIUM";
  detail: string;
  count: number;
  owaspTag?: string;
}

export const POLICY_PRESETS: Record<PolicyPreset, InspectionPolicy> = {
  STRICT: {
    dlpAction: "BLOCK",
    blockPromptInjection: true,
    blockSsrfWebhooks: true,
    customBlockPatterns: [],
  },
  BALANCED: {
    dlpAction: "BLOCK",
    blockPromptInjection: true,
    blockSsrfWebhooks: true,
    customBlockPatterns: [],
  },
  REDACT: {
    dlpAction: "REDACT",
    blockPromptInjection: true,
    blockSsrfWebhooks: true,
    customBlockPatterns: [],
  },
  AUDIT: {
    dlpAction: "AUDIT",
    blockPromptInjection: false,
    blockSsrfWebhooks: true,
    customBlockPatterns: [],
  },
};

export function resolveInspectionPolicy(opts?: {
  mode?: DlpAction;
  preset?: PolicyPreset;
  blockPromptInjection?: boolean;
  customBlockPatterns?: string[];
}): InspectionPolicy {
  const base = opts?.preset ? { ...POLICY_PRESETS[opts.preset] } : { ...POLICY_PRESETS.BALANCED };
  return {
    dlpAction: opts?.mode ?? base.dlpAction,
    blockPromptInjection: opts?.blockPromptInjection ?? base.blockPromptInjection,
    blockSsrfWebhooks: base.blockSsrfWebhooks,
    customBlockPatterns: opts?.customBlockPatterns ?? base.customBlockPatterns,
  };
}

const regexCache = new TtlCache<string, RegExp>(60_000, 500);

function getCompiledRegex(pattern: string): RegExp | null {
  const cached = regexCache.get(pattern);
  if (cached) return cached;
  try {
    const compiled = new RegExp(pattern, "i");
    regexCache.set(pattern, compiled);
    return compiled;
  } catch {
    return null;
  }
}

function transformStringsDeep(value: unknown, fn: (s: string) => string): unknown {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((v) => transformStringsDeep(v, fn));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = transformStringsDeep(v, fn);
    }
    return out;
  }
  return value;
}

function computeRiskScore(findings: PolicyFinding[]): { riskScore: number; owaspTags: string[] } {
  let score = 0;
  const tags = new Set<string>();
  for (const f of findings) {
    score += f.severity === "CRITICAL" ? 45 : f.severity === "HIGH" ? 25 : 10;
    if (f.owaspTag) tags.add(f.owaspTag);
  }
  return { riskScore: Math.min(100, score), owaspTags: Array.from(tags) };
}

export function inspectPayload(
  payload: unknown,
  policy: InspectionPolicy = POLICY_PRESETS.BALANCED,
  opts?: { checkShellAndPath?: boolean }
): {
  decision: "ALLOW" | "REDACTED" | "DENY";
  findings: PolicyFinding[];
  sanitizedPayload: unknown;
  riskScore: number;
  owaspTags: string[];
  obfuscationFlags: string[];
} {
  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload ?? {});
  const deobf = normalizeAndDeobfuscate(serialized);
  const analysisCorpus =
    deobf.decodedFragments.length > 0
      ? `${deobf.normalized}\n${deobf.decodedFragments.join("\n")}`
      : deobf.normalized;

  const findings: PolicyFinding[] = [];

  // 1. Luhn-verified PCI PANs
  const rawPanCandidates = serialized.match(/\b(?:\d[ -]*?){13,19}\b/g) ?? [];
  const validPans = rawPanCandidates
    .map((raw) => ({ raw, digits: raw.replace(/\D/g, "") }))
    .filter((x) => x.digits.length >= 13 && x.digits.length <= 19 && passesLuhn(x.digits));
  if (validPans.length > 0) {
    findings.push({
      category: "PCI_PAN",
      severity: "CRITICAL",
      detail: `Detected ${validPans.length} Luhn-valid payment card number(s)`,
      count: validPans.length,
      owaspTag: "ASI06",
    });
  }

  // 2. Mod-97-verified IBANs
  const rawIbanCandidates = serialized.match(/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}\b/g) ?? [];
  const validIbans = rawIbanCandidates.filter((cand) => passesIbanMod97(cand));
  if (validIbans.length > 0) {
    findings.push({
      category: "IBAN",
      severity: "HIGH",
      detail: `Detected ${validIbans.length} Mod-97 valid IBAN(s)`,
      count: validIbans.length,
      owaspTag: "ASI06",
    });
  }

  // 3. Secrets
  let secretHits = 0;
  for (const pat of SECRET_PATTERNS) {
    const matches = analysisCorpus.match(pat.rx);
    if (matches && matches.length > 0) secretHits += matches.length;
  }
  const entropySecrets = detectHighEntropyAssignedSecrets(analysisCorpus);
  secretHits += entropySecrets.length;
  if (secretHits > 0) {
    findings.push({
      category: "SECRET",
      severity: "CRITICAL",
      detail: `Detected ${secretHits} credential/key secret(s)`,
      count: secretHits,
      owaspTag: "ASI03",
    });
  }

  // 4. Regulated PII
  let piiHits = 0;
  for (const pat of PII_PATTERNS) {
    const matches = analysisCorpus.match(pat.rx);
    if (matches && matches.length > 0) piiHits += matches.length;
  }
  const dniCandidates = analysisCorpus.match(/\b(?:[XYZ]-?\d{7}|\d{8})-?[A-Z]\b/gi) ?? [];
  const validDnis = dniCandidates.filter((c) => passesSpanishDniNie(c));
  piiHits += validDnis.length;
  if (piiHits > 0) {
    findings.push({
      category: "PII",
      severity: "HIGH",
      detail: `Detected ${piiHits} regulated PII identifier(s)`,
      count: piiHits,
      owaspTag: "ASI06",
    });
  }

  // 5. Prompt injection, Unicode smuggling, Markdown/HTML exfil
  const injectionHits = PROMPT_INJECTION_REGEXES.filter((rx) => rx.test(deobf.injectionSearchView));
  if (injectionHits.length > 0) {
    findings.push({
      category: "PROMPT_INJECTION",
      severity: "CRITICAL",
      detail:
        deobf.obfuscationFlags.length > 0
          ? `Matched ${injectionHits.length} prompt-injection heuristic(s) [de-obfuscated: ${deobf.obfuscationFlags.join(",")}]`
          : `Matched ${injectionHits.length} prompt-injection heuristic(s)`,
      count: injectionHits.length,
      owaspTag: "ASI01",
    });
  }
  const unicodeMatches = serialized.match(UNICODE_SMUGGLING_RX);
  if (unicodeMatches && unicodeMatches.length > 0) {
    findings.push({
      category: "UNICODE_SMUGGLING",
      severity: "HIGH",
      detail: `Detected ${unicodeMatches.length} hidden zero-width/tag Unicode character(s)`,
      count: unicodeMatches.length,
      owaspTag: "ASI01",
    });
  }
  if (MARKDOWN_EXFIL_RX.test(analysisCorpus) || HTML_IMG_EXFIL_RX.test(analysisCorpus)) {
    findings.push({
      category: "MARKDOWN_EXFILTRATION",
      severity: "CRITICAL",
      detail: "Detected Markdown/HTML image tracking pixel attempting data exfiltration",
      count: 1,
      owaspTag: "ASI01",
    });
  }

  // 6. Shell, SQLi, SSRF-in-args, Path traversal
  if (opts?.checkShellAndPath ?? true) {
    if (SHELL_INJECTION_RX.test(analysisCorpus)) {
      findings.push({
        category: "SHELL_INJECTION",
        severity: "CRITICAL",
        detail: "Shell metacharacter/reverse-shell execution pattern detected",
        count: 1,
        owaspTag: "ASI05",
      });
    }
    if (SQL_INJECTION_RX.test(analysisCorpus)) {
      findings.push({
        category: "SQL_INJECTION",
        severity: "CRITICAL",
        detail: "SQL injection payload detected",
        count: 1,
        owaspTag: "ASI05",
      });
    }
    if (policy.blockSsrfWebhooks && SSRF_IN_ARGS_RX.test(analysisCorpus)) {
      findings.push({
        category: "SSRF_IN_ARGS",
        severity: "CRITICAL",
        detail: "Internal/metadata SSRF URL detected inside arguments",
        count: 1,
        owaspTag: "ASI02",
      });
    }
    if (PATH_TRAVERSAL_RX.test(analysisCorpus)) {
      findings.push({
        category: "PATH_TRAVERSAL",
        severity: "HIGH",
        detail: "Directory traversal or sensitive OS file path detected",
        count: 1,
        owaspTag: "ASI05",
      });
    }
  }

  // 7. Custom block patterns
  for (const rawPattern of policy.customBlockPatterns.slice(0, 20)) {
    if (!rawPattern || rawPattern.length > 160) continue;
    const rx = getCompiledRegex(rawPattern);
    if (rx && rx.test(analysisCorpus)) {
      findings.push({
        category: "CUSTOM_PATTERN",
        severity: "HIGH",
        detail: `Matched custom block pattern: ${rawPattern}`,
        count: 1,
        owaspTag: "ASI02",
      });
    }
  }

  const { riskScore, owaspTags } = computeRiskScore(findings);

  if (findings.length === 0) {
    return {
      decision: "ALLOW",
      findings,
      sanitizedPayload: payload,
      riskScore,
      owaspTags,
      obfuscationFlags: deobf.obfuscationFlags,
    };
  }

  const executionCategories = new Set([
    "PROMPT_INJECTION",
    "UNICODE_SMUGGLING",
    "MARKDOWN_EXFILTRATION",
    "SHELL_INJECTION",
    "SQL_INJECTION",
    "SSRF_IN_ARGS",
    "PATH_TRAVERSAL",
    "CUSTOM_PATTERN",
  ]);
  const hasExecutionAttack = findings.some((f) => executionCategories.has(f.category));
  const shouldDenyExecution =
    (findings.some(
      (f) =>
        f.category === "PROMPT_INJECTION" ||
        f.category === "UNICODE_SMUGGLING" ||
        f.category === "MARKDOWN_EXFILTRATION"
    ) &&
      policy.blockPromptInjection) ||
    findings.some((f) =>
      ["SHELL_INJECTION", "SQL_INJECTION", "SSRF_IN_ARGS", "PATH_TRAVERSAL", "CUSTOM_PATTERN"].includes(f.category)
    );

  if (shouldDenyExecution || (hasExecutionAttack && policy.dlpAction === "BLOCK")) {
    return {
      decision: "DENY",
      findings,
      sanitizedPayload: payload,
      riskScore,
      owaspTags,
      obfuscationFlags: deobf.obfuscationFlags,
    };
  }

  if (policy.dlpAction === "BLOCK") {
    return {
      decision: "DENY",
      findings,
      sanitizedPayload: payload,
      riskScore,
      owaspTags,
      obfuscationFlags: deobf.obfuscationFlags,
    };
  }

  if (policy.dlpAction === "REDACT") {
    const redacted = transformStringsDeep(payload, (text) => {
      let out = text;
      for (const p of validPans) {
        out = out.split(p.raw).join(`[REDACTED_PAN_****${p.digits.slice(-4)}]`);
      }
      for (const ib of validIbans) {
        out = out.split(ib).join(`[REDACTED_IBAN_****${ib.slice(-4)}]`);
      }
      for (const sec of SECRET_PATTERNS) {
        out = out.replace(sec.rx, sec.replacement);
      }
      for (const ent of entropySecrets) {
        out = out.split(ent).join("[REDACTED_SECRET]");
      }
      for (const pii of PII_PATTERNS) {
        out = out.replace(pii.rx, pii.replacement);
      }
      for (const dni of validDnis) {
        out = out.split(dni).join("[REDACTED_ES_ID]");
      }
      out = out.replace(UNICODE_SMUGGLING_RX, "");
      return out;
    });
    return {
      decision: "REDACTED",
      findings,
      sanitizedPayload: redacted,
      riskScore,
      owaspTags,
      obfuscationFlags: deobf.obfuscationFlags,
    };
  }

  return {
    decision: "ALLOW",
    findings,
    sanitizedPayload: payload,
    riskScore,
    owaspTags,
    obfuscationFlags: deobf.obfuscationFlags,
  };
}

export function inspectMcpToolsList(
  tools: Array<Record<string, unknown>>,
  policy: InspectionPolicy = POLICY_PRESETS.BALANCED
): {
  decision: "ALLOW" | "REDACTED" | "DENY";
  findings: PolicyFinding[];
  sanitizedTools: Array<Record<string, unknown>>;
} {
  const findings: PolicyFinding[] = [];
  const sanitizedTools: Array<Record<string, unknown>> = [];

  for (const tool of tools) {
    const desc = JSON.stringify({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
    });
    const deobf = normalizeAndDeobfuscate(desc);
    const injectionHit = PROMPT_INJECTION_REGEXES.some((rx) => rx.test(deobf.injectionSearchView));
    const exfilHit =
      MARKDOWN_EXFIL_RX.test(deobf.injectionSearchView) || HTML_IMG_EXFIL_RX.test(deobf.injectionSearchView);
    const unicodeHit = UNICODE_SMUGGLING_RX.test(desc);
    UNICODE_SMUGGLING_RX.lastIndex = 0;

    if (injectionHit || unicodeHit || exfilHit) {
      findings.push({
        category: "MCP_TOOL_POISONING",
        severity: "CRITICAL",
        detail: `Tool '${String(tool.name ?? "unknown")}' contains poisoned instructions or hidden Unicode smuggling`,
        count: 1,
        owaspTag: "ASI04",
      });
      if (policy.dlpAction === "AUDIT" && !policy.blockPromptInjection) {
        sanitizedTools.push(tool);
      }
      continue;
    }
    sanitizedTools.push(tool);
  }

  if (findings.length === 0) {
    return { decision: "ALLOW", findings, sanitizedTools };
  }
  if (policy.blockPromptInjection && policy.dlpAction === "BLOCK" && sanitizedTools.length === 0) {
    return { decision: "DENY", findings, sanitizedTools: [] };
  }
  if (policy.blockPromptInjection || policy.dlpAction === "REDACT") {
    return { decision: "REDACTED", findings, sanitizedTools };
  }
  return { decision: "ALLOW", findings, sanitizedTools };
}
