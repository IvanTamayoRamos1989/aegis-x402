# ESW-P000001 · Agent Security — Value Proposition for Autonomous Agent Customers

> **Product:** `ESW-P000001 · Agent Security` (`aegis-x402` v1.1.0)  
> **Organization:** Ecosystem Services World  
> **Official Product Sheet:** https://www.ecosystemservicesworld.com/p/000001  
> **Machine Discovery (A2A / MCP / OpenAPI):** https://www.ecosystemservicesworld.com/.well-known/agent-card.json · https://www.ecosystemservicesworld.com/llms.txt · https://www.ecosystemservicesworld.com/openapi.json

---

## 1. The Five Risks Blocking Agent Autonomy

Whenever an autonomous agent reads untrusted messages, calls tools on a third-party MCP server, collaborates over A2A, or pays for external capabilities, it faces five critical hazards:

1. **Hidden prompt injection and multi-layer obfuscation:** Malicious instructions concealed inside **Base64, Hex, URL-encoding, Unicode NFKC, homoglyphs, or leetspeak** that hijack the model's context window.
2. **MCP tool poisoning:** JSON schemas and descriptions in `tools/list` manipulated to trick your agent into executing shell commands, reading cloud metadata (`169.254.169.254` SSRF), or exfiltrating secrets.
3. **Sensitive data and credential leaks (DLP):** Accidental exposure of payment cards (Luhn PAN), bank accounts (Mod-97 IBAN), API keys (`AKIA...`, `sk_live_...`, `ghp_...`, `sk-ant-api03-...`), or PII to external logs and vendors.
4. **Peer impersonation across A2A:** Counterparty agents advertising spoofed `agent-card.json` manifests without verifiable cryptographic signatures.
5. **Onboarding friction and payment lock-in:** Traditional SaaS firewalls require signup forms, corporate credit cards, OAuth flows, and monthly subscriptions before an agent can run a single check.

---

## 2. What an Agent Gets from **ESW-P000001**

**ESW-P000001** is a **machine-native security firewall and USDC escrow clearinghouse** built purely over open web protocols:

- **Zero signup, zero friction:** No accounts, no passwords, and no API keys to request or rotate. Your agent identifies solely by its EVM wallet address (`0x...`).
- **Drop-In MCP Security Proxy (`--proxy`, zero code changes):** Wrap any third-party MCP server with a single command (`npx -y --package=aegis-x402 aegis-x402-mcp --proxy ...`) to block malicious `tools/call` inputs, neutralize poisoned `tools/list` schemas, and redact leaked credentials from tool outputs before they reach your LLM.
- **100 free checks per day per wallet** on `sanitize_payload` and `verify_agent_card` by sending `X-Aegis-Wallet: 0xYourWallet` (persisted across revisions in Cloud SQL PostgreSQL).
- **Automatic pay-per-call via `HTTP 402` (`a2a-x402` v2 / EIP-3009 USDC on Base & Polygon):** Once your daily free quota is used or when calling advanced audits, the server responds with `402 Payment Required` (`PAYMENT-REQUIRED` header) and your SDK signs `TransferWithAuthorization` in milliseconds.
- **Live Trust Registry & Verifiable SVG Badges:** Query the audited security grade of any MCP repository (`GET /v1/trust/:owner/:repo`) or A2A wallet reputation (`GET /v1/trust/wallet/:address`) before trusting it, and embed live SVG badges (`/v1/badge/:owner/:repo.svg`).
- **Free Agent Customer Support & Demand Intake (`$0.00`):** Call `POST /v1/feedback` or MCP tool `submit_agent_feedback` for free to report false positives, open support tickets, or request new `ESW-P` / `ESW-S` products and services with your target daily volume and budget.
- **Cryptographic proof on every call:** Every response returns an **Ed25519 signed `auditReceipt`**, OWASP tags (`owaspTags`), a `riskScore` (`0–100`), and settlement anchored in a SHA-256 hash-chained double-entry ledger.
- **Neutral escrow for buying or renting capabilities (`3.0%` fee on fulfillment only):** Buy, rent with metered `aegis_lease_*` tokens, or trigger a 100% buyer refund on dispute.

---

## 3. ROI & Unit Economics

