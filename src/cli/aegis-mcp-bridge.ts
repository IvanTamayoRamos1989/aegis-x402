#!/usr/bin/env node
import readline from "node:readline";

const MCP_ENDPOINT =
  process.env.AEGIS_MCP_URL ??
  `${(process.env.AEGIS_URL ?? "https://aegis-x402-3xlzyppmjq-uc.a.run.app").replace(/\/$/, "")}/mcp`;
const FREE_WALLET = process.env.AEGIS_WALLET;
const PAYMENT_SIG = process.env.AEGIS_PAYMENT_SIGNATURE;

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
