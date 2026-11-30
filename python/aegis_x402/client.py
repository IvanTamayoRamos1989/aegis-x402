import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional


class AegisX402PaymentRequired(Exception):
    def __init__(self, challenge: Dict[str, Any], header_value: Optional[str] = None):
        super().__init__(challenge.get("error", "HTTP 402 Payment Required"))
        self.challenge = challenge
        self.header_value = header_value


class AegisX402Client:
    """Zero-dependency Python client for LangGraph, CrewAI, Google ADK, and MCP agents."""

    def __init__(
        self,
        base_url: str = "https://aegis-x402-3xlzyppmjq-uc.a.run.app",
        wallet_address: Optional[str] = None,
        use_free_tier: bool = True,
        timeout: float = 15.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.wallet_address = wallet_address
        self.use_free_tier = use_free_tier
        self.timeout = timeout

    def _request(
        self,
        method: str,
        path: str,
        body: Optional[Dict[str, Any]] = None,
        payment_signature: Optional[str] = None,
    ) -> Dict[str, Any]:
        headers = {"Content-Type": "application/json"}
        if self.use_free_tier and self.wallet_address:
            headers["X-Aegis-Wallet"] = self.wallet_address
        if payment_signature:
            headers["PAYMENT-SIGNATURE"] = payment_signature

        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(f"{self.base_url}{path}", data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            raw = err.read().decode("utf-8", errors="replace")
            if err.code == 402:
                raise AegisX402PaymentRequired(json.loads(raw), err.headers.get("PAYMENT-REQUIRED"))
            raise RuntimeError(f"HTTP {err.code}: {raw}") from err

    def sanitize(
        self,
        payload: Any,
        mode: str = "REDACT",
        tools: Optional[List[Dict[str, Any]]] = None,
        payment_signature: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"payload": payload, "mode": mode}
        if tools is not None:
            body["tools"] = tools
        if self.use_free_tier and not self.wallet_address:
            body["freeTier"] = True
        return self._request("POST", "/v1/x402/sanitize", body, payment_signature=payment_signature)

    def verify_agent_card(
        self,
        agent_card: Optional[Dict[str, Any]] = None,
        agent_card_url: Optional[str] = None,
        jwks: Optional[Dict[str, Any]] = None,
        payment_signature: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {}
        if agent_card is not None:
            body["agentCard"] = agent_card
        if agent_card_url is not None:
            body["agentCardUrl"] = agent_card_url
        if jwks is not None:
            body["jwks"] = jwks
        if self.use_free_tier and not self.wallet_address:
            body["freeTier"] = True
        return self._request("POST", "/v1/x402/verify-card", body, payment_signature=payment_signature)

    def scan_code_sarif(
        self,
        files: List[Dict[str, str]],
        payment_signature: Optional[str] = None,
    ) -> Dict[str, Any]:
        return self._request("POST", "/v1/x402/scan-sarif", {"files": files}, payment_signature=payment_signature)

    def discover_offers(self, mode: Optional[str] = None, tag: Optional[str] = None) -> Dict[str, Any]:
        params = {}
        if mode:
            params["mode"] = mode
        if tag:
            params["tag"] = tag
        qs = f"?{urllib.parse.urlencode(params)}" if params else ""
        return self._request("GET", f"/v1/commerce/directory{qs}")
