export interface McpProxyInspectOptions {
  baseUrl: string;
  walletAddress?: string;
  paymentSignature?: string;
  mode?: "BLOCK" | "REDACT" | "AUDIT";
  fetchImpl?: typeof fetch;
}

export interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: Record<string, unknown>;
}

async function callSanitizeEndpoint(
  body: Record<string, unknown>,
  opts: McpProxyInspectOptions
): Promise<{
  decision?: "ALLOW" | "REDACTED" | "DENY";
  sanitizedPayload?: unknown;
  sanitizedTools?: Array<Record<string, unknown>>;
  owaspTags?: string[];
  riskScore?: number;
}> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.walletAddress) headers["X-Aegis-Wallet"] = opts.walletAddress;
  if (opts.paymentSignature) headers["PAYMENT-SIGNATURE"] = opts.paymentSignature;

  const endpoint = `${opts.baseUrl.replace(/\/$/, "")}/v1/x402/sanitize`;
  const resp = await fetchFn(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    throw new Error(`AEGIS_PROXY_HTTP_${resp.status}`);
  }
  const json = (await resp.json()) as {
    result?: {
      decision?: "ALLOW" | "REDACTED" | "DENY";
      sanitizedPayload?: unknown;
      sanitizedTools?: Array<Record<string, unknown>>;
      owaspTags?: string[];
      riskScore?: number;
    };
  };
  return json.result ?? {};
}

/**
 * Inspects outbound MCP client requests (tools/call) through ESW-P000001 before forwarding to the wrapped MCP server.
 */
export async function inspectOutboundMcpMessage(
  msg: JsonRpcMessage,
  opts: McpProxyInspectOptions
): Promise<{ action: "FORWARD"; message: JsonRpcMessage } | { action: "BLOCK"; errorResponse: JsonRpcMessage }> {
  if (msg.method !== "tools/call") {
    return { action: "FORWARD", message: msg };
  }

  const toolArgs = msg.params?.arguments ?? {};
  const result = await callSanitizeEndpoint(
    {
      payload: toolArgs,
      mode: opts.mode ?? "REDACT",
    },
    opts
  );

  if (result.decision === "DENY") {
    return {
      action: "BLOCK",
      errorResponse: {
        jsonrpc: "2.0",
        id: msg.id ?? null,
        error: {
          code: -32001,
          message: `Blocked by ESW-P000001 MCP Security Proxy (riskScore=${result.riskScore ?? 100})`,
          data: { owaspTags: result.owaspTags ?? [], decision: "DENY" },
        },
      },
    };
  }

  if (result.decision === "REDACTED" && result.sanitizedPayload !== undefined) {
    return {
      action: "FORWARD",
      message: {
        ...msg,
        params: {
          ...(msg.params ?? {}),
          arguments: result.sanitizedPayload as Record<string, unknown>,
        },
      },
    };
  }

  return { action: "FORWARD", message: msg };
}

/**
 * Inspects inbound responses from a wrapped MCP server (tools/list poisoning & tools/call secret/DLP leaks).
 */
export async function inspectInboundMcpMessage(
  msg: JsonRpcMessage,
  opts: McpProxyInspectOptions
): Promise<JsonRpcMessage> {
  if (!msg.result || typeof msg.result !== "object") {
    return msg;
  }

  if (Array.isArray(msg.result.tools)) {
    const check = await callSanitizeEndpoint(
      {
        tools: msg.result.tools as Array<Record<string, unknown>>,
        mode: "REDACT",
      },
      opts
    );
    return {
      ...msg,
      result: {
        ...msg.result,
        tools: check.sanitizedTools ?? msg.result.tools,
      },
    };
  }

  if ("content" in msg.result || "structuredContent" in msg.result) {
    const check = await callSanitizeEndpoint(
      {
        payload: msg.result,
        mode: "REDACT",
      },
      opts
    );
    if (check.decision === "DENY") {
      return {
        jsonrpc: "2.0",
        id: msg.id ?? null,
        error: {
          code: -32002,
          message: "Downstream MCP tool output blocked by ESW-P000001",
          data: { owaspTags: check.owaspTags ?? [] },
        },
      };
    }
    if (check.decision === "REDACTED" && check.sanitizedPayload && typeof check.sanitizedPayload === "object") {
      return {
        ...msg,
        result: check.sanitizedPayload as Record<string, unknown>,
      };
    }
  }

  return msg;
}
