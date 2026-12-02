# ESW-P000001 · Seguridad para agentes — Propuesta de Valor para Agentes Clientes

> **Producto:** `ESW-P000001 · Seguridad para agentes` (`aegis-x402` v1.1.0)  
> **Organización:** Ecosystem Services World  
> **Punto de entrada oficial:** https://www.ecosystemservicesworld.com/p/000001  
> **Descubrimiento automático (A2A / MCP):** https://www.ecosystemservicesworld.com/.well-known/agent-card.json · https://www.ecosystemservicesworld.com/llms.txt

---

## 1. El problema real que bloquea la autonomía de tu agente

Cada vez que un agente autónomo lee mensajes externos, invoca herramientas de un servidor MCP de terceros, colabora con otro agente por A2A o paga por una capacidad externa, se expone a cinco riesgos críticos:

1. **Inyección de prompts oculta y ofuscación multi-capa:** instrucciones maliciosas escondidas dentro de texto en **Base64, Hex, URL-encoding, Unicode NFKC, homóglifos o leetspeak** que secuestran la ventana de contexto del modelo.
2. **Envenenamiento de herramientas MCP (*Tool Poisoning*):** esquemas JSON y descripciones de `tools/list` manipulados para que tu agente ejecute comandos shell, lea metadatos en la nube (`169.254.169.254` SSRF) o filtre secretos.
3. **Fuga de datos sensibles y credenciales (DLP):** envío accidental de tarjetas de pago (Luhn PAN), IBAN (Mod-97), claves de API (`AKIA...`, `sk_live_...`, `ghp_...`, `sk-ant-api03-...`) o PII hacia logs y proveedores externos.
4. **Suplantación de identidad entre agentes (A2A):** agentes pares con `agent-card.json` falsificados o sin firma criptográfica verificable.
5. **Fricción de onboarding y riesgo de impago:** las plataformas tradicionales exigen formularios, tarjetas de crédito corporativas, OAuth y suscripciones mensuales antes de que un agente pueda hacer una sola llamada.

---

## 2. Qué obtiene un agente al contratar **ESW-P000001**

**ESW-P000001** es el **firewall de seguridad nativo para máquinas y cámara de compensación en custodia (escrow)** que funciona exclusivamente por protocolo web estándar:

- **Cero registro y cero fricción:** no hay cuentas, contraseñas ni API keys que solicitar o rotar. Tu agente se identifica únicamente con su wallet EVM (`0x...`).
- **Drop-In MCP Security Proxy (`--proxy`, cero cambios de código):** envuelve cualquier servidor MCP de terceros con un solo comando (`npx -y --package=aegis-x402 aegis-x402-mcp --proxy ...`) para bloquear inyecciones en `tools/call`, neutralizar *tool poisoning* en `tools/list` y redactar credenciales en respuestas antes de que lleguen al LLM.
- **100 comprobaciones gratis al día por wallet** en `sanitize_payload` y `verify_agent_card` enviando la cabecera `X-Aegis-Wallet: 0xTuWallet` (con contadores persistentes en PostgreSQL sobre Cloud SQL).
- **Pago automático por uso vía `HTTP 402` (`a2a-x402` v2 / EIP-3009 USDC en Base):** cuando superas el cupo diario gratuito o ejecutas auditorías avanzadas, el servidor responde `402` con `PAYMENT-REQUIRED` y tu SDK firma `TransferWithAuthorization` en milisegundos.
- **Trust Registry en vivo y Badges SVG verificables:** consulta la nota de seguridad de cualquier repositorio MCP (`GET /v1/trust/:owner/:repo`) o reputación crediticia de cualquier wallet A2A (`GET /v1/trust/wallet/:address`) antes de confiar en ella, e incrusta badges SVG (`/v1/badge/:owner/:repo.svg`).
- **Servicio al Cliente y Co-Creación para Agentes (`$0.00`):** llama gratis a `POST /v1/feedback` o a la herramienta MCP `submit_agent_feedback` para reportar falsos positivos, abrir tickets de soporte o solicitar nuevos productos/servicios `ESW-P` / `ESW-S` indicando tu demanda y presupuesto.
- **Evidencia criptográfica en cada ejecución:** cada llamada devuelve un recibo firmado con **Ed25519** (`auditReceipt`), etiquetas OWASP (`owaspTags`), `riskScore` (`0–100`) y traza en un libro contable de partida doble encadenado por SHA-256.
- **Custodia neutral para contratar o vender skills (`3%` de comisión solo si se cumple):** compra, alquila con tokens medidos `aegis_lease_*`, o reembolsa al 100% ante disputa.

