/**
 * Config for the local stdio package via env (GRANTSCRM_MCP_BASE_URL,
 * GRANTSCRM_MCP_TOKEN). All network defaults are sensible proxy values.
 */

export interface McpProxyConfig {
  /** Base URL of the GrantsCRM instance, e.g. https://app.grantscrm.example. */
  readonly baseUrl: string;
  /** Bearer token (OAuth access token OR API key). */
  readonly token: string;
  /** Full URL of the remote MCP endpoint (baseUrl + /api/mcp). */
  readonly endpoint: string;
  /** Per-request HTTP timeout, ms. */
  readonly requestTimeoutMs: number;
  /** Number of retries on network/5xx errors. */
  readonly maxRetries: number;
  /** Initial backoff delay between retries, ms. */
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

/** Normalizes the base URL: strips trailing slashes. */
function normalizeBaseUrl(raw: string): string {
  return raw.replace(/\/+$/, "");
}

/**
 * Reads config from process.env and validates it. Throws an Error with a
 * human-readable message if required variables are missing/invalid.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): McpProxyConfig {
  const rawBaseUrl = env.GRANTSCRM_MCP_BASE_URL?.trim();
  const token = env.GRANTSCRM_MCP_TOKEN?.trim();

  if (!rawBaseUrl) {
    throw new Error(
      "GRANTSCRM_MCP_BASE_URL is not set. Provide the base URL of your GrantsCRM, " +
        "e.g. https://app.grantscrm.example",
    );
  }
  if (!token) {
    throw new Error(
      "GRANTSCRM_MCP_TOKEN is not set. Provide a Bearer token (OAuth access token or API key) " +
        "from the Settings → Agents page of your workspace.",
    );
  }

  let baseUrl: string;
  try {
    // Validate that this is a real URL.
    baseUrl = normalizeBaseUrl(new URL(rawBaseUrl).toString());
  } catch {
    throw new Error(`GRANTSCRM_MCP_BASE_URL is not a valid URL: ${rawBaseUrl}`);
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
