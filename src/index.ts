#!/usr/bin/env node
/**
 * @sattva/grantscrm-mcp — CLI entry point.
 *
 * A local stdio MCP server that proxies tools to the remote GrantsCRM endpoint
 * (`/api/mcp`). Configuration is via env (see README): GRANTSCRM_MCP_BASE_URL,
 * GRANTSCRM_MCP_TOKEN.
 *
 * NOTE: stdout is reserved for the JSON-RPC stdio transport. All diagnostic
 * messages go to stderr (console.error) so they don't corrupt the stream.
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
    console.error(`[grantscrm-mcp] Configuration error: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }

  const server = await runStdioProxy(config);
  console.error(`[grantscrm-mcp] stdio proxy started → ${config.endpoint}`);

  const shutdown = async (signal: string): Promise<void> => {
    console.error(`[grantscrm-mcp] received ${signal}, shutting down…`);
    try {
      await server.close();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

// Run only if the file is executed directly (not imported as a module).
// pathToFileURL(argv[1]) yields a valid file:// URL on all OSes (incl. Windows).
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
    console.error(`[grantscrm-mcp] Fatal error: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  });
}
