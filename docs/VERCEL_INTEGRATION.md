# Integración en Vercel (`ecosystemservicesworld.com`) — Proxy Inverso hacia Cloud Run

Con esta configuración:
- **`ecosystemservicesworld.com` y `www.ecosystemservicesworld.com`** siguen apuntando a Vercel y sirviendo la portada corporativa (**ESW — Ecosystem Services World**) y su catálogo en `/`.
- **Todas las rutas de producto, monitor, MCP, x402 y A2A (`ESW-P000001 · Seguridad para agentes`)** se reenvían de forma transparente en Vercel hacia Cloud Run (`https://aegis-x402-3xlzyppmjq-uc.a.run.app`).
- Las DNS del dominio **no se modifican**.

---

## 1. Añadir en el `vercel.json` del repositorio corporativo (Vercel)

Si ya tienes un `vercel.json`, añade estas entradas dentro del array `"rewrites"`. Si no existe, crea `vercel.json` en la raíz del proyecto de Vercel con este contenido exacto:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "rewrites": [
    {
      "source": "/p/000001",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/p/000001"
    },
    {
      "source": "/dashboard",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/dashboard"
    },
    {
      "source": "/leaderboard",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/leaderboard"
    },
    {
      "source": "/mcp",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/mcp"
    },
    {
      "source": "/rpc",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/rpc"
    },
    {
      "source": "/v1/:path*",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/v1/:path*"
    },
    {
      "source": "/.well-known/agent-card.json",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/.well-known/agent-card.json"
    },
    {
      "source": "/.well-known/jwks.json",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/.well-known/jwks.json"
    },
    {
      "source": "/llms.txt",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/llms.txt"
    },
    {
      "source": "/llms-full.txt",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/llms-full.txt"
    },
    {
      "source": "/openapi.json",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/openapi.json"
    },
    {
      "source": "/health",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/health"
    },
    {
      "source": "/metrics",
      "destination": "https://aegis-x402-3xlzyppmjq-uc.a.run.app/metrics"
    }
  ]
}
```

> **Nota sobre la portada corporativa (`/`)**: desde la ficha o tarjeta del primer producto en tu web de ESW, enlaza a `/p/000001` (`ESW-P000001 · Seguridad para agentes`). Las llamadas relativas `/v1/x402/sanitize` del playground y `/v1/admin/overview` del panel `/dashboard` funcionarán directamente bajo `https://www.ecosystemservicesworld.com` gracias a las reglas de reescritura anteriores.

---

## 2. Verificación post-despliegue en Vercel

Tras desplegar ese `vercel.json` en Vercel, comprueba todas las rutas sobre `https://www.ecosystemservicesworld.com`:

- `GET https://www.ecosystemservicesworld.com/` -> Portada corporativa ESW (Vercel)
- `GET https://www.ecosystemservicesworld.com/p/000001` -> Ficha del producto `ESW-P000001 · Seguridad para agentes`
- `GET https://www.ecosystemservicesworld.com/dashboard` -> Business Activity Monitor
- `GET https://www.ecosystemservicesworld.com/leaderboard` -> Leaderboard MCP (60 servidores)
- `GET https://www.ecosystemservicesworld.com/.well-known/agent-card.json` -> AgentCard A2A firmado (con `url`, `documentationUrl`, `/v1`, `/rpc` y `/mcp` apuntando a `https://www.ecosystemservicesworld.com`)
- `GET https://www.ecosystemservicesworld.com/.well-known/jwks.json` -> Claves públicas ES256 + Ed25519
- `GET https://www.ecosystemservicesworld.com/llms.txt` y `/llms-full.txt`
- `GET https://www.ecosystemservicesworld.com/openapi.json`
- `GET https://www.ecosystemservicesworld.com/v1/commerce/directory` y `/v1/tasks`
- `POST https://www.ecosystemservicesworld.com/mcp` -> Streamable HTTP MCP JSON-RPC 2.0
- `POST https://www.ecosystemservicesworld.com/v1/x402/sanitize` -> HTTP 402 / Free-tier (`X-Aegis-Wallet`)
