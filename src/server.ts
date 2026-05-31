/**
 * stdio MCP-сервер — тонкий проксі над remote GrantsCRM endpoint.
 *
 * Жодної бізнес-логіки тут немає: `tools/list` і `tools/call` повністю
 * ретранслюються на remote `/api/mcp` (де живуть Zod-валідація, scope/RBAC,
 * аудит). Це гарантує, що локальний пакет НЕ розходиться з сервером при
 * додаванні/зміні tools — список і схеми завжди беруться з remote.
 *
 * Використовуємо low-level `Server` (а не `McpServer`), бо набір tools
 * динамічний (приходить з remote), і ми лише пробрасуємо запити.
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

/** Метадані локального проксі-сервера (відрізняється від remote serverInfo). */
const PROXY_SERVER_INFO = { name: "grantscrm-mcp-proxy", version: "0.1.0" } as const;

/** Форма result для remote `tools/list`. */
interface RemoteToolsListResult {
  tools?: Tool[];
}

/**
 * Перетворює JSON-RPC error від remote на McpError, який SDK коректно
 * серіалізує клієнту stdio. Без витоку деталей понад те, що дав remote.
 */
function rpcErrorToMcpError(res: JsonRpcResponse): McpError {
  const err = res.error!;
  // Remote коди: -32601 method/tool not found, -32602 invalid params,
  // -32001 forbidden (scope/RBAC), -32603 internal. Мапимо на найближчі MCP.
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
      // -32001 forbidden та -32603 internal → InternalError (немає окремого MCP-коду).
      code = ErrorCode.InternalError;
      break;
  }
  return new McpError(code, err.message, err.data);
}

/**
 * Створює і конфігурує stdio MCP-сервер-проксі. Викликач відповідає за
 * `connect(transport)`.
 */
export function createProxyServer(config: McpProxyConfig): Server {
  const client = new RemoteMcpClient(config);

  const server = new Server(
    PROXY_SERVER_INFO,
    {
      capabilities: {
        // Оголошуємо лише tools — remote-сервер resources/prompts повертає порожні.
        tools: {},
      },
    },
  );

  // ─── tools/list → проксі на remote ────────────────────────────────────────
  server.setRequestHandler(ListToolsRequestSchema, async () => {
    const res = await client.call("tools/list");
    if (res.error) throw rpcErrorToMcpError(res);
    const result = (res.result ?? {}) as RemoteToolsListResult;
    return { tools: result.tools ?? [] };
  });

  // ─── tools/call → проксі на remote ────────────────────────────────────────
  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    let res: JsonRpcResponse;
    try {
      res = await client.call("tools/call", {
        name: request.params.name,
        arguments: request.params.arguments ?? {},
      });
    } catch (e) {
      if (e instanceof RemoteTransportError) {
        // Транспортна помилка (мережа/401/5xx) → видима агенту як isError-результат,
        // щоб LLM міг відреагувати, а не падав протокольною помилкою.
        return {
          content: [{ type: "text", text: `GrantsCRM MCP proxy: ${e.message}` }],
          isError: true,
        };
      }
      throw e;
    }

    // scope/RBAC/params помилки remote повертає як JSON-RPC error → McpError.
    if (res.error) throw rpcErrorToMcpError(res);

    // Успіх: remote вже повертає MCP-сумісний CallToolResult
    // ({ content, structuredContent?, isError }). Пробрасуємо як є.
    return (res.result ?? { content: [] }) as CallToolResult;
  });

  return server;
}

/** Запускає сервер на stdio-транспорті. Резолвиться, коли transport приєднано. */
export async function runStdioProxy(config: McpProxyConfig): Promise<Server> {
  const server = createProxyServer(config);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  return server;
}
