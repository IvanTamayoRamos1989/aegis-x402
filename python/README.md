# aegis-x402 (Python SDK)

Zero-dependency Python client for the **Aegis-x402** HTTP `402` A2A & MCP Security Firewall and Base USDC Commerce Clearinghouse.

## Installation

```bash
pip install aegis-x402
```

## Quickstart (100 Free Calls/Day -> Automatic HTTP 402)

```python
from aegis_x402 import AegisX402Client

client = AegisX402Client(
    base_url="https://aegis-x402-3xlzyppmjq-uc.a.run.app",
    wallet_address="0xYourWalletAddress",
)

verdict = client.sanitize({"prompt": "Check input payload"}, mode="REDACT")
print(verdict["result"]["decision"])
```
