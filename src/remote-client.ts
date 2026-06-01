/**
 * A thin HTTP client over the remote GrantsCRM MCP endpoint (`/api/mcp`).
 *
 * The remote server is stateless JSON-RPC 2.0 over POST: every request is
 * self-contained, with the Bearer token in the header. This client only
 * serializes JSON-RPC, adds Authorization, and retries network/5xx errors with
 * backoff.
 */

import type { McpProxyConfig } from "./config.js";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: unknown;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: JsonRpcError;
}

/** Transport error (network/HTTP), separate from a JSON-RPC error. */
export class RemoteTransportError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "RemoteTransportError";
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** HTTP statuses worth retrying (transient). */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
}

export class RemoteMcpClient {
  #idCounter = 0;

  constructor(private readonly config: McpProxyConfig) {}

  /** Next unique JSON-RPC id for this process. */
  #nextId(): number {
    this.#idCounter += 1;
    return this.#idCounter;
  }

  /**
   * Performs one JSON-RPC call to the remote endpoint with retries/timeout.
   * Returns the raw JsonRpcResponse (including the error field — the decision to
   * convert it into an MCP error is made by the caller).
   */
  async call(method: string, params?: unknown): Promise<JsonRpcResponse> {
    const payload: JsonRpcRequest = {
      jsonrpc: "2.0",
      id: this.#nextId(),
      method,
      ...(params !== undefined ? { params } : {}),
    };

    let lastError: unknown;
    const attempts = this.config.maxRetries + 1;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0) {
        // Exponential backoff: base * 2^(attempt-1).
        await sleep(this.config.retryBaseDelayMs * 2 ** (attempt - 1));
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.requestTimeoutMs);
      try {
        const res = await fetch(this.config.endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            Authorization: `Bearer ${this.config.token}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        if (res.status === 401) {
          // Auth won't be fixed by a retry — throw immediately.
          throw new RemoteTransportError(
            "Remote returned 401 Unauthorized — check GRANTSCRM_MCP_TOKEN " +
              "(the token may be expired/revoked).",
            401,
          );
        }

        if (!res.ok) {
          if (isRetryableStatus(res.status) && attempt < attempts - 1) {
            lastError = new RemoteTransportError(`HTTP ${res.status}`, res.status);
            continue;
          }
          throw new RemoteTransportError(
            `Remote returned HTTP ${res.status}: ${res.statusText}`,
            res.status,
          );
        }

        const json = (await res.json()) as JsonRpcResponse;
        return json;
      } catch (err) {
        // 401 and final HTTP errors — do not retry.
        if (err instanceof RemoteTransportError && err.status === 401) throw err;
        lastError = err;
        // On the last attempt — throw.
        if (attempt >= attempts - 1) break;
      } finally {
        clearTimeout(timer);
      }
    }

    const reason =
      lastError instanceof Error ? lastError.message : String(lastError ?? "unknown error");
    throw new RemoteTransportError(
      `Failed to reach the remote MCP (${this.config.endpoint}) after ` +
        `${attempts} attempt(s): ${reason}`,
    );
  }
}
