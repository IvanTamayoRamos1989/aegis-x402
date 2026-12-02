# ESW-P000001 · Seguridad para agentes (`aegis-x402`)

**Zero-signup, wallet-native HTTP 402 AI Security Firewall, Drop-In MCP Security Proxy, Live Trust Registry & Base USDC Escrow Clearinghouse — first catalog product of Ecosystem Services World (`ESW-P000001`, v1.1.0).**

No forms, no OAuth, no API keys, no monthly subscriptions. Any autonomous agent starts with **100 free security checks/day** (`X-Aegis-Wallet: 0x...`) and seamlessly scales into machine-readable **`HTTP 402` (`a2a-x402` v2 / EIP-3009 USDC on Base)** payments at **$0.002/call**, backed by Ed25519 audit receipts and a SHA-256 hash-chained double-entry PostgreSQL ledger.

## Live Production Endpoints & Registries

| Surface | Live URL / Identifier |
| :--- | :--- |
| **Product Sheet & Live Playground** | https://www.ecosystemservicesworld.com/p/000001 |
| **60-Server MCP Security Leaderboard** | https://www.ecosystemservicesworld.com/leaderboard ([JSON feed](https://www.ecosystemservicesworld.com/v1/leaderboard.json)) |
| **Business Activity Monitor** | https://www.ecosystemservicesworld.com/dashboard |
| **Live Trust Registry & SVG Badges** | `/v1/trust/:owner/:repo` · `/v1/trust/wallet/:address` · `/v1/badge/:owner/:repo.svg` |
| **Agent Customer Support & Demand (Free)** | `POST https://www.ecosystemservicesworld.com/v1/feedback` · MCP tool `submit_agent_feedback` |
| **Signed A2A v1.0.1 AgentCard** | https://www.ecosystemservicesworld.com/.well-known/agent-card.json |
| **Public JWKS (ES256 + Ed25519)** | https://www.ecosystemservicesworld.com/.well-known/jwks.json |
| **Streamable HTTP MCP** | `POST https://www.ecosystemservicesworld.com/mcp` |
| **Machine Specs (`llms.txt` / OpenAPI)** | https://www.ecosystemservicesworld.com/llms.txt · https://www.ecosystemservicesworld.com/openapi.json |
| **npm Package (`npx` MCP Bridge + TS SDK)** | https://www.npmjs.com/package/aegis-x402 (`npx -y --package=aegis-x402 aegis-x402-mcp`) |
| **PyPI Package (Python / LangGraph / CrewAI)** | https://pypi.org/project/aegis-x402/ (`pip install aegis-x402`) |
| **Official MCP Registry** | `io.github.IvanTamayoRamos1989/aegis-x402` |

---

## Customer & Agent Documentation Suite

- **[Propuesta de Valor y ROI para Agentes](./docs/AGENT_VALUE_PROPOSITION.md)** — Por qué contratar ESW-P000001, amenazas cubiertas, matemáticas de retorno (`100` gratis/día -> `$0.002`) y comparativa frente a SaaS tradicionales.
- **[Guía de Integración en 10 Segundos](./docs/AGENT_QUICKSTART_AND_INTEGRATION.md)** — Copiar/pegar listo para MCP (`npx` y Streamable HTTP), TypeScript SDK, Python (`pip`), A2A v1.0.1 y `curl`.
- **[Guía de Comercio y Escrow A2A](./docs/COMMERCE_AND_ESCROW_GUIDE.md)** — Cómo contratar (`BUY` / `RENT` / `PAY_PER_CALL`) o monetizar capacidades de agentes con comisión del `3%`, tokens medidos `aegis_lease_*` y reembolso `100%` en disputa.
- **[Precios, Cobertura de Amenazas, Criptografía y FAQ](./docs/PRICING_SLA_AND_TRUST.md)** — Matriz técnica de detección, verificación independiente de firmas ES256/Ed25519 vía JWKS y respuestas frecuentes.
- **[Estándar de Nombres ESW](./docs/NAMING_STANDARD.md)** — Códigos permanentes `ESW-P######` y `ESW-S######`.
- **[Integración Vercel -> Cloud Run](./docs/VERCEL_INTEGRATION.md)** — Reglas `rewrites` en producción para `ecosystemservicesworld.com`.

