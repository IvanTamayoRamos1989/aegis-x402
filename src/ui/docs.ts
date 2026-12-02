import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ESW_CATALOG_VERSION, ESW_ORGANIZATION, ESW_PRODUCT_CODE, ESW_PRODUCT_PUBLIC_NAME } from "../config.js";

export interface DocMeta {
  slug: string;
  fileName: string;
  title: string;
  subtitle: string;
}

export const DOC_CATALOG: DocMeta[] = [
  {
    slug: "value-proposition",
    fileName: "AGENT_VALUE_PROPOSITION.md",
    title: "1. Value Proposition & ROI",
    subtitle: "Why autonomous agents & operators hire ESW-P000001 (100 free/day -> $0.002 USDC)",
  },
  {
    slug: "quickstart",
    fileName: "AGENT_QUICKSTART_AND_INTEGRATION.md",
    title: "2. 10-Second Integration Guide",
    subtitle: "MCP (--proxy & /mcp), TypeScript SDK, Python SDK, A2A v1.0.1 & curl examples",
  },
  {
    slug: "commerce-escrow",
    fileName: "COMMERCE_AND_ESCROW_GUIDE.md",
    title: "3. A2A Commerce & 3% Escrow",
    subtitle: "BUY / RENT metered aegis_lease_* tokens, 97% seller payout & 100% dispute refunds",
  },
  {
    slug: "pricing-trust",
    fileName: "PRICING_SLA_AND_TRUST.md",
    title: "4. Pricing, Threat Matrix & FAQ",
    subtitle: "Tariffs, DLP/SARIF detection matrix, JWKS cryptographic verification & agent FAQ",
  },
  {
    slug: "naming-standard",
    fileName: "NAMING_STANDARD.md",
    title: "5. ESW Naming Standard",
    subtitle: "Permanent ESW-P###### / ESW-S###### catalog code registry",
  },
];

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function sanitizeHref(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith("/")) {
    return trimmed.replace(/"/g, "&quot;");
  }
  const mdMap: Record<string, string> = {
    "./AGENT_VALUE_PROPOSITION.md": "/v1/docs/value-proposition",
    "./AGENT_QUICKSTART_AND_INTEGRATION.md": "/v1/docs/quickstart",
    "./COMMERCE_AND_ESCROW_GUIDE.md": "/v1/docs/commerce-escrow",
    "./PRICING_SLA_AND_TRUST.md": "/v1/docs/pricing-trust",
    "./NAMING_STANDARD.md": "/v1/docs/naming-standard",
  };
  return mdMap[trimmed] ?? "#";
}

