/**
 * stdio MCP server — a thin proxy over the remote GrantsCRM endpoint.
 *
 * There is no business logic here: `tools/list` and `tools/call` are relayed
 * verbatim to the remote `/api/mcp` (where Zod validation, scope/RBAC, and audit
 * live). This guarantees the local package never drifts from the server when
 * tools are added/changed — the list and schemas always come from the remote.
 *
 * We use the low-level `Server` (not `McpServer`) because the tool set is
 * dynamic (it comes from the remote) and we only forward requests.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ErrorCode,
  McpError,
  type CallToolResult,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

import type { McpProxyConfig } from "./config.js";
import { RemoteMcpClient, RemoteTransportError, type JsonRpcResponse } from "./remote-client.js";

/** Local proxy server metadata (distinct from the remote serverInfo). */
const PROXY_SERVER_INFO = { name: "grantscrm-mcp-proxy", version: "0.1.0" } as const;

/** Shape of the remote `tools/list` result. */
interface RemoteToolsListResult {
  tools?: Tool[];
}

/**
 * Converts a JSON-RPC error from the remote into an McpError that the SDK
 * serializes correctly to the stdio client. No detail leakage beyond what the
 * remote returned.
 */
function rpcErrorToMcpError(res: JsonRpcResponse): McpError {
  const err = res.error!;
  // Remote codes: -32601 method/tool not found, -32602 invalid params,
  // -32001 forbidden (scope/RBAC), -32603 internal. Map to the closest MCP code.
  let code: ErrorCode;
  switch (err.code) {
    case -32700:
      code = ErrorCode.ParseError;
      break;
    case -32600:
      code = ErrorCode.InvalidRequest;
      break;
    case -32601:
      code = ErrorCode.MethodNotFound;
      break;
    case -32602:
      code = ErrorCode.InvalidParams;
      break;
    default:
      // -32001 forbidden and -32603 internal → InternalError (no dedicated MCP code).
      code = ErrorCode.InternalError;
      break;
  }
  return new McpError(code, err.message, err.data);
}

/**
 * Creates and configures the stdio MCP proxy server. The caller is responsible
 * for `connect(transport)`.
 */
export function createProxyServer(config: McpProxyConfig): Server {
  const client = new RemoteMcpClient(config);

  const server = new Server(
    PROXY_SERVER_INFO,
    {
      capabilities: {
        // Advertise tools only — the remote server returns empty resources/prompts.
        tools: {},
      },
    },
  );

  // ─── tools/list → proxy to remote ─────────────────────────────────────────
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const res = await client.call("tools/list");
    if (res.error) throw rpcErrorToMcpError(res);
    const result = (res.result ?? {}) as RemoteToolsListResult;
    return { tools: result.tools ?? [] };
  });

  // ─── tools/call → proxy to remote ─────────────────────────────────────────
  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    let res: JsonRpcResponse;
    try {
      res = await client.call("tools/call", {
        name: request.params.name,
        arguments: request.params.arguments ?? {},
      });
    } catch (e) {
      if (e instanceof RemoteTransportError) {
        // Transport error (network/401/5xx) → surfaced to the agent as an isError
        // result so the LLM can react instead of failing with a protocol error.
        return {
          content: [{ type: "text", text: `GrantsCRM MCP proxy: ${e.message}` }],
          isError: true,
        };
      }
      throw e;
    }

    // scope/RBAC/params errors are returned by the remote as a JSON-RPC error → McpError.
    if (res.error) throw rpcErrorToMcpError(res);

    // Success: the remote already returns an MCP-compatible CallToolResult
    // ({ content, structuredContent?, isError }). Forward it as-is.
    return (res.result ?? { content: [] }) as CallToolResult;
  });

  return server;
}

/** Starts the server on the stdio transport. Resolves once the transport is connected. */
export async function runStdioProxy(config: McpProxyConfig): Promise<Server> {
  const server = createProxyServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
