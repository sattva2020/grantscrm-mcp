#!/usr/bin/env node
/**
 * @sattva/grantscrm-mcp — точка входу CLI.
 *
 * Локальний stdio MCP-сервер, що проксіює tools на remote GrantsCRM endpoint
 * (`/api/mcp`). Конфіг — через env (див. README): GRANTSCRM_MCP_BASE_URL,
 * GRANTSCRM_MCP_TOKEN.
 *
 * УВАГА: stdout зарезервований під JSON-RPC протокол stdio-транспорту. Усі
 * діагностичні повідомлення йдуть у stderr (console.error), щоб не псувати потік.
 */

import { argv } from "node:process";
import { pathToFileURL } from "node:url";

import { loadConfig } from "./config.js";
import { runStdioProxy } from "./server.js";

export { loadConfig, type McpProxyConfig } from "./config.js";
export { createProxyServer, runStdioProxy } from "./server.js";
export { RemoteMcpClient, RemoteTransportError } from "./remote-client.js";

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    console.error(`[grantscrm-mcp] Помилка конфігурації: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }

  const server = await runStdioProxy(config);
  console.error(`[grantscrm-mcp] stdio-проксі запущено → ${config.endpoint}`);

  const shutdown = async (signal: string): Promise<void> => {
    console.error(`[grantscrm-mcp] отримано ${signal}, завершення…`);
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

// Запускаємо лише якщо файл виконано напряму (а не імпортовано як модуль).
// pathToFileURL(argv[1]) дає валідний file:// URL на усіх ОС (incl. Windows).
const isDirectRun = (() => {
  const entry = argv[1];
  if (!entry) return false;
  try {
    return pathToFileURL(entry).href === import.meta.url;
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main().catch((error: unknown) => {
    console.error(`[grantscrm-mcp] Фатальна помилка: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
