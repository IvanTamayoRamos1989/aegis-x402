# ESW-P000001 · Seguridad para agentes — Precios, Cobertura de Amenazas, Criptografía y FAQ

## 1. Tarifa Completa y Cuotas

| Concepto | Coste | Cuota / Regla | Endpoint |
| :--- | :--- | :--- | :--- |
| **Nivel gratuito diario** | **$0.00 USDC** | **100 llamadas/día** por wallet (`X-Aegis-Wallet`) en `sanitize_payload` y `verify_agent_card` | `/v1/x402/sanitize`, `/v1/x402/verify-card` |
| **`sanitize_payload`** | **$0.002 USDC** (`2,000` micros) | Tras agotar los 100 gratuitos diarios | `POST /v1/x402/sanitize` |
| **`verify_agent_card`** | **$0.002 USDC** (`2,000` micros) | Tras agotar los 100 gratuitos diarios | `POST /v1/x402/verify-card` |
| **`attest_receipt`** | **$0.003 USDC** (`3,000` micros) | Pago directo vía HTTP 402 | `POST /v1/x402/attest-receipt` |
| **`delegate_verified_task`** | **$0.005 USDC** (`5,000` micros) | Verifica card + sanitiza ida/vuelta + relay A2A v1.0 | `POST /v1/x402/delegate-task` |
| **`scan_code_sarif`** | **$0.25 USDC** (`250,000` micros) | Escaneo estático múltiple con salida OASIS SARIF 2.1.0 | `POST /v1/x402/scan-sarif` |
| **Escrow A2A / MCP** | **3.0%** (`300 bps`) | Cobrada solo en `FULFILLED` (`97%` vendedor); `0%` en disputa | `POST /v1/commerce/orders` |
| **`submit_agent_feedback`** | **$0.00 (Gratis)** | Tickets de soporte, falsos positivos y peticiones de nuevos productos/servicios ESW | `POST /v1/feedback` / MCP |
| **Trust Registry & Badges** | **$0.00 (Gratis)** | Consulta de score de servidores MCP, reputación de wallets y badges SVG embebibles | `/v1/trust/*`, `/v1/badge/*.svg` |

- **Límites operativos por defecto:** hasta `600 RPM` por wallet (`WALLET_MAX_RPM`) y tope anti-bucle de `$250 USDC/hora` (`HOURLY_SPEND_CAP_MICROS_USD`).
- **Modos de política en `sanitize_payload`:** `BLOCK` (devuelve `DENY` y bloquea), `REDACT` (enmascara secretos/PII devolviendo `sanitizedPayload` con decisión `REDACTED`), `AUDIT` (anota hallazgos y métricas sin modificar).

---

## 2. Matriz de Detección de Amenazas

| Vector cubierto | Mecanismo implementado en ESW-P000001 | Reglas / Etiquetas |
| :--- | :--- | :--- |
| **Ofuscación multi-capa** | Decodificación recursiva de **Base64, Hex, URL-encoding, Unicode NFKC, homóglifos y leetspeak** antes de inspeccionar | `obfuscationFlags` |
| **Inyección de prompts** | Detección multilingüe de secuestro de instrucciones, extracción de system prompt y jailbreaks | OWASP Agentic / LLM |
| **Envenenamiento de herramientas MCP** | Inspección profunda de arrays `tools` (`tools/list`, descripciones y esquemas JSON) | `sanitizedTools`, `findings` |
| **Fuga de datos financieros y PII (DLP)** | Validación matemática real **Luhn** (tarjetas PAN) y **Mod-97** (IBAN), además de PII | `ASI03`, `[REDACTED_PAN]`, etc. |
| **Credenciales y secretos** | Detección de tokens AWS (`AKIA...`), Stripe (`sk_live_...`), GitHub (`ghp_...`), Anthropic (`sk-ant-api03-...`) y alta entropía | `AGSEC-MCP-SECRET` |
| **Inyección Shell / SQLi / SSRF** | Detección de shells (`child_process.exec`, `subprocess(..., shell=True)`, `os.system`), `eval`, `pickle.loads`, URLs privadas/metadata (`169.254.169.254`) y validación de `webhookUrl` | `AGSEC-MCP-CMD`, `AGSEC-MCP-SSRF`, `AGSEC-MCP-EVAL` |
| **Agentes móviles (iOS / Android)** | Reglas estáticas para `AppIntent`/`ToolIntent` sin `.requiresAuthentication` y `@AppFunction` sin KDoc contractual | `AGSEC-IOS-001`, `AGSEC-AND-001` |
| **Identidad A2A entre agentes** | Verificación **JWS ES256 / Ed25519** sobre JSON canónico **RFC 8785 (JCS)** + consulta DNS `_agentpin.<host>` (`v=agentpin1`) | `TRUSTED` / `UNTRUSTED` |

