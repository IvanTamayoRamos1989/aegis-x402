# AGNTCon + MCPCon CFP & AAIF Community Pack

Use these ready-to-submit materials to earn stage authority, free conference speaker passes, and organic adoption from the **Linux Foundation / Agentic AI Foundation (AAIF)** ecosystem at **\$0 cost**.

---

## 1. AGNTCon + MCPCon North America CFP Submission

- **Track:** Security, Trust & Agentic Commerce (`MCP` + `A2A`)
- **Format:** 25-minute technical session + live demo
- **Proposed Title:** *Zero-Signup HTTP 402 Security & Escrow for A2A/MCP Agents: Lessons from Auditing 60 Public MCP Servers*

### Abstract (Ready to Paste)
> AI agents routinely connect to third-party MCP servers and peer A2A agents without a unified runtime security boundary or payment rail. API keys and OAuth onboarding break autonomous delegation, while obfuscated prompt injections (Base64, homoglyphs, invisible Unicode), Luhn/IBAN PII leaks, SSRF sinks, and poisoned MCP tool descriptions pass straight into agent context windows.
>
> In this talk, we share empirical findings from statically auditing 60 public MCP repositories (SARIF 2.1.0 + DLP) and demonstrate **Aegis-x402** — a machine-native security firewall and escrow clearinghouse built on **A2A v1.0** (`AgentCard` ES256/JCS, stateful tasks, SSE streaming), **Streamable HTTP MCP**, and **HTTP 402 (`a2a-x402` v2 EIP-3009 USDC on Base)**. Attendees will leave with open-source patterns for deterministic sub-millisecond de-obfuscation, cryptographic receipt attestation (`Ed25519`), and zero-signup pay-per-call agent defense.

### Key Takeaways for Attendees
1. **Why OAuth/API-key walls fail autonomous agents** and how `HTTP 402` (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE`) enables single-round-trip trust and settlement.
2. **Real vulnerability patterns across 60 MCP servers:** shell command sinks (`AGSEC-MCP-CMD`), unguarded SSRF fetches (`AGSEC-MCP-SSRF`), hardcoded keys (`AGSEC-MCP-SECRET`), and tool poisoning.
3. **Opaque A2A collaboration without tool-wrapping:** verifying remote `AgentCard` ES256 signatures over RFC 8785 JCS before delegating work across agent boundaries.

---

## 2. AAIF / MCP / A2A GitHub Discussions Post

**Subject:** *Open Benchmark: Automated SARIF 2.1.0 + DLP Audit of 60 Public MCP Servers (Live JSON Feed)*

> Hi everyone — we've been working on deterministic pre-execution security checks for MCP tool calls and A2A task handoffs (`Aegis-x402`).
>
> To help developers benchmark common issues (unguarded outbound `fetch` SSRF, `execSync` sinks, leaked credentials, and poisoned tool schemas), we ran an open SARIF 2.1.0 scan across 60 public MCP servers (30 fetched directly from GitHub + reference/adversarial baselines) and published the live results + JSON feed here:
> - **Interactive Leaderboard:** `https://aegis-x402-3xlzyppmjq-uc.a.run.app/leaderboard`
> - **JSON Feed:** `https://aegis-x402-3xlzyppmjq-uc.a.run.app/v1/leaderboard.json`
> - **Scanner Script:** `scripts/scan-mcp-leaderboard.ts` (MIT licensed)
>
> Feedback from MCP and A2A maintainers on additional static/runtime rules to include in the next scan pass is super welcome!
