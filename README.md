# @sattva/grantscrm-mcp

A local **stdio MCP server** for [GrantsCRM](https://github.com/sattva2020/grantscrm-mcp) — a
thin client proxy that connects any MCP client (Claude Code, Codex, Cursor, etc.) to your
GrantsCRM workspace.

The server computes nothing locally: it relays `tools/list` and `tools/call` to the `/api/mcp`
endpoint of your GrantsCRM instance. All validation, permission checks (scope/RBAC),
multi-tenancy, and audit happen on the server. As a result the tool set and their schemas are
**always in sync** with the server — you don't need to update this package when new tools are
added.

> **Why a separate package instead of a remote URL?** Many local agents (Claude Code, Codex)
> expect a stdio transport or can't perform the OAuth flow of a remote MCP server. This package
> is a simple local bridge: you keep the Bearer token on your machine, and the agent talks to it
> over stdio.

## Capabilities

All GrantsCRM tools are available through the proxy (the exact list and schemas are served
dynamically by the server via `tools/list`):

- **Read:** `search`, `get_grant`, `list_grants`, `get_task`, `list_tasks`, `get_document`,
  `list_documents`, `get_knowledge`, `list_knowledge`, `get_contact`, `list_contacts`.
- **Write:** `create_grant`, `transition_grant`, `create_task`, `update_task_status`,
  `add_knowledge`, `update_knowledge`, `create_contact`, `update_contact`, `upload_document`.
- **Delete (guarded, admin/owner only):** `delete_grant`, `delete_task`, `delete_knowledge`,
  `delete_contact`, `delete_document`.

The effective set depends on your token's **scopes** and your **role** in the workspace. If a
tool is not permitted, the server returns an authorization error that the agent will surface.

## Installation

Run directly via `npx` (recommended — no global install):

```bash
npx -y @sattva/grantscrm-mcp
```

Or install globally:

```bash
npm install -g @sattva/grantscrm-mcp
grantscrm-mcp
```

Requires **Node.js >= 18**.

## Configuration (env)

| Variable | Required | Description |
| --- | --- | --- |
| `GRANTSCRM_MCP_BASE_URL` | yes | Base URL of your GrantsCRM instance, e.g. `https://app.grantscrm.example`. The proxy calls `${BASE_URL}/api/mcp`. |
| `GRANTSCRM_MCP_TOKEN` | yes | Bearer token: an **OAuth access token** or an **API key**. Get one in `Settings → Agents` of your workspace (the raw key is shown only once). |
| `GRANTSCRM_MCP_TIMEOUT_MS` | no | Per-request HTTP timeout, ms. Default `30000`. |
| `GRANTSCRM_MCP_MAX_RETRIES` | no | Retries on network/5xx errors. Default `2`. |
| `GRANTSCRM_MCP_RETRY_DELAY_MS` | no | Base backoff delay between retries, ms (exponential). Default `500`. |

> **Token safety.** The token grants access to your workspace data within the granted scopes.
> Do not commit it to a repository or paste it into public configs. One OAuth token is bound to a
> single workspace and is revoked on membership loss / role change.

## Client setup

### Claude Code

Via the CLI (simplest):

```bash
claude mcp add grantscrm \
  --env GRANTSCRM_MCP_BASE_URL=https://app.grantscrm.example \
  --env GRANTSCRM_MCP_TOKEN=your-token-here \
  -- npx -y @sattva/grantscrm-mcp
```

Or manually in `.mcp.json` (project) / `~/.claude.json` (global):

```json
{
  "mcpServers": {
    "grantscrm": {
      "command": "npx",
      "args": ["-y", "@sattva/grantscrm-mcp"],
      "env": {
        "GRANTSCRM_MCP_BASE_URL": "https://app.grantscrm.example",
        "GRANTSCRM_MCP_TOKEN": "your-token-here"
      }
    }
  }
}
```

### Codex

In `~/.codex/config.toml`:

```toml
[mcp_servers.grantscrm]
command = "npx"
args = ["-y", "@sattva/grantscrm-mcp"]

[mcp_servers.grantscrm.env]
GRANTSCRM_MCP_BASE_URL = "https://app.grantscrm.example"
GRANTSCRM_MCP_TOKEN = "your-token-here"
```

### Any MCP client (stdio)

Run the binary with the env variables set — the client talks over stdin/stdout:

```bash
GRANTSCRM_MCP_BASE_URL=https://app.grantscrm.example \
GRANTSCRM_MCP_TOKEN=your-token-here \
npx -y @sattva/grantscrm-mcp
```

## How it works

```
MCP client ──stdio──▶ @sattva/grantscrm-mcp ──HTTPS JSON-RPC (Bearer)──▶ GrantsCRM /api/mcp
  (Claude Code)            (this package)                                 (tool-registry, RBAC, audit)
```

- Transport to the client is **stdio** (via the official `@modelcontextprotocol/sdk`).
- Transport to the server is **stateless JSON-RPC 2.0 over HTTPS POST** with
  `Authorization: Bearer <token>`.
- `tools/list` and `tools/call` are proxied 1:1. Authorization/validation errors from the server
  are returned to the client as MCP errors; network failures come back as an `isError` result so
  the agent can react.
- Retries with exponential backoff on transient failures (`408/429/502/503/504`, network,
  timeout). `401` is not retried — it's a signal to check the token.

## Development

```bash
pnpm install        # isolated from the root repo (own lockfile)
pnpm run build      # tsc → dist/
pnpm run typecheck  # tsc --noEmit
node dist/index.js  # local run (env variables required)
```

> This package is **self-contained** and **published independently to npm**. It is NOT part of the
> GrantsCRM application Docker image and does not participate in the root `pnpm install` (it has its
> own `package.json` and lockfile).

## License

MIT — see [LICENSE](./LICENSE).
