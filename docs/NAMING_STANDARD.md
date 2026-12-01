# Ecosystem Services World — Project & Catalog Naming Standard

**Organization:** `Ecosystem Services World`  
**Effective Date:** 2026-12-01

## Permanent Identifier Format
Every offering published by **Ecosystem Services World** receives a permanent, immutable catalog code whose **version is managed separately** (SemVer):

- **`ESW-P######`** — **Products** (6 zero-padded digits, e.g. `ESW-P000001`, `ESW-P000002`, ...)
- **`ESW-S######`** — **Services** (6 zero-padded digits, e.g. `ESW-S000001`, `ESW-S000002`, ...)

### Rules
1. Codes are **permanent** and never reused or renumbered across releases.
2. Package/runtime slugs (`aegis-x402`, npm/PyPI identifiers, Docker images, MCP namespaces) remain stable for compatibility while the **public catalog title** displays `<CODE> · <Public Name>`.
3. Release versions (`1.0.0`, `1.0.2`, `1.1.0`, ...) are tracked independently in `package.json`, `server.json`, `ESW_CATALOG_VERSION`, and release tags.

---

## Active Registry

| Permanent Code | Kind | Public Name | Current Version | Technical Slug / Package | Primary Domain |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`ESW-P000001`** | Product | **ESW-P000001 · Seguridad para agentes** | `1.0.2` | `aegis-x402` (`io.github.IvanTamayoRamos1989/aegis-x402`) | `https://www.ecosystemservicesworld.com` (`ecosystemservicesworld.com`) |
