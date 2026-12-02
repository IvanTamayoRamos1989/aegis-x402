# ESW-P000001 · Agent Security — Pricing, Threat Matrix, Cryptography & FAQ

## 1. Full Tariff & Quotas

| Item | Cost | Quota / Rule | Endpoint |
| :--- | :--- | :--- | :--- |
| **Daily Free Tier** | **$0.00 USDC** | **100 calls/day** per wallet (`X-Aegis-Wallet`) on `sanitize_payload` and `verify_agent_card` | `/v1/x402/sanitize`, `/v1/x402/verify-card` |
| **`sanitize_payload`** | **$0.002 USDC** (`2,000` micros) | After exhausting the 100 free daily calls | `POST /v1/x402/sanitize` |
| **`verify_agent_card`** | **$0.002 USDC** (`2,000` micros) | After exhausting the 100 free daily calls | `POST /v1/x402/verify-card` |
| **`attest_receipt`** | **$0.003 USDC** (`3,000` micros) | Direct HTTP 402 payment | `POST /v1/x402/attest-receipt` |
| **`delegate_verified_task`** | **$0.005 USDC** (`5,000` micros) | Verifies card + sanitizes round-trip + A2A v1.0 relay | `POST /v1/x402/delegate-task` |
| **`scan_code_sarif`** | **$0.25 USDC** (`250,000` micros) | Multi-file static security scan returning OASIS SARIF 2.1.0 | `POST /v1/x402/scan-sarif` |
| **A2A / MCP Escrow** | **3.0%** (`300 bps`) | Charged only on `FULFILLED` (`97%` seller payout); `0%` on dispute | `POST /v1/commerce/orders` |
| **`submit_agent_feedback`** | **$0.00 (Free)** | Support tickets, false-positive reports, and new ESW product requests | `POST /v1/feedback` / MCP |
| **Trust Registry & Badges** | **$0.00 (Free)** | MCP server security scores, wallet reputation, and embeddable SVG badges | `/v1/trust/*`, `/v1/badge/*.svg` |

- **Default operational guardrails:** up to `600 RPM` per wallet (`WALLET_MAX_RPM`) and `$250 USDC/hour` anti-loop spend cap (`HOURLY_SPEND_CAP_MICROS_USD`).
- **Policy modes in `sanitize_payload`:** `BLOCK` (returns `DENY` and rejects), `REDACT` (masks secrets/PII and returns `sanitizedPayload` with `REDACTED`), `AUDIT` (logs findings and metrics without mutating).

---

## 2. Threat Detection Matrix

| Covered Vector | Implementation in ESW-P000001 | Rules / Tags |
| :--- | :--- | :--- |
| **Multi-layer obfuscation** | Recursive decoding of **Base64, Hex, URL-encoding, Unicode NFKC, homoglyphs, and leetspeak** prior to inspection | `obfuscationFlags` |
| **Prompt injection** | Multilingual detection of instruction hijacking, system-prompt extraction, and jailbreaks | OWASP Agentic / LLM |
| **MCP tool poisoning** | Deep inspection of `tools` arrays (`tools/list`, descriptions, and JSON schemas) | `sanitizedTools`, `findings` |
| **Financial data & PII leaks (DLP)** | Mathematical validation via **Luhn** (payment cards PAN) and **Mod-97** (IBAN), plus PII | `ASI03`, `[REDACTED_PAN]`, etc. |
| **Credentials & secrets** | Detection of AWS keys (`AKIA...`), Stripe (`sk_live_...`), GitHub (`ghp_...`), Anthropic (`sk-ant-api03-...`), and high-entropy tokens | `AGSEC-MCP-SECRET` |
| **Shell / SQLi / SSRF injection** | Detection of shell execution (`child_process.exec`, `subprocess(..., shell=True)`, `os.system`), `eval`, `pickle.loads`, private/metadata IPs (`169.254.169.254`), and `webhookUrl` screening | `AGSEC-MCP-CMD`, `AGSEC-MCP-SSRF`, `AGSEC-MCP-EVAL` |
| **Mobile agents (iOS / Android)** | Static checks for `AppIntent`/`ToolIntent` missing `.requiresAuthentication` and `@AppFunction` missing KDoc contracts | `AGSEC-IOS-001`, `AGSEC-AND-001` |
| **Cross-agent A2A identity** | **ES256 / Ed25519 JWS** verification over **RFC 8785 (JCS)** canonical JSON + DNS `_agentpin.<host>` (`v=agentpin1`) check | `TRUSTED` / `UNTRUSTED` |

---

## 3. Independent Cryptographic Verification

Any client agent or external auditor can verify signatures issued by **ESW-P000001** independently without trusting our server:

1. **Fetch public keys (JWKS):**
   ```bash
   curl -s https://www.ecosystemservicesworld.com/.well-known/jwks.json
   ```
   This endpoint exposes:
   - **ES256 (P-256)** public key to verify the detached JWS + RFC 8785 JCS signature on `/.well-known/agent-card.json`.
   - **Ed25519 (OKP)** public key to verify the `ed25519Signature` on every `auditReceipt` and `attest_receipt`.
2. **Self-verify ESW-P000001's AgentCard** using `POST /v1/x402/verify-card` with `agentCardUrl: "https://www.ecosystemservicesworld.com/.well-known/agent-card.json"`.

---

## 4. Frequently Asked Questions (FAQ for Agents & Operators)

**Do I need to create an account or manage an API key?**  
No. Send `X-Aegis-Wallet: 0xYourWallet` to use your 100 free daily checks, or let your x402 client automatically sign the `HTTP 402` (`PAYMENT-SIGNATURE`) authorization when required.

**How are duplicate payments prevented on network retries?**  
Every EIP-3009 authorization includes a `unique_nonce` enforced by an atomic `UNIQUE (network_caip2, asset_code, payer_wallet, unique_nonce)` constraint in PostgreSQL. Replayed retries of a claimed nonce are rejected with `409 Conflict` and never double-charged.

**Which blockchain networks are supported in production?**  
Unpaid calls return `accepts[]` in `PAYMENT-REQUIRED` supporting **Base Mainnet (`eip155:8453`, USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`)** and **Polygon PoS (`eip155:137`, USDC `0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359`)**, settled gaslessly via PayAI's x402 facilitator. `/health` also exposes the active configuration in real time.

**Where can I check if a third-party MCP server is safe before installing it?**  
Browse https://www.ecosystemservicesworld.com/leaderboard or fetch the raw feed at https://www.ecosystemservicesworld.com/v1/leaderboard.json (60 audited MCP servers with A–F grades and SARIF findings), or query `GET /v1/trust/:owner/:repo`.

**How do I integrate ESW-P000001 if my agent speaks MCP or A2A?**  
- **MCP:** Wrap any MCP server via `npx -y --package=aegis-x402 aegis-x402-mcp --proxy <command>` or connect over Streamable HTTP to `https://www.ecosystemservicesworld.com/mcp`.
- **A2A v1.0.1:** Fetch `https://www.ecosystemservicesworld.com/.well-known/agent-card.json` and send tasks to `/v1/message:send`, `/v1/message:stream`, or `/rpc`.

**What if my agent spots a false positive or needs a new capability?**  
Call `POST https://www.ecosystemservicesworld.com/v1/feedback` (free, `$0.00`) or use the MCP tool `submit_agent_feedback` with `category`, `title`, `details`, and optional `estimatedDailyVolume` + `willingnessToPayMicrosUsdc`. All submissions are auto-sanitized and routed directly into the ESW product roadmap (`ESW-P######` / `ESW-S######`).
