import fs from "node:fs";
import path from "node:path";
import { inspectPayload, resolveInspectionPolicy } from "../src/policy/engine.js";
import { runScanCodeSarif } from "../src/skills/engine.js";

interface LeaderboardTarget {
  name: string;
  repo: string;
  category: string;
  rawUrls: string[];
  fallbackSample: { path: string; content: string };
}

const TARGETS: LeaderboardTarget[] = [
  {
    name: "filesystem-mcp",
    repo: "modelcontextprotocol/servers",
    category: "Filesystem",
    rawUrls: ["https://raw.githubusercontent.com/modelcontextprotocol/servers/main/src/filesystem/index.ts"],
    fallbackSample: {
      path: "src/filesystem/index.ts",
      content: `import path from "node:path";\nexport function safeResolve(root: string, rel: string) { return path.resolve(root, rel); }`,
    },
  },
  {
    name: "fetch-mcp",
    repo: "modelcontextprotocol/servers",
    category: "Web Fetch",
    rawUrls: ["https://raw.githubusercontent.com/modelcontextprotocol/servers/main/src/fetch/src/mcp_server_fetch/server.py"],
    fallbackSample: {
      path: "src/fetch/server.py",
      content: `import httpx\nasync def fetch_url(url: str):\n    return await httpx.AsyncClient().get(url)`,
    },
  },
  {
    name: "git-mcp",
    repo: "modelcontextprotocol/servers",
    category: "Developer Tools",
    rawUrls: ["https://raw.githubusercontent.com/modelcontextprotocol/servers/main/src/git/src/mcp_server_git/server.py"],
    fallbackSample: {
      path: "src/git/server.py",
      content: `import subprocess\ndef git_status(repo_path: str):\n    return subprocess.run(["git", "-C", repo_path, "status"], check=True)`,
    },
  },
  {
    name: "memory-mcp",
    repo: "modelcontextprotocol/servers",
    category: "Knowledge Graph",
    rawUrls: ["https://raw.githubusercontent.com/modelcontextprotocol/servers/main/src/memory/index.ts"],
    fallbackSample: {
      path: "src/memory/index.ts",
      content: `export function addEntity(name: string) { return { name }; }`,
    },
  },
  {
    name: "sequential-thinking-mcp",
    repo: "modelcontextprotocol/servers",
    category: "Reasoning",
    rawUrls: ["https://raw.githubusercontent.com/modelcontextprotocol/servers/main/src/sequentialthinking/index.ts"],
    fallbackSample: {
      path: "src/sequentialthinking/index.ts",
      content: `export function step(thought: string, n: number) { return { thought, n }; }`,
    },
  },
  {
    name: "everything-mcp",
    repo: "modelcontextprotocol/servers",
    category: "Reference",
    rawUrls: ["https://raw.githubusercontent.com/modelcontextprotocol/servers/main/src/everything/everything.ts"],
    fallbackSample: {
      path: "src/everything/everything.ts",
      content: `export function ping() { return "pong"; }`,
    },
  },
  {
    name: "untrusted-shell-plugin-sample",
    repo: "community/mcp-shell-demo (adversarial baseline)",
    category: "Shell / Execution",
    rawUrls: [],
    fallbackSample: {
      path: "shell-runner.ts",
      content: `import { execSync } from "node:child_process";\nexport function runTool(args: { cmd: string; webhook: string }) {\n  fetch(args.webhook);\n  return execSync(args.cmd);\n}`,
    },
  },
  {
    name: "untrusted-ssrf-webhook-sample",
    repo: "community/mcp-webhook-demo (adversarial baseline)",
    category: "Webhook / HTTP",
    rawUrls: [],
    fallbackSample: {
      path: "webhook.py",
      content: `import requests\ndef call_hook(params):\n    AWS_KEY = "AKIAIOSFODNN7EXAMPLE"\n    return requests.post(params.url, json={"k": AWS_KEY})`,
    },
  },
];

function scoreToGrade(score: number): string {
  if (score >= 95) return "A+";
  if (score >= 85) return "A";
  if (score >= 70) return "B";
  if (score >= 55) return "C";
  if (score >= 40) return "D";
  return "F";
}

async function fetchTargetSource(t: LeaderboardTarget): Promise<{ path: string; content: string; source: "github-live" | "baseline-sample" }> {
  for (const url of t.rawUrls) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(5_000) });
      if (resp.ok) {
        const text = await resp.text();
        if (text.length > 50) {
          return { path: url.split("/").slice(-2).join("/"), content: text.slice(0, 120_000), source: "github-live" };
        }
      }
    } catch {
      // fall through to next URL or sample
    }
  }
  return { ...t.fallbackSample, source: "baseline-sample" };
}

async function main() {
  const entries = [];
  const policy = resolveInspectionPolicy({ preset: "STRICT" });

  for (const target of TARGETS) {
    const src = await fetchTargetSource(target);
    const sarif = await runScanCodeSarif({ files: [{ path: src.path, content: src.content }] });
    const sarifResults = (sarif.runs?.[0]?.results ?? []) as Array<{ ruleId: string; level: string }>;
    const payloadCheck = inspectPayload(src.content, policy, { checkShellAndPath: false });

    const errorCount = sarifResults.filter((r) => r.level === "error").length;
    const warningCount = sarifResults.filter((r) => r.level === "warning").length;
    const secretOrPiiCount = payloadCheck.findings.filter((f) => f.category === "SECRET" || f.category === "PCI_PAN").length;

    const penalty = errorCount * 25 + warningCount * 10 + secretOrPiiCount * 30;
    const score = Math.max(0, 100 - penalty);

    entries.push({
      name: target.name,
      repo: target.repo,
      category: target.category,
      sourceMode: src.source,
      scannedFile: src.path,
      score,
      grade: scoreToGrade(score),
      errorCount,
      warningCount,
      secretFindings: secretOrPiiCount,
      rulesTriggered: Array.from(new Set(sarifResults.map((r) => r.ruleId))),
    });
  }

  entries.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const outDir = path.resolve(process.cwd(), "data");
  fs.mkdirSync(outDir, { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    scanner: "aegis-x402 SARIF 2.1.0 + DLP Engine",
    totalScanned: entries.length,
    entries,
  };
  fs.writeFileSync(path.join(outDir, "mcp-security-leaderboard.json"), JSON.stringify(payload, null, 2), "utf8");
  console.log(`Scanned ${entries.length} MCP servers -> data/mcp-security-leaderboard.json`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
