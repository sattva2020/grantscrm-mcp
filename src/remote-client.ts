/**
 * Тонкий HTTP-клієнт над remote MCP endpoint GrantsCRM (`/api/mcp`).
 *
 * Remote-сервер — stateless JSON-RPC 2.0 over POST (рішення спайку #15): кожен
 * запит самодостатній, Bearer у заголовку. Цей клієнт лише серіалізує JSON-RPC,
 * додає Authorization, і ретраїть мережеві/5xx помилки з backoff.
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

/** Помилка транспорту (мережа/HTTP), окремо від JSON-RPC error. */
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

/** HTTP-статуси, які має сенс повторювати (тимчасові). */
function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504;
}

export class RemoteMcpClient {
  #idCounter = 0;

  constructor(private readonly config: McpProxyConfig) {}

  /** Наступний унікальний JSON-RPC id для цього процесу. */
  #nextId(): number {
    this.#idCounter += 1;
    return this.#idCounter;
  }

  /**
   * Виконує один JSON-RPC виклик до remote endpoint з ретраями/таймаутом.
   * Повертає сирий JsonRpcResponse (включно з error-полем — рішення про
   * перетворення на MCP-помилку приймає викликач).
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
        // Експоненційний backoff: base * 2^(attempt-1).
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
          // Auth не виправиться ретраєм — кидаємо одразу.
          throw new RemoteTransportError(
            "Remote повернув 401 Unauthorized — перевірте GRANTSCRM_MCP_TOKEN " +
              "(можливо, токен прострочений/відкликаний).",
            401,
          );
        }

        if (!res.ok) {
          if (isRetryableStatus(res.status) && attempt < attempts - 1) {
            lastError = new RemoteTransportError(`HTTP ${res.status}`, res.status);
            continue;
          }
          throw new RemoteTransportError(
            `Remote повернув HTTP ${res.status}: ${res.statusText}`,
            res.status,
          );
        }

        const json = (await res.json()) as JsonRpcResponse;
        return json;
      } catch (err) {
        // 401 та фінальні HTTP-помилки — не ретраїмо.
        if (err instanceof RemoteTransportError && err.status === 401) throw err;
        lastError = err;
        // На останній спробі — кидаємо.
        if (attempt >= attempts - 1) break;
      } finally {
        clearTimeout(timer);
      }
    }

    const reason =
      lastError instanceof Error ? lastError.message : String(lastError ?? "unknown error");
    throw new RemoteTransportError(
      `Не вдалося звернутися до remote MCP (${this.config.endpoint}) після ` +
        `${attempts} спроб(и): ${reason}`,
    );
  }
}
