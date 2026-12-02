#!/usr/bin/env node
import { spawn } from "node:child_process";
import readline from "node:readline";
import { inspectInboundMcpMessage, inspectOutboundMcpMessage, type JsonRpcMessage } from "./mcp-proxy-core.js";

const BASE_URL = (
  process.env.AEGIS_BASE_URL ??
  process.env.AEGIS_URL ??
  "https://www.ecosystemservicesworld.com"
).replace(/\/$/, "");
const MCP_ENDPOINT = process.env.AEGIS_MCP_URL ?? `${BASE_URL}/mcp`;
const FREE_WALLET = process.env.AEGIS_WALLET;
const PAYMENT_SIG = process.env.AEGIS_PAYMENT_SIGNATURE;

const args = process.argv.slice(2);
const proxyIdx = args.indexOf("--proxy");

if (proxyIdx !== -1) {
  const targetArgs = args.slice(proxyIdx + 1);
  if (targetArgs.length === 0) {
    process.stderr.write("Usage: aegis-x402-mcp --proxy <command> [args...]\n");
    process.exit(1);
  }

  const [cmd, ...cmdArgs] = targetArgs;
  const child = spawn(cmd, cmdArgs, {
    stdio: ["pipe", "pipe", "inherit"],
    shell: process.platform === "win32",
  });

  const proxyOpts = {
    baseUrl: BASE_URL,
    walletAddress: FREE_WALLET,
    paymentSignature: PAYMENT_SIG,
    mode: (process.env.AEGIS_PROXY_MODE as "BLOCK" | "REDACT" | "AUDIT" | undefined) ?? "REDACT",
  };

  const clientRl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const childRl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });

  clientRl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcMessage;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcMessage;
    } catch {
      child.stdin.write(`${trimmed}\n`);
      return;
    }
    try {
      const inspected = await inspectOutboundMcpMessage(parsed, proxyOpts);
      if (inspected.action === "BLOCK") {
        process.stdout.write(`${JSON.stringify(inspected.errorResponse)}\n`);
      } else {
        child.stdin.write(`${JSON.stringify(inspected.message)}\n`);
      }
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: parsed.id ?? null,
          error: { code: -32603, message: err instanceof Error ? err.message : "Proxy sanitize error" },
        })}\n`
      );
    }
  });

  childRl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: JsonRpcMessage;
    try {
      parsed = JSON.parse(trimmed) as JsonRpcMessage;
    } catch {
      process.stdout.write(`${trimmed}\n`);
      return;
    }
    try {
      const checked = await inspectInboundMcpMessage(parsed, proxyOpts);
      process.stdout.write(`${JSON.stringify(checked)}\n`);
    } catch {
      process.stdout.write(`${trimmed}\n`);
    }
  });

  clientRl.on("close", () => child.stdin.end());
  child.on("exit", (code) => process.exit(code ?? 0));
} else {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    let reqId: unknown = null;
    try {
      const parsed = JSON.parse(trimmed) as { id?: unknown; method?: string };
      reqId = parsed.id ?? null;

      // Notifications (no id) require no JSON-RPC response
      if (parsed.id === undefined && parsed.method?.startsWith("notifications/")) {
        return;
      }

      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (FREE_WALLET) headers["X-Aegis-Wallet"] = FREE_WALLET;
      if (PAYMENT_SIG) headers["PAYMENT-SIGNATURE"] = PAYMENT_SIG;

      const resp = await fetch(MCP_ENDPOINT, {
        method: "POST",
        headers,
        body: trimmed,
      });
      const text = await resp.text();
      if (text.trim().length > 0) {
        process.stdout.write(`${text.trim()}\n`);
      }
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: reqId,
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : "Bridge forwarding error",
          },
        })}\n`
      );
    }
  });
}
