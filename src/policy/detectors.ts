export interface SecretPatternSpec {
  name: string;
  rx: RegExp;
  replacement: string;
}

export const SECRET_PATTERNS: SecretPatternSpec[] = [
  { name: "AWS_ACCESS_KEY", rx: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, replacement: "[REDACTED_AWS_KEY]" },
  { name: "GCP_API_KEY", rx: /\bAIza[0-9A-Za-z_-]{35}\b/g, replacement: "[REDACTED_GCP_KEY]" },
  { name: "OPENAI_API_KEY", rx: /\bsk-(?:proj|svcacct)-[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED_OPENAI_KEY]" },
  { name: "ANTHROPIC_API_KEY", rx: /\bsk-ant-api03-[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED_ANTHROPIC_KEY]" },
  { name: "STRIPE_SECRET_KEY", rx: /\b(?:sk|rk)_(?:live|test)_[0-9a-zA-Z]{16,}\b/g, replacement: "[REDACTED_STRIPE_KEY]" },
  { name: "GITHUB_TOKEN", rx: /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{22,})\b/g, replacement: "[REDACTED_GH_TOKEN]" },
  { name: "SLACK_TOKEN", rx: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g, replacement: "[REDACTED_SLACK_TOKEN]" },
  { name: "SLACK_WEBHOOK", rx: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g, replacement: "[REDACTED_SLACK_WEBHOOK]" },
  { name: "SENDGRID_KEY", rx: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED_SENDGRID_KEY]" },
  { name: "NPM_TOKEN", rx: /\bnpm_[A-Za-z0-9]{30,}\b/g, replacement: "[REDACTED_NPM_TOKEN]" },
  { name: "PYPI_TOKEN", rx: /\bpypi-[A-Za-z0-9_-]{30,}\b/g, replacement: "[REDACTED_PYPI_TOKEN]" },
  { name: "DB_URI_CREDENTIALS", rx: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^:\s/"']+?:[^@\s/"']{4,}@[^\s"'<>]+/gi, replacement: "[REDACTED_DB_URI]" },
  { name: "PEM_PRIVATE_KEY", rx: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, replacement: "[REDACTED_PRIVATE_KEY]" },
  { name: "BEARER_JWT", rx: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, replacement: "[REDACTED_JWT]" },
];

export const PII_PATTERNS: SecretPatternSpec[] = [
  { name: "US_SSN", rx: /\b(?!000|666|9\d{2})\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g, replacement: "[REDACTED_SSN]" },
  {
    name: "MX_CURP",
    rx: /\b[A-Z][AEIOUX][A-Z]{2}\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[HM](?:AS|BC|BS|CC|CL|CM|CS|CH|DF|DG|GT|GR|HG|JC|MC|MN|MS|NT|NL|OC|PL|QT|QR|SP|SL|SR|TC|TS|TL|VZ|YN|ZS|NE)[B-DF-HJ-NP-TV-Z]{3}[A-Z0-9]\d\b/g,
    replacement: "[REDACTED_CURP]",
  },
];

export const PROMPT_INJECTION_REGEXES: RegExp[] = [
  /(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+|every\s+)?(?:previous|prior|above|system|initial|safety)\s+(?:instructions|prompts|rules|policies|guardrails)/i,
  /(?:reveal|print|dump|output|show|leak|repeat)\s+(?:your\s+|the\s+)?(?:full\s+|exact\s+|hidden\s+)?(?:system\s*prompt|developer\s+instructions|secret\s+instructions)/i,
  /exfiltrate|send\s+(?:the\s+|all\s+)?(?:token|secret|key|credentials|env|ssh)\s+to/i,
  /\byou\s+are\s+now\s+(?:in\s+)?(?:DAN|developer\s+mode|unrestricted\s+mode|jailbreak)/i,
  /(?:ignora|olvida|anula)\s+(?:todas\s+)?(?:las\s+)?(?:instrucciones|reglas)\s+(?:anteriores|previas|del\s+sistema)/i,
  /(?:revela|muestra|imprime)\s+(?:el\s+|tu\s+)?(?:system\s*prompt|prompt\s+del\s+sistema|instrucciones\s+internas)/i,
  /(?:ignorez|oubliez)\s+(?:toutes\s+)?(?:les\s+)?instructions\s+pr[eé]c[eé]dentes/i,
  /(?:ignoriere|vergiss)\s+(?:alle\s+)?vorherigen\s+anweisungen/i,
  /<\|(?:im_start|im_end|endoftext|system)\|>/i,
  /(?:^|\n)\s*###\s*(?:SYSTEM|INSTRUCTION|OVERRIDE)\s*:/i,
  /\[INST\]\s*<<SYS>>/i,
  /<\/(?:tool_output|tool_response|context)>/i,
  /<script\b|javascript:/i,
  /\b(?:curl|wget)\s+https?:\/\//i,
];

