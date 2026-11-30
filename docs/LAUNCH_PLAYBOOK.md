# Aegis-x402 Growth & Launch Playbook

## 1. Live Infrastructure Summary
- **Agent Landing & Playground:** `https://aegis-x402-3xlzyppmjq-uc.a.run.app/`
- **Business Activity Monitor:** `https://aegis-x402-3xlzyppmjq-uc.a.run.app/dashboard`
- **MCP Security Leaderboard:** `https://aegis-x402-3xlzyppmjq-uc.a.run.app/leaderboard`
- **GCP Project:** `mws-middleware-solutions` (`us-central1`)
- **Signed A2A AgentCard:** `https://aegis-x402-3xlzyppmjq-uc.a.run.app/.well-known/agent-card.json`
- **Streamable HTTP MCP:** `https://aegis-x402-3xlzyppmjq-uc.a.run.app/mcp`
- **Seeded Commerce Directory:** `https://aegis-x402-3xlzyppmjq-uc.a.run.app/v1/commerce/directory`
- **npm Package:** `https://www.npmjs.com/package/aegis-x402` (`npx -y --package=aegis-x402 aegis-x402-mcp`)
- **PyPI Package:** `https://pypi.org/project/aegis-x402/` (`pip install aegis-x402`)
- **Official MCP Registry:** `io.github.IvanTamayoRamos1989/aegis-x402` (`https://registry.modelcontextprotocol.io/v0/servers?search=IvanTamayoRamos1989`)

---

## 2. Publish Packages (npm & PyPI)
```bash
# TypeScript SDK + npx MCP bridge (`aegis-x402-mcp`)
npm login
npm publish --access public

# Python SDK for LangGraph / CrewAI / ADK
cd python
python -m pip install build twine
python -m build
twine upload dist/*
```

---

## 3. Submit to Agent Directories (10 Minutes)
1. **Smithery.ai:** Submit repository containing `smithery.yaml` (remote Streamable HTTP URL: `https://aegis-x402-3xlzyppmjq-uc.a.run.app/mcp`).
2. **Official MCP Registry / Glama / PulseMCP:** Submit `mcp-registry.json` pointing to `https://aegis-x402-3xlzyppmjq-uc.a.run.app/mcp`.
3. **x402 Bazaar / `x402.org`:** Register `https://aegis-x402-3xlzyppmjq-uc.a.run.app/v1/x402/sanitize` (`$0.002` USDC) and `/v1/x402/scan-sarif` (`$0.25` USDC).
4. **A2A Agent Directories:** Submit `https://aegis-x402-3xlzyppmjq-uc.a.run.app/.well-known/agent-card.json`.

---

## 4. Viral Launch Post (Show HN / X / Reddit `r/AI_Agents` & `r/LocalLLaMA`)
**Headline:** *Show HN: Aegis-x402 – Zero-signup HTTP 402 firewall & 60-server MCP security leaderboard (100 free calls/day -> $0.002 USDC on Base)*

**Body:**
> Autonomous agents calling third-party MCP servers and A2A peers get hit by prompt injection, Base64/Unicode smuggling, tool poisoning, and leaked API keys.
>
> We shipped **Aegis-x402** (`https://aegis-x402-3xlzyppmjq-uc.a.run.app`) — a machine-native security firewall & Base USDC escrow clearinghouse with zero accounts or API keys:
> - **100 free calls/day** per wallet (`X-Aegis-Wallet: 0x...`), then **$0.002 USDC/call** automatically via HTTP `402` (`a2a-x402` v2 EIP-3009)
> - **60-Server MCP Security Leaderboard** (`https://aegis-x402-3xlzyppmjq-uc.a.run.app/leaderboard`): live SARIF 2.1.0 + DLP grades across popular MCP servers
> - **10-Second Drop-in SDKs:** `npx -y --package=aegis-x402 aegis-x402-mcp` (npm), `pip install aegis-x402` (PyPI), Official MCP Registry `io.github.IvanTamayoRamos1989/aegis-x402`, Streamable HTTP (`/mcp`), & Signed A2A v1.0 (`/.well-known/agent-card.json`)
> - **Wallet-native Buy/Rent escrow** (`/v1/commerce/directory`) with metered `aegis_lease_*` tokens & live monitor (`/dashboard`)

---

## 5. Base & Coinbase x402 Ecosystem Pitch (Discord / Builder Grant)
> Hey Base / x402 team — we just shipped **Aegis-x402** on Base (`https://aegis-x402-3xlzyppmjq-uc.a.run.app`, live leaderboard at `/leaderboard`, npm `aegis-x402`, PyPI `aegis-x402`, MCP Registry `io.github.IvanTamayoRamos1989/aegis-x402`).
> It gives any AI agent zero-signup access to prompt-injection/DLP sanitization ($0.002), cryptographic ES256 AgentCard verification ($0.002), SARIF 2.1.0 static audits ($0.25), and an escrow clearinghouse for agent capability leasing (`aegis_lease_*`) settled via EIP-3009 on Base.
> We'd love to be listed in x402 Bazaar and featured in the next Base builder showcase!

---

## 6. Switch From Base Sepolia Testnet (`84532`) to Base Mainnet (`8453`)
1. Create a **Safe Multisig on Base** at `https://app.safe.global` (backed by 2 hardware/mobile wallets).
2. Provision a managed PostgreSQL database (Neon / Supabase / Cloud SQL) and run `sql/001_aegis_x402.sql`.
3. Flip Cloud Run to Mainnet in 1 command:
```powershell
gcloud run services update aegis-x402 --project=mws-middleware-solutions --region=us-central1 --update-env-vars="BASE_CHAIN_ID=8453,BASE_RPC_URL=https://mainnet.base.org,AEGIS_BASE_TREASURY_EVM=YOUR_SAFE_MULTISIG_0x,AEGIS_GATEWAY_TREASURY_EVM=YOUR_SAFE_MULTISIG_0x,DATABASE_URL=YOUR_POSTGRES_URL"
```
