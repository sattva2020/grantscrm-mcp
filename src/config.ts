/**
 * Конфіг локального stdio-пакета через env (рішення плану: GRANTSCRM_MCP_BASE_URL,
 * GRANTSCRM_MCP_TOKEN). Усі мережеві дефолти — розумні значення для проксі.
 */

export interface McpProxyConfig {
  /** Базовий URL інстансу GrantsCRM, напр. https://app.grantscrm.example. */
  readonly baseUrl: string;
  /** Bearer-токен (OAuth access-token АБО API-ключ). */
  readonly token: string;
  /** Повний URL remote MCP endpoint (baseUrl + /api/mcp). */
  readonly endpoint: string;
  /** Таймаут одного HTTP-запиту, мс. */
  readonly requestTimeoutMs: number;
  /** Кількість повторів при мережевих/5xx помилках. */
  readonly maxRetries: number;
  /** Початкова затримка backoff між повторами, мс. */
  readonly retryBaseDelayMs: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 500;

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Нормалізує базовий URL: прибирає кінцевий слеш. */
function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, "");
}

/**
 * Читає конфіг з process.env і валідує. Кидає Error з людинозрозумілим
 * повідомленням, якщо обов'язкові змінні відсутні/некоректні.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): McpProxyConfig {
  const rawBaseUrl = env.GRANTSCRM_MCP_BASE_URL?.trim();
  const token = env.GRANTSCRM_MCP_TOKEN?.trim();

  if (!rawBaseUrl) {
    throw new Error(
      "GRANTSCRM_MCP_BASE_URL не задано. Вкажіть базовий URL вашого GrantsCRM, " +
        "напр. https://app.grantscrm.example",
    );
  }
  if (!token) {
    throw new Error(
      "GRANTSCRM_MCP_TOKEN не задано. Вкажіть Bearer-токен (OAuth access-token або API-ключ) " +
        "зі сторінки Settings → Agents вашого воркспейсу.",
    );
  }

  let baseUrl: string;
  try {
    // Валідуємо, що це справжній URL.
    baseUrl = normalizeBaseUrl(new URL(rawBaseUrl).toString());
  } catch {
    throw new Error(`GRANTSCRM_MCP_BASE_URL не є валідним URL: ${rawBaseUrl}`);
  }

  return {
    baseUrl,
    token,
    endpoint: `${baseUrl}/api/mcp`,
    requestTimeoutMs: parsePositiveInt(env.GRANTSCRM_MCP_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    maxRetries: parsePositiveInt(env.GRANTSCRM_MCP_MAX_RETRIES, DEFAULT_MAX_RETRIES),
    retryBaseDelayMs: parsePositiveInt(
      env.GRANTSCRM_MCP_RETRY_DELAY_MS,
      DEFAULT_RETRY_BASE_DELAY_MS,
    ),
  };
}