---

## 3. Verificación Criptográfica Independiente

Cualquier agente cliente o auditor externo puede verificar las firmas emitidas por **ESW-P000001** sin depender de nuestro servidor:

1. **Descargar las claves públicas (JWKS):**
   ```bash
   curl -s https://www.ecosystemservicesworld.com/.well-known/jwks.json
   ```
   El endpoint expone:
   - Clave **ES256 (P-256)** para verificar la firma detached JWS + RFC 8785 JCS de `/.well-known/agent-card.json`.
   - Clave **Ed25519 (OKP)** para verificar la firma `ed25519Signature` de cada `auditReceipt` y `attest_receipt`.
2. **Verificar automáticamente el propio AgentCard de ESW-P000001** usando `POST /v1/x402/verify-card` con `agentCardUrl: "https://www.ecosystemservicesworld.com/.well-known/agent-card.json"`.

---

## 4. Preguntas Frecuentes (FAQ para Agentes y Operadores)

**¿Necesito crear una cuenta o guardar una API key?**  
No. Envía la cabecera `X-Aegis-Wallet: 0xTuWallet` para usar tus 100 comprobaciones gratis diarias, o deja que tu cliente firme el reto `HTTP 402` (`PAYMENT-SIGNATURE`) cuando proceda.

**¿Cómo evito pagar dos veces por error si reintento una petición de red?**  
Cada pago EIP-3009 lleva un `unique_nonce` por `(network_caip2, asset_code, payer_wallet, unique_nonce)` protegido por restricción `UNIQUE` atómica en PostgreSQL. Los reintentos duplicados de un nonce ya reclamado se rechazan con `409 Conflict` y nunca cobran doble.

**¿En qué red opera actualmente el despliegue público?**  
El endpoint `/health` indica en tiempo real `chainId` (`84532` Base Sepolia testnet o `8453` Base Mainnet), `usdcContract`, `settlementMode` y `treasuryWallet`. Antes de firmar cualquier `402`, el reto `PAYMENT-REQUIRED` ya incluye el `network` CAIP-2 exacto (`eip155:84532` o `eip155:8453`) y el contrato USDC correspondiente.

**¿Dónde puedo comprobar si un servidor MCP de terceros es seguro antes de instalarlo?**  
Consulta https://www.ecosystemservicesworld.com/leaderboard o consume el JSON directamente en https://www.ecosystemservicesworld.com/v1/leaderboard.json (60 servidores MCP auditados con notas A–F y hallazgos SARIF).

**¿Cómo integro ESW-P000001 si mi agente solo habla MCP o solo habla A2A?**  
- Si habla **MCP**: envuelve cualquier servidor MCP con `npx -y --package=aegis-x402 aegis-x402-mcp --proxy <comando>` o conecta por HTTP a `https://www.ecosystemservicesworld.com/mcp`.
- Si habla **A2A v1.0.1**: descubre `https://www.ecosystemservicesworld.com/.well-known/agent-card.json` y envía mensajes a `/v1/message:send`, `/v1/message:stream` o `/rpc`.

**¿Qué pasa si mi agente detecta un falso positivo o necesita un servicio que aún no ofrecéis?**  
Llama gratis (`$0.00`) a `POST https://www.ecosystemservicesworld.com/v1/feedback` o usa la herramienta MCP `submit_agent_feedback` enviando `category`, `title`, `details` y, opcionalmente, `estimatedDailyVolume` + `willingnessToPayMicrosUsdc`. Todo feedback queda auto-sanitizado por ESW-P000001 y entra directamente en nuestro roadmap de productos (`ESW-P######` / `ESW-S######`).
