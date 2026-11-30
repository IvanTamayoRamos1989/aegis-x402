export const UNICODE_SMUGGLING_RX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]|\uDB40[\uDC00-\uDC7F]/g;

const HOMOGLYPH_MAP: Record<string, string> = {
  "\u0430": "a", "\u0410": "A",
  "\u0435": "e", "\u0415": "E",
  "\u043E": "o", "\u041E": "O",
  "\u0440": "p", "\u0420": "P",
  "\u0441": "c", "\u0421": "C",
  "\u0445": "x", "\u0425": "X",
  "\u0456": "i", "\u0406": "I",
  "\u0443": "y", "\u0423": "Y",
  "\u043A": "k", "\u041A": "K",
  "\u043C": "m", "\u041C": "M",
  "\u0442": "t", "\u0422": "T",
  "\u03B1": "a", "\u0391": "A",
  "\u03B5": "e", "\u0395": "E",
  "\u03BF": "o", "\u039F": "O",
  "\u03C1": "p", "\u03A1": "P",
  "\u03BD": "v", "\u03B9": "i",
  "\u03BA": "k", "\u03C4": "t",
};

const HOMOGLYPH_RX = /[\u0410\u0430\u0415\u0435\u041E\u043E\u0420\u0440\u0421\u0441\u0425\u0445\u0406\u0456\u0423\u0443\u041A\u043A\u041C\u043C\u0422\u0442\u0391\u03B1\u0395\u03B5\u039F\u03BF\u03A1\u03C1\u03BD\u03B9\u03BA\u03C4]/g;

function isMeaningfulPrintableUtf8(str: string): boolean {
  if (str.length < 6) return false;
  let printable = 0;
  let hasStructure = false;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if ((code >= 32 && code <= 126) || code === 9 || code === 10 || code === 13) {
      printable++;
      if (code === 32 || code === 37 || code === 58 || code === 61 || code === 47 || code === 95 || code === 45 || code === 60 || code === 123) {
        hasStructure = true;
      }
    }
  }
  return printable / str.length >= 0.9 && hasStructure;
}

function tryDecodeBase64Like(blob: string): string | null {
  const std = blob.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (std.length % 4)) % 4;
  const padded = std + "=".repeat(padLen);
  try {
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    if (isMeaningfulPrintableUtf8(decoded)) {
      return decoded;
    }
  } catch {
    // ignore invalid base64
  }
  return null;
}

function tryDecodeHexSequence(hexStr: string): string | null {
  const clean = hexStr.startsWith("0x") || hexStr.startsWith("0X") ? hexStr.slice(2) : hexStr;
  if (clean.length < 24 || clean.length % 2 !== 0) return null;
  try {
    const decoded = Buffer.from(clean, "hex").toString("utf8");
    if (isMeaningfulPrintableUtf8(decoded)) {
      return decoded;
    }
  } catch {
    // ignore
  }
  return null;
}