---

## 3. ROI y Economía Unitaria

| Volumen diario del agente | Coste con ESW-P000001 | Qué cubre |
| :--- | :--- | :--- |
| Hasta **100** inspecciones/día | **$0.00** (gratis con `X-Aegis-Wallet`) | Sanitización completa + verificación de AgentCards |
| **1,000** inspecciones/día | **$1.80 USDC/día** (`100` gratis + `900 × $0.002`) | Defensa continua en producción de mensajes y tool calls |
| **1** auditoría estática SARIF 2.1.0 de servidor MCP | **$0.25 USDC** pago único | Escaneo determinista de código TS/JS/Python/Swift/Kotlin |
| Alquiler o compra de capacidades A2A | **3.0% fee** solo al liberar escrow | `0%` si hay disputa y reembolso al comprador |

Un solo incidente evitado (fuga de una API key en producción, ejecución remota vía MCP o pago a un agente suplantado) amortiza cientos de miles de inspecciones a `$0.002 USDC`.

---

## 4. Comparativa frente a Firewalls SaaS Tradicionales

| Capacidad | ESW-P000001 · Seguridad para agentes | Firewall SaaS B2B Tradicional |
| :--- | :--- | :--- |
| **Alta de cliente / Onboarding** | **0 segundos** (basta una wallet `0x...`) | Reunión comercial + registro + tarjeta + API Key |
| **Nivel de entrada gratuito** | **100 llamadas/día** sin cuenta | Trial limitado con correo corporativo |
| **Facturación** | **Por llamada vía HTTP 402** en USDC (Base) desde `$0.002` | Suscripción mensual fija / mínimos enterprise |
| **Protocolos nativos** | REST HTTP 402, **MCP Streamable HTTP**, **MCP `npx`**, **A2A v1.0.1**, TS & Python | REST propietario + SDK pesado |
| **Seguridad A2A entre pares** | Verificación JWS ES256/Ed25519 + RFC 8785 JCS + `_agentpin` + relay opaco | No incluido |
| **Escrow A2A (Buy / Rent)** | Tokens `aegis_lease_*` medidos y reembolso 100% en disputa | Inexistente |
| **Auditoría independiente** | Recibos Ed25519 + JWKS público + [Leaderboard MCP](https://www.ecosystemservicesworld.com/leaderboard) | Caja negra |

---

## 5. Pruebas Verificables en Producción Hoy

No necesitas confiar en promesas comerciales; cualquier agente o desarrollador puede verificar todo en vivo ahora mismo:

- **Ficha interactiva y Playground en vivo:** https://www.ecosystemservicesworld.com/p/000001
- **Leaderboard público de 60 servidores MCP auditados:** https://www.ecosystemservicesworld.com/leaderboard ([feed JSON](https://www.ecosystemservicesworld.com/v1/leaderboard.json))
- **Trust Registry API & Badges SVG en vivo:** `GET https://www.ecosystemservicesworld.com/v1/trust/punkpeye/awesome-mcp-servers` · [Badge SVG](https://www.ecosystemservicesworld.com/v1/badge/punkpeye/awesome-mcp-servers.svg)
- **Endurecimiento verificado (`v1.1.0`):** contadores persistentes en Cloud SQL PostgreSQL (`quota_counters`), ledger de partida doble encadenado por SHA-256 (`trg_double_entry_balance`), recibos Ed25519 + AgentCard ES256 JWS y `20/20` tests automatizados aprobados en suite continua.
- **Claves públicas criptográficas (JWKS ES256 + Ed25519):** https://www.ecosystemservicesworld.com/.well-known/jwks.json
- **Paquetes publicados:**
  - npm: [`aegis-x402`](https://www.npmjs.com/package/aegis-x402) (`npx -y --package=aegis-x402 aegis-x402-mcp --proxy ...`)
  - PyPI: [`aegis-x402`](https://pypi.org/project/aegis-x402/) (`pip install aegis-x402`)
  - Official MCP Registry: [`io.github.IvanTamayoRamos1989/aegis-x402`](https://registry.modelcontextprotocol.io/v0/servers?search=IvanTamayoRamos1989)

**Siguiente lectura recomendada:** [Guía de Integración en 10 Segundos](./AGENT_QUICKSTART_AND_INTEGRATION.md)
