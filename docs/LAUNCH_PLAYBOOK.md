# ESW-P000001 · Seguridad para agentes (`aegis-x402`) — Growth & Launch Playbook

## 1. Live Infrastructure Summary
- **Product Sheet & Playground (`ESW-P000001`):** `https://www.ecosystemservicesworld.com/p/000001`
- **Business Activity Monitor:** `https://www.ecosystemservicesworld.com/dashboard`
- **MCP Security Leaderboard (60 Servers):** `https://www.ecosystemservicesworld.com/leaderboard`
- **Signed A2A v1.0.1 AgentCard:** `https://www.ecosystemservicesworld.com/.well-known/agent-card.json`
- **Streamable HTTP MCP:** `https://www.ecosystemservicesworld.com/mcp`
- **Machine Discovery (`llms.txt` / OpenAPI):** `https://www.ecosystemservicesworld.com/llms.txt` · `https://www.ecosystemservicesworld.com/openapi.json`
- **Seeded Commerce Directory:** `https://www.ecosystemservicesworld.com/v1/commerce/directory`
- **GCP Backend (`mws-middleware-solutions`, `us-central1`):** `https://aegis-x402-3xlzyppmjq-uc.a.run.app`
- **npm Package:** `https://www.npmjs.com/package/aegis-x402` (`npx -y --package=aegis-x402 aegis-x402-mcp`)
- **PyPI Package:** `https://pypi.org/project/aegis-x402/` (`pip install aegis-x402`)
- **Official MCP Registry:** `io.github.IvanTamayoRamos1989/aegis-x402` (`https://registry.modelcontextprotocol.io/v0/servers?search=IvanTamayoRamos1989`)

---

## 2. Published Packages & Directories (Live)
- **npm:** `aegis-x402@1.0.2` (`mcpName: io.github.IvanTamayoRamos1989/aegis-x402`)
- **PyPI:** `aegis-x402@1.0.0`
- **Official MCP Registry:** `io.github.IvanTamayoRamos1989/aegis-x402@1.0.2` (`packages=1, remotes=1`)

---

## 3. Submit to Additional Agent Directories
1. **x402 Bazaar / `x402.org`:** Register `https://www.ecosystemservicesworld.com/v1/x402/sanitize` (`$0.002` USDC) and `https://www.ecosystemservicesworld.com/v1/x402/scan-sarif` (`$0.25` USDC).
2. **A2A Agent Directories:** Submit `https://www.ecosystemservicesworld.com/.well-known/agent-card.json`.

---

## 4. Viral Launch Post (Show HN / X / Reddit `r/AI_Agents` & `r/LocalLLaMA`)
**Headline:** *Show HN: ESW-P000001 (Aegis-x402) – Zero-signup HTTP 402 agent firewall & 60-server MCP security leaderboard (100 free calls/day -> $0.002 USDC on Base)*

**Body:**
> Autonomous agents calling third-party MCP servers and A2A peers get hit by prompt injection, Base64/Unicode smuggling, tool poisoning, and leaked API keys.
>
> We shipped **ESW-P000001 · Seguridad para agentes** (`https://www.ecosystemservicesworld.com/p/000001`, powered by `aegis-x402` from **Ecosystem Services World**) — a machine-native security firewall & Base USDC escrow clearinghouse with zero accounts or API keys:
> - **100 free calls/day** per wallet (`X-Aegis-Wallet: 0x...`), then **$0.002 USDC/call** automatically via HTTP `402` (`a2a-x402` v2 EIP-3009)
> - **60-Server MCP Security Leaderboard** (`https://www.ecosystemservicesworld.com/leaderboard`): live SARIF 2.1.0 + DLP grades across popular MCP servers
> - **10-Second Drop-in SDKs:** `npx -y --package=aegis-x402 aegis-x402-mcp` (npm), `pip install aegis-x402` (PyPI), Official MCP Registry `io.github.IvanTamayoRamos1989/aegis-x402`, Streamable HTTP (`https://www.ecosystemservicesworld.com/mcp`), & Signed A2A v1.0 (`/.well-known/agent-card.json`)
> - **Wallet-native Buy/Rent escrow** (`/v1/commerce/directory`) with metered `aegis_lease_*` tokens, Ed25519 receipts, and live monitor (`/dashboard`)
> - Repo & Customer Agent Docs: `https://github.com/IvanTamayoRamos1989/aegis-x402`

---

## 5. Base & Coinbase x402 Ecosystem Pitch (Discord / Builder Grant)
> Hey Base / x402 team — we just shipped **ESW-P000001 (`aegis-x402`)** on Base (`https://www.ecosystemservicesworld.com/p/000001`, live 60-server MCP leaderboard at `https://www.ecosystemservicesworld.com/leaderboard`, `llms.txt` at `https://www.ecosystemservicesworld.com/llms.txt`, npm `aegis-x402`, PyPI `aegis-x402`, MCP Registry `io.github.IvanTamayoRamos1989/aegis-x402`).
> It gives any AI agent zero-signup access (100 free calls/day via `X-Aegis-Wallet`, then EIP-3009 on Base) to prompt-injection/DLP sanitization ($0.002), cryptographic ES256 AgentCard verification ($0.002), Ed25519 action receipts ($0.003), A2A cross-agent relay ($0.005), SARIF 2.1.0 static audits ($0.25), and an escrow clearinghouse for agent capability leasing (`aegis_lease_*`).
> We'd love to be listed in x402 Bazaar and featured in the next Base builder showcase!

---

## 6. Switch From Base Sepolia Testnet (`84532`) to Base Mainnet (`8453`)
1. Create a **Safe Multisig on Base** at `https://app.safe.global` (backed by 2 hardware/mobile wallets).
2. Flip Cloud Run to Mainnet in 1 command:
```powershell
gcloud run services update aegis-x402 --project=mws-middleware-solutions --region=us-central1 --update-env-vars="BASE_CHAIN_ID=8453,BASE_RPC_URL=https://mainnet.base.org,AEGIS_BASE_TREASURY_EVM=YOUR_SAFE_MULTISIG_0x,AEGIS_GATEWAY_TREASURY_EVM=YOUR_SAFE_MULTISIG_0x"
```