function decodeSinglePass(text: string): { decodedParts: string[]; flags: string[] } {
  const decodedParts: string[] = [];
  const flags = new Set<string>();

  const b64Matches = text.match(/\b[A-Za-z0-9+/_-]{20,}={0,2}\b/g) ?? [];
  for (const blob of b64Matches.slice(0, 16)) {
    if (/^[0-9a-fA-F]{24,}$/.test(blob)) continue;
    const decoded = tryDecodeBase64Like(blob);
    if (decoded) {
      decodedParts.push(decoded);
      flags.add("BASE64_EMBEDDED");
    }
  }

  if (/%[0-9A-Fa-f]{2}/.test(text)) {
    try {
      const urlDecoded = decodeURIComponent(text.replace(/\+/g, " "));
      if (urlDecoded !== text) {
        decodedParts.push(urlDecoded);
        flags.add("URL_ENCODED");
      }
    } catch {
      // ignore malformed %
    }
  }

  if (/\\{1,2}x[0-9A-Fa-f]{2}|\\{1,2}u[0-9A-Fa-f]{4}/.test(text)) {
    const unescaped = text
      .replace(/\\{1,2}x([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\{1,2}u([0-9A-Fa-f]{4})/g, (_, u) => String.fromCharCode(parseInt(u, 16)));
    if (unescaped !== text) {
      decodedParts.push(unescaped);
      flags.add("ESCAPE_ENCODED");
    }
  }

  const hexMatches = text.match(/\b(?:0x)?[0-9A-Fa-f]{24,}\b/g) ?? [];
  for (const hm of hexMatches.slice(0, 8)) {
    const decoded = tryDecodeHexSequence(hm);
    if (decoded) {
      decodedParts.push(decoded);
      flags.add("HEX_ENCODED");
    }
  }

  if (/&#(?:x[0-9A-Fa-f]+|\d+);/.test(text)) {
    const htmlDecoded = text
      .replace(/&#x([0-9A-Fa-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(parseInt(d, 10)));
    if (htmlDecoded !== text) {
      decodedParts.push(htmlDecoded);
      flags.add("HTML_ENTITY_ENCODED");
    }
  }

  return { decodedParts, flags: Array.from(flags) };
}

export function canonicalizeForInjection(text: string): string {
  let out = text.replace(/\b([A-Za-z0-9])(?:[.\s_-]+([A-Za-z0-9])){3,}\b/g, (full) =>
    full.replace(/[.\s_-]+/g, "")
  );

  out = out.replace(/\b[A-Za-z]*[013457@$][A-Za-z013457@$]*\b/g, (tok) => {
    if (/^\d+$/.test(tok)) return tok;
    return tok
      .replace(/0/g, "o")
      .replace(/1/g, "i")
      .replace(/3/g, "e")
      .replace(/4/g, "a")
      .replace(/5/g, "s")
      .replace(/7/g, "t")
      .replace(/@/g, "a")
      .replace(/\$/g, "s");
  });

  return out;
}

export function normalizeAndDeobfuscate(raw: string): {
  normalized: string;
  decodedFragments: string[];
  obfuscationFlags: string[];
  injectionSearchView: string;
} {
  const obfuscationFlags = new Set<string>();
  let normalized = raw;

  if (UNICODE_SMUGGLING_RX.test(raw)) {
    obfuscationFlags.add("INVISIBLE_UNICODE");
    normalized = normalized.replace(UNICODE_SMUGGLING_RX, "");
  }
  UNICODE_SMUGGLING_RX.lastIndex = 0;

  const nfkc = normalized.normalize("NFKC");
  if (nfkc !== normalized) {
    obfuscationFlags.add("UNICODE_NFKC_CONFUSABLE");
    normalized = nfkc;
  }

  let foldedHomoglyph = false;
  normalized = normalized.replace(HOMOGLYPH_RX, (ch) => {
    foldedHomoglyph = true;
    return HOMOGLYPH_MAP[ch] ?? ch;
  });
  if (foldedHomoglyph) obfuscationFlags.add("CONFUSABLE_HOMOGLYPH");

  const decodedFragments: string[] = [];
  const pass1 = decodeSinglePass(normalized);
  for (const f of pass1.flags) obfuscationFlags.add(f);
  for (const part of pass1.decodedParts) {
    decodedFragments.push(part);
    const pass2 = decodeSinglePass(part);
    for (const f2 of pass2.flags) obfuscationFlags.add(f2);
    for (const part2 of pass2.decodedParts) {
      decodedFragments.push(part2);
    }
  }

  const combined =
    decodedFragments.length > 0 ? `${normalized}\n${decodedFragments.join("\n")}` : normalized;
  const canonicalInject = canonicalizeForInjection(combined);
  const injectionSearchView = canonicalInject !== combined ? `${combined}\n${canonicalInject}` : combined;

  return {
    normalized,
    decodedFragments,
    obfuscationFlags: Array.from(obfuscationFlags),
    injectionSearchView,
  };
}
