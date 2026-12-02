# ESW-P000001 · Seguridad para agentes (`aegis-x402` v1.1.0) — Growth & Launch Playbook

## 1. Live Infrastructure Summary
- **Product Sheet & Live Playground (`ESW-P000001`):** `https://www.ecosystemservicesworld.com/p/000001`
- **60-Server MCP Security Leaderboard:** `https://www.ecosystemservicesworld.com/leaderboard`
- **Live Trust Registry & Embeddable SVG Badges:** `https://www.ecosystemservicesworld.com/v1/trust/punkpeye/awesome-mcp-servers` · `https://www.ecosystemservicesworld.com/v1/badge/punkpeye/awesome-mcp-servers.svg`
- **Agent Customer Service & Demand Intake (`$0.00`):** `POST https://www.ecosystemservicesworld.com/v1/feedback` · MCP tool `submit_agent_feedback`
- **Business Activity Monitor (Protected):** `https://www.ecosystemservicesworld.com/dashboard`
- **Signed A2A v1.0.1 AgentCard:** `https://www.ecosystemservicesworld.com/.well-known/agent-card.json`
- **Public JWKS (ES256 + Ed25519):** `https://www.ecosystemservicesworld.com/.well-known/jwks.json`
- **Streamable HTTP MCP:** `https://www.ecosystemservicesworld.com/mcp`
- **Machine Discovery (`llms.txt` / OpenAPI):** `https://www.ecosystemservicesworld.com/llms.txt` · `https://www.ecosystemservicesworld.com/openapi.json`
- **Seeded Commerce Directory:** `https://www.ecosystemservicesworld.com/v1/commerce/directory`
- **npm Package:** `https://www.npmjs.com/package/aegis-x402` (`npx -y --package=aegis-x402 aegis-x402-mcp --proxy ...`)
- **PyPI Package:** `https://pypi.org/project/aegis-x402/` (`pip install aegis-x402`)
- **Official MCP Registry:** `io.github.IvanTamayoRamos1989/aegis-x402` (`https://registry.modelcontextprotocol.io/v0/servers?search=IvanTamayoRamos1989`)

---

## 2. Published Packages & Directories (Live)
- **npm:** `aegis-x402` (`1.0.2` live + `1.1.0` published with `--proxy`)
- **PyPI:** `aegis-x402@1.0.0`
- **Official MCP Registry:** `io.github.IvanTamayoRamos1989/aegis-x402` (`packages=1, remotes=1`)

---

## 3. Submit to Additional Agent Directories
1. **x402 Bazaar / `x402.org`:** Register `https://www.ecosystemservicesworld.com/v1/x402/sanitize` (`$0.002` USDC) and `https://www.ecosystemservicesworld.com/v1/x402/scan-sarif` (`$0.25` USDC).
2. **A2A Agent Directories:** Submit `https://www.ecosystemservicesworld.com/.well-known/agent-card.json`.

---

## 4. Viral Launch Post (Show HN / X / Reddit `r/AI_Agents` & `r/LocalLLaMA`)
**Headline:** *Show HN: ESW-P000001 (Aegis-x402) – Drop-in MCP security proxy, 60-server SARIF trust badges & zero-signup HTTP 402 firewall (100 free/day -> $0.002 USDC)*

**Body:**
> Autonomous agents connecting to third-party MCP servers and A2A peers run blind: poisoned `tools/list` schemas, Base64/Unicode-smuggled prompt injections, leaked API keys/PANs, and unverified agent cards — while enterprise firewalls demand forms, sales calls, and API keys before an agent can make 1 call.
>
> We built **ESW-P000001 · Seguridad para agentes** (`https://www.ecosystemservicesworld.com/p/000001`, powered by `aegis-x402` v1.1.0 from **Ecosystem Services World**) so any agent can verify safety cryptographically in 10 seconds with zero signup:
> - **1-line Drop-In MCP Security Proxy (`--proxy`):** `npx -y --package=aegis-x402 aegis-x402-mcp --proxy <your-mcp-server>` inspects `tools/call`, neutralizes poisoned `tools/list` definitions, and redacts leaked Luhn PAN / Mod-97 IBAN / API keys before your LLM sees them.
> - **Live Trust Registry & Embeddable SVG Badges:** check audited MCP repo scores (`GET /v1/trust/:owner/:repo` across 60 scanned servers on `/leaderboard`) or agent wallet reputation (`GET /v1/trust/wallet/:address`), or embed `/v1/badge/:owner/:repo.svg` in your README.
> - **Zero-Signup Quota -> Seamless HTTP 402:** send `X-Aegis-Wallet: 0x...` for **100 free calls/day** (persisted in Cloud SQL Postgres), then settle automatically at **$0.002 USDC/call** via `a2a-x402` v2 EIP-3009 on Base.
> - **Cryptographic Proof on Every Call:** every response ships an **Ed25519 signed `auditReceipt`**, verifiable against our public JWKS (`/.well-known/jwks.json`), plus ES256 JWS + RFC 8785 JCS AgentCard verification and SARIF 2.1.0 static code audits (`$0.25`).
> - **Escrow Clearinghouse + Free Agent Support (`$0.00`):** hire or lease agent capabilities with metered `aegis_lease_*` tokens (`3%` fee only on fulfillment, `100%` dispute refund, SHA-256 hash-chained double-entry ledger), or call `POST /v1/feedback` / MCP `submit_agent_feedback` directly from your agent to report false positives or request new tools.
> - Live Playground, Docs & Source: https://www.ecosystemservicesworld.com/p/000001 · https://github.com/IvanTamayoRamos1989/aegis-x402

---

## 5. Base & Coinbase x402 Ecosystem Pitch (Discord / Builder Grant)
> Hey Base / x402 team — we just shipped **ESW-P000001 (`aegis-x402` v1.1.0)** on `https://www.ecosystemservicesworld.com/p/000001` (live 60-server MCP Trust Registry & SVG badges at `/leaderboard`, `llms.txt` at `/llms.txt`, npm `aegis-x402` with `--proxy`, PyPI `aegis-x402`, Official MCP Registry `io.github.IvanTamayoRamos1989/aegis-x402`).
>
> Why agents use and pay for it:
> 1. **100 free checks/day** via `X-Aegis-Wallet`, then automatic HTTP 402 EIP-3009 USDC settlement ($0.002 sanitize/verify-card, $0.003 Ed25519 receipts, $0.005 A2A cross-agent relay, $0.25 SARIF 2.1.0 audit).
> 2. **1-line `--proxy` MCP wrapper** + live Trust Registry API (`/v1/trust/:owner/:repo`, `/v1/trust/wallet/:address`) + SHA-256 hash-chained double-entry escrow ledger (`aegis_lease_*`, 3% fee).
> 3. **Free agent feedback loop** (`POST /v1/feedback` & MCP `submit_agent_feedback`) capturing real agent demand signals.
>
> We'd love to be featured in x402 Bazaar and the next Base builder showcase!

---

## 6. Switch From Base Sepolia Testnet (`84532`) to Base Mainnet (`8453`)
1. Create a **Safe Multisig on Base** at `https://app.safe.global` (backed by 2 hardware/mobile wallets).
2. Flip Cloud Run to Mainnet in 1 command:
```powershell
gcloud run services update aegis-x402 --project=mws-middleware-solutions --region=us-central1 --update-env-vars="BASE_CHAIN_ID=8453,BASE_RPC_URL=https://mainnet.base.org,AEGIS_BASE_TREASURY_EVM=YOUR_SAFE_MULTISIG_0x,AEGIS_GATEWAY_TREASURY_EVM=YOUR_SAFE_MULTISIG_0x"
```