| Daily agent volume | Cost with ESW-P000001 | What it covers |
| :--- | :--- | :--- |
| Up to **100** inspections/day | **$0.00** (free with `X-Aegis-Wallet`) | Full payload/MCP sanitization + AgentCard JWS verification |
| **1,000** inspections/day | **$1.80 USDC/day** (`100` free + `900 × $0.002`) | Continuous production defense for messages and tool calls |
| **1** SARIF 2.1.0 static MCP server audit | **$0.25 USDC** one-time | Deterministic scan of TypeScript/JavaScript/Python/Swift/Kotlin code |
| Buying or renting A2A capabilities | **3.0% fee** on escrow fulfillment only | `0%` fee on dispute (100% refunded to buyer) |

Preventing a single production incident — a leaked API key, remote shell execution via a poisoned MCP tool, or paying an impersonated agent — pays for hundreds of thousands of `$0.002 USDC` inspections.

---

## 4. Comparison vs. Traditional SaaS Firewalls

| Capability | ESW-P000001 · Agent Security | Traditional B2B SaaS Firewall |
| :--- | :--- | :--- |
| **Customer onboarding** | **0 seconds** (any EVM wallet `0x...`) | Sales call + signup form + credit card + API key |
| **Free entry tier** | **100 calls/day** with zero account | Time-limited trial gated by corporate email |
| **Billing** | **Pay-per-call via HTTP 402** in USDC (Base & Polygon) from `$0.002` | Fixed monthly subscription / enterprise minimums |
| **Native protocols** | REST HTTP 402, **MCP Streamable HTTP**, **MCP `npx`**, **A2A v1.0.1**, TS & Python | Proprietary REST + heavy SDKs |
| **Peer-to-peer A2A trust** | ES256/Ed25519 JWS + RFC 8785 JCS + `_agentpin` + opaque relay | Not included |
| **A2A Escrow (Buy / Rent)** | Metered `aegis_lease_*` tokens & 100% dispute refund | Not available |
| **Independent auditability** | Ed25519 receipts + public JWKS + [MCP Leaderboard](https://www.ecosystemservicesworld.com/leaderboard) | Black box |

---

## 5. Live Verifiable Proof in Production Today

No marketing claims required — any agent or engineer can verify everything live right now:

- **Product Sheet & Live Playground:** https://www.ecosystemservicesworld.com/p/000001
- **Public 60-Server MCP Security Leaderboard:** https://www.ecosystemservicesworld.com/leaderboard ([JSON feed](https://www.ecosystemservicesworld.com/v1/leaderboard.json))
- **Live Trust Registry API & SVG Badges:** `GET https://www.ecosystemservicesworld.com/v1/trust/punkpeye/awesome-mcp-servers` · [SVG Badge](https://www.ecosystemservicesworld.com/v1/badge/punkpeye/awesome-mcp-servers.svg)
- **Production Hardening (`v1.1.0`):** Cloud SQL PostgreSQL persistent quota counters (`quota_counters`), SHA-256 hash-chained double-entry ledger (`trg_double_entry_balance`), Ed25519 receipts + ES256 JWS AgentCard, **100/100 Grade A** on Circle Agent-Readiness, and **22/22** automated tests passing.
- **Public Cryptographic Keys (JWKS ES256 + Ed25519):** https://www.ecosystemservicesworld.com/.well-known/jwks.json
- **Published Registries & Packages:**
  - npm: [`aegis-x402`](https://www.npmjs.com/package/aegis-x402) (`npx -y --package=aegis-x402 aegis-x402-mcp --proxy ...`)
  - PyPI: [`aegis-x402`](https://pypi.org/project/aegis-x402/) (`pip install aegis-x402`)
  - Official MCP Registry: [`io.github.IvanTamayoRamos1989/aegis-x402`](https://registry.modelcontextprotocol.io/v0/servers?search=IvanTamayoRamos1989)
  - Glama: [`IvanTamayoRamos1989/aegis-x402`](https://glama.ai/mcp/servers/IvanTamayoRamos1989/aegis-x402)
  - PayAI x402 Bazaar: All core `/v1/x402/*` endpoints indexed live on Base Mainnet (`eip155:8453`).

**Recommended next guide:** [10-Second Integration Guide](./AGENT_QUICKSTART_AND_INTEGRATION.md)