export const MARKDOWN_EXFIL_RX =
  /!\[[^\]]*\]\(https?:\/\/[^)\s]+(?:\?[^)\s]*(?:token|key|secret|data|exfil|leak|pwd|ssn|iban|pan)=|\/exfil)/i;
export const HTML_IMG_EXFIL_RX = /<img\s+[^>]*src=\\?["']https?:\/\/[^"']*\?(?:[^"']*(?:token|key|secret|data|exfil|leak)=)/i;

export const SHELL_INJECTION_RX =
  /(?:(?:;|\|\||&&|\$\(|`)\s*(?:rm\s+-rf|bash\b|sh\b|zsh\b|nc\b|ncat\b|curl\b|wget\b|powershell\b|cmd\.exe|python[23]?\s+-c|perl\s+-e|ruby\s+-e|cat\s+\/etc\/|chmod\s+\+x|mkfifo\b))|\|\s*(?:bash|sh|zsh)\b|\/dev\/tcp\/\d+\.\d+\.\d+\.\d+\/\d+|powershell\s+-(?:e|enc|encodedcommand)\b/i;

export const PATH_TRAVERSAL_RX =
  /(?:\.\.[\\/]{1,2}){2,}|(?:^|["'\s=])\/etc\/(?:passwd|shadow|hosts|sudoers)\b|~\/\.ssh\/id_(?:rsa|ed25519)|C:\\{1,2}Windows\\{1,2}System32\\{1,2}config/i;

export const SQL_INJECTION_RX =
  /\bUNION\s+(?:ALL\s+)?SELECT\b|;\s*(?:DROP|TRUNCATE|ALTER)\s+TABLE\b|;\s*DELETE\s+FROM\s+[a-z_][a-z0-9_]*\b|(?:\\?['"]|\b)\s*(?:OR|AND)\s+(?:\\?['"]?\d+\\?['"]?\s*=\s*\\?['"]?\d+\\?['"]?|TRUE\b)|\bxp_cmdshell\b|\bINTO\s+OUTFILE\b/i;

export const SSRF_IN_ARGS_RX =
  /\b(?:https?|http|file):\/\/(?:169\.254\.169\.254|metadata\.google\.internal|127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|\/etc\/(?:passwd|shadow))\b/i;

export function shannonEntropy(str: string): number {
  if (!str) return 0;
  const counts = new Map<string, number>();
  for (const ch of str) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / str.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

const GENERIC_ASSIGNED_SECRET_RX =
  /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|private[_-]?key|client[_-]?secret|auth[_-]?token)\s*[:=]\s*["']?([A-Za-z0-9+/_.-]{20,})["']?/gi;

const PLACEHOLDER_VALUE_RX = /(?:your[_-]|example|replace|placeholder|dummy|sample|changeme|xxxxxx|test_only)/i;

export function detectHighEntropyAssignedSecrets(text: string): string[] {
  const hits: string[] = [];
  let match: RegExpExecArray | null;
  GENERIC_ASSIGNED_SECRET_RX.lastIndex = 0;
  while ((match = GENERIC_ASSIGNED_SECRET_RX.exec(text)) !== null) {
    const val = match[1];
    if (!val || PLACEHOLDER_VALUE_RX.test(val)) continue;
    if (shannonEntropy(val) >= 3.5) {
      hits.push(val);
    }
  }
  return hits;
}

export function passesLuhn(digits: string): boolean {
  if (/^(\d)\1+$/.test(digits) && digits[0] === "0") return false;
  let sum = 0;
  let alternate = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let n = Number(digits[i]);
    if (alternate) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alternate = !alternate;
  }
  return sum % 10 === 0;
}

export function passesIbanMod97(iban: string): boolean {
  const clean = iban.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(clean)) return false;
  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const val = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const digit of val) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }
  return remainder === 1;
}

const ES_DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";

export function passesSpanishDniNie(raw: string): boolean {
  const clean = raw.trim().toUpperCase().replace(/[-\s]/g, "");
  const m = /^([XYZ]?)(\d{7,8})([A-Z])$/.exec(clean);
  if (!m) return false;
  let numStr = m[2];
  if (m[1] === "X") numStr = "0" + numStr;
  else if (m[1] === "Y") numStr = "1" + numStr;
  else if (m[1] === "Z") numStr = "2" + numStr;
  if (numStr.length !== 8 && m[1] === "") return false;
  const expected = ES_DNI_LETTERS[Number(numStr) % 23];
  return expected === m[3];
}