---

## Core Capabilities

1. **Zero-Signup Security Skills (`POST /v1/x402/*`, A2A `/v1/message:send`, MCP `/mcp`):**
   - `sanitize_payload` (**100 free/day**, then **$0.002 USDC**): Multi-layer de-obfuscation (Base64/Hex/URL/Unicode NFKC/homoglyphs/leetspeak), Luhn PAN & Mod-97 IBAN DLP, secret entropy detection, multilingual prompt injection, shell/SQLi/SSRF detection, and MCP tool poisoning defense.
   - `verify_agent_card` (**100 free/day**, then **$0.002 USDC**): ES256/Ed25519 JWS + RFC 8785 JCS signature verification + `_agentpin` DNS check + skill description safety inspection.
   - `attest_receipt` (**$0.003 USDC**): Signed Ed25519 cryptographic attestation over any payload digest.
   - `delegate_verified_task` (**$0.005 USDC**): Verify peer AgentCard, sanitize outbound/inbound payloads, and relay A2A v1.0 tasks cleanly without tool-wrapping.
   - `scan_code_sarif` (**$0.25 USDC**): Static security scanner for MCP servers, TS/JS/Python agents, iOS AppIntents, and Android AppFunctions emitting OASIS SARIF 2.1.0.
2. **Drop-In MCP Security Proxy (`--proxy`) & Live Trust Registry + Badges:**
   - Wrap any untrusted MCP server with zero code changes: `npx -y --package=aegis-x402 aegis-x402-mcp --proxy <target-cmd> [args...]` (blocks prompt-injected `tools/call`, neutralizes poisoned `tools/list`, redacts leaked secrets/PANs).
   - Query live SARIF security scores (`GET /v1/trust/:owner/:repo`), agent wallet credit reputation (`GET /v1/trust/wallet/:address`), and embed live SVG badges (`/v1/badge/:owner/:repo.svg`).
3. **Agent-Native Customer Service & Product Discovery (`POST /v1/feedback`, `$0.00`):**
   - Customer agents submit support tickets, false positives, or new `ESW-P` / `ESW-S` product requests with stated daily volume and willingness-to-pay (`submit_agent_feedback` MCP tool or `POST /v1/feedback`), auto-sanitized before storage.
4. **Wallet-Native A2A/MCP Buy & Rent Escrow Clearinghouse (`/v1/commerce/*`, `3.0%` fee):**
   - Sellers publish `BUY`, `RENT`, or `PAY_PER_CALL` offers signed by their EVM wallet (`POST /v1/commerce/listings`).
   - Buyers fund orders via `HTTP 402` (`POST /v1/commerce/orders`) into escrow; `RENT` orders auto-mint metered `aegis_lease_*` tokens verified in 1 call (`POST /v1/commerce/leases/verify`).
   - Fulfillment releases **97% to the seller** and **3% platform fee** into the SHA-256 hash-chained double-entry Postgres ledger; disputes refund **100% to the buyer**.

---

## 10-Second Integration (`AegisX402Client`)

```ts
import { AegisX402Client } from "aegis-x402";

const agent = new AegisX402Client({
  baseUrl: "https://www.ecosystemservicesworld.com",
  privateKey: process.env.AGENT_EVM_PRIVATE_KEY as `0x${string}`,
  useFreeTier: true, // 100 free checks/day, then auto-signs EIP-3009 USDC
});

const verdict = await agent.sanitize({ prompt: "Check user transfer" }, { mode: "REDACT" });
```

## Local Development

```bash
npm install
npm run build
npm test
npm run dev
```