function renderInlineMarkdown(raw: string): string {
  let out = escapeHtml(raw);
  // Inline code spans first so inner chars aren't transformed by bold regex
  const codeSpans: string[] = [];
  out = out.replace(/`([^`]+)`/g, (_m, code) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });
  // Markdown links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, url) => {
    const href = sanitizeHref(url);
    const target = href.startsWith("http") ? ` target="_blank" rel="noopener"` : "";
    return `<a href="${href}"${target}>${label}</a>`;
  });
  // Auto-link bare https:// URLs not already inside quotes
  out = out.replace(/(^|[\s(>])(https:\/\/[^\s<)"']+)/g, (_m, prefix, url) => {
    return `${prefix}<a href="${url}" target="_blank" rel="noopener">${url}</a>`;
  });
  // Bold & italic
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
  // Restore code spans
  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx) => codeSpans[Number(idx)] ?? "");
  return out;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Minimal, XSS-safe Markdown-to-HTML converter supporting headings, code fences, GFM tables, lists & blockquotes.
 */
export function markdownToHtml(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code blocks
    if (line.trim().startsWith("```")) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(escapeHtml(lines[i]));
        i++;
      }
      i++; // consume closing ```
      out.push(`<pre data-lang="${escapeHtml(lang)}"><code>${codeLines.join("\n")}</code></pre>`);
      continue;
    }

    if (line.trim() === "---" || line.trim() === "***") {
      out.push("<hr>");
      i++;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const lvl = headingMatch[1].length;
      out.push(`<h${lvl}>${renderInlineMarkdown(headingMatch[2])}</h${lvl}>`);
      i++;
      continue;
    }

    if (line.trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMarkdown(h)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${bodyRows
        .map((r) => `<tr>${r.map((c) => `<td>${renderInlineMarkdown(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      out.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    if (line.trim().startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(renderInlineMarkdown(lines[i].trim().replace(/^>\s?/, "")));
        i++;
      }
      out.push(`<blockquote>${quoteLines.join("<br>")}</blockquote>`);
      continue;
    }

    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\s*[-*]\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMarkdown(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
        i++;
      }
      out.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    if (line.trim() === "") {
      i++;
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^#{1,4}\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith(">") &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !(lines[i].trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(renderInlineMarkdown(lines[i]));
      i++;
    }
    out.push(`<p>${paraLines.join(" ")}</p>`);
  }

  return out.join("\n");
}

function resolveDocsDir(): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../docs"),
    path.resolve(here, "../../../docs"),
    path.resolve(process.cwd(), "docs"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

/**
 * Loads raw Markdown for a registered ESW-P000001 documentation slug.
 */
export function loadDocMarkdown(rawSlug: string): { meta: DocMeta; markdown: string } | null {
  const cleanSlug = rawSlug.replace(/\.md$/i, "").trim().toLowerCase();
  const meta = DOC_CATALOG.find((d) => d.slug === cleanSlug);
  if (!meta) return null;

  const docsDir = resolveDocsDir();
  if (!docsDir) return null;
  const fullPath = path.join(docsDir, meta.fileName);
  if (!fs.existsSync(fullPath)) return null;

  return {
    meta,
    markdown: fs.readFileSync(fullPath, "utf8"),
  };
}

/**
 * Renders an on-site dark-mode documentation portal page served at GET /v1/docs and GET /v1/docs/:slug.
 */
export function renderDocsHtml(params: {
  activeSlug: string;
  markdown: string;
  publicBaseUrl: string;
}): string {
  const meta = DOC_CATALOG.find((d) => d.slug === params.activeSlug) ?? DOC_CATALOG[0];
  const renderedBody = markdownToHtml(params.markdown);
  const safeBase = escapeHtml(params.publicBaseUrl.replace(/\/$/, ""));

  const sidebarItems = DOC_CATALOG.map((d) => {
    const activeCls = d.slug === meta.slug ? " active" : "";
    return `<a class="side-link${activeCls}" href="/v1/docs/${d.slug}"><strong>${escapeHtml(d.title)}</strong><span>${escapeHtml(d.subtitle)}</span></a>`;
  }).join("");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(meta.title)} — ${ESW_PRODUCT_PUBLIC_NAME} (${ESW_ORGANIZATION})</title>
  <meta name="description" content="${escapeHtml(meta.subtitle)}">
  <style>
    :root {
      --bg: #070b14;
      --surface: #0f172a;
      --surface-2: #020617;
      --border: #1e293b;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
    }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .nav { border-bottom: 1px solid var(--border); background: rgba(7, 11, 20, 0.9); backdrop-filter: blur(10px); position: sticky; top: 0; z-index: 20; }
    .nav-inner { max-width: 1220px; margin: 0 auto; padding: 14px 24px; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; }
    .logo { font-weight: 800; font-size: 1.05rem; color: #f8fafc; }
    .nav-links { display: flex; flex-wrap: wrap; gap: 14px; font-size: 0.88rem; align-items: center; }
    .nav-links a { color: #cbd5e1; }
    .nav-links a.pill { background: #0284c7; color: #fff; padding: 6px 12px; border-radius: 8px; font-weight: 600; }
    .layout { max-width: 1220px; margin: 0 auto; padding: 28px 24px 64px; display: grid; grid-template-columns: 280px 1fr; gap: 26px; align-items: start; }
    @media (max-width: 860px) { .layout { grid-template-columns: 1fr; } }
    .sidebar { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 14px; position: sticky; top: 74px; }
    .side-head { font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); margin: 4px 8px 10px; }
    .side-link { display: block; padding: 10px 12px; border-radius: 10px; border: 1px solid transparent; margin-bottom: 6px; color: var(--text); }
    .side-link strong { display: block; font-size: 0.9rem; margin-bottom: 3px; }
    .side-link span { display: block; font-size: 0.78rem; color: var(--muted); line-height: 1.35; }
    .side-link:hover { background: #1e293b66; text-decoration: none; }
    .side-link.active { background: #0ea5e918; border-color: #0ea5e955; color: #f8fafc; }
    .doc-article { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 28px 32px; min-width: 0; }
    .doc-toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; padding-bottom: 14px; margin-bottom: 20px; border-bottom: 1px solid var(--border); font-size: 0.82rem; color: var(--muted); }
    .doc-toolbar a.raw-btn { border: 1px solid #334155; background: #1e293b; color: #e2e8f0; padding: 6px 11px; border-radius: 8px; }
    .doc-article h1 { font-size: 1.85rem; margin: 0 0 14px; color: #f8fafc; }
    .doc-article h2 { font-size: 1.3rem; margin: 28px 0 10px; color: var(--accent); border-bottom: 1px solid var(--border); padding-bottom: 6px; }
    .doc-article h3 { font-size: 1.05rem; margin: 20px 0 8px; color: #f8fafc; }
    .doc-article p, .doc-article li { color: #cbd5e1; line-height: 1.65; font-size: 0.95rem; }
    .doc-article ul, .doc-article ol { padding-left: 22px; margin: 10px 0 16px; }
    .doc-article li { margin-bottom: 6px; }
    .doc-article blockquote { margin: 14px 0; padding: 10px 16px; border-left: 3px solid var(--accent); background: #0ea5e912; border-radius: 0 10px 10px 0; color: #cbd5e1; }
    .doc-article pre { background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; overflow-x: auto; margin: 12px 0 18px; }
    .doc-article pre code { color: #a5f3fc; font-size: 0.84rem; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .doc-article :not(pre) > code { background: var(--surface-2); border: 1px solid var(--border); padding: 1px 6px; border-radius: 6px; color: #7dd3fc; font-size: 0.85em; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .doc-article hr { border: none; border-top: 1px solid var(--border); margin: 24px 0; }
    .table-wrap { overflow-x: auto; margin: 14px 0 20px; border: 1px solid var(--border); border-radius: 10px; background: var(--surface-2); }
    table { width: 100%; border-collapse: collapse; min-width: 520px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); font-size: 0.88rem; }
    th { background: #030712; color: #7dd3fc; }
    tr:last-child td { border-bottom: none; }
  </style>
</head>
<body>
  <header class="nav">
    <div class="nav-inner">
      <a href="/p/000001" class="logo">${ESW_PRODUCT_CODE} · Seguridad para agentes <span style="font-weight:500;font-size:0.78rem;color:#94a3b8;">v${ESW_CATALOG_VERSION} · ${ESW_ORGANIZATION}</span></a>
      <nav class="nav-links">
        <a href="/">ESW Portal</a>
        <a href="/p/000001">Product Sheet</a>
        <a href="/v1/docs">Docs</a>
        <a href="/leaderboard">MCP Leaderboard</a>
        <a href="/dashboard">Business Dashboard</a>
        <a href="/v1/docs/quickstart" class="pill">10s Quickstart</a>
      </nav>
    </div>
  </header>

  <main class="layout">
    <aside class="sidebar">
      <div class="side-head">ESW-P000001 Documentation</div>
      ${sidebarItems}
      <div style="margin:14px 8px 4px;padding-top:12px;border-top:1px solid var(--border);font-size:0.78rem;color:var(--muted);">
        Machine Discovery:<br>
        <a href="/llms.txt">/llms.txt</a> · <a href="/llms-full.txt">/llms-full.txt</a> · <a href="/openapi.json">/openapi.json</a> · <a href="/.well-known/agent-card.json">AgentCard</a>
      </div>
    </aside>
    <article class="doc-article">
      <div class="doc-toolbar">
        <span>Canonical URL: <code>${safeBase}/v1/docs/${escapeHtml(meta.slug)}</code></span>
        <a class="raw-btn" href="/v1/docs/${escapeHtml(meta.slug)}.md">Raw Markdown (.md) for AI Agents</a>
      </div>
      ${renderedBody}
    </article>
  </main>
</body>
</html>`;
}
