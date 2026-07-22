/**
 * @arc-route/client — A lightweight fetch-based HTTP client for the Arc Route API.
 *
 * This client talks to a remote routing node over HTTP/JSON. It is intentionally
 * minimal: no SDK features beyond request/response, bigint-safe serialization,
 * timeouts, retries, and typed error mapping. The richer, opinionated UX lives
 * in `@arc-route/sdk`.
 *
 * ## BigInt handling
 * The protocol's types use `bigint` for amounts, which JSON cannot represent.
 * This client serializes bigint values to `{"__bigint__":"<n>"}` over the wire
 * and deserializes them back transparently, so callers pass and receive real
 * `bigint` values.
 */

import type {
  ExecutionResult,
  Route,
  RouterConfig,
  SimulationResult,
  TransferIntent,
} from "@arc-route/types";
import {
  ArcRouteError,
  DEFAULT_HTTP_TIMEOUT_MS,
  ExecutionError,
  RoutingError,
  SimulationError,
  USER_AGENT,
  withTimeout,
} from "@arc-route/shared";

// ---------------------------------------------------------------------------
// Wire types (after bigint (de)serialization)
// ---------------------------------------------------------------------------

/** A JSON-friendly envelope for list responses. */
export interface PageResponse<T> {
  items: T[];
  nextCursor?: string;
}

/** The response shape for `POST /v1/routes`. */
export interface RouteQuoteResponse {
  intentId: string;
  route: Route;
  simulation: SimulationResult;
}

/** The response shape for `GET /v1/config`. */
export interface ConfigResponse {
  config: RouterConfig;
}

// ---------------------------------------------------------------------------
// BigInt-safe JSON
// ---------------------------------------------------------------------------

const BIGINT_TAG = "__bigint__";

interface BigIntWire {
  readonly [BIGINT_TAG]: string;
}

/** Returns true when `value` looks like a serialized bigint marker. */
function isBigIntWire(value: unknown): value is BigIntWire {
  return (
    typeof value === "object" &&
    value !== null &&
    BIGINT_TAG in value &&
    typeof (value as Record<string, unknown>)[BIGINT_TAG] === "string"
  );
}

/**
 * Reviver for `JSON.parse`: turns `{"__bigint__":"123"}` back into `123n`.
 * Throws on malformed payloads (non-numeric bigint strings).
 */
export function bigintReviver(_key: string, value: unknown): unknown {
  if (isBigIntWire(value)) {
    const raw = value[BIGINT_TAG];
    if (!/^-?\d+$/.test(raw)) {
      throw new ArcRouteError(`invalid bigint over wire: ${raw}`, "BAD_BIGINT");
    }
    return BigInt(raw);
  }
  return value;
}

/**
 * Replacer for `JSON.stringify`: turns `bigint` into `{"__bigint__":"<n>"}`.
 * Throws synchronously if you somehow pass a bigint as a top-level value.
 */
export function bigintReplacer(_key: string, value: unknown): unknown {
  if (typeof value === "bigint") {
    return { [BIGINT_TAG]: value.toString() } as BigIntWire;
  }
  return value;
}

/** Stringify with bigint support. */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(value, bigintReplacer);
}

/** Parse with bigint support. */
export function parseJson<T>(text: string): T {
  return JSON.parse(text, bigintReviver) as T;
}

// ---------------------------------------------------------------------------
// HTTP client
// ---------------------------------------------------------------------------

/** Constructor options for {@link ArcRouteClient}. */
export interface ArcRouteClientOptions {
  /** Base URL of the routing node, e.g. `https://router.example.com`. */
  endpoint: string;
  /** Optional bearer / API key sent as `Authorization`. */
  apiKey?: string;
  /** Per-request timeout in ms. Defaults to {@link DEFAULT_HTTP_TIMEOUT_MS}. */
  timeoutMs?: number;
  /** Number of automatic retries on 5xx / network errors. Default 2. */
  maxRetries?: number;
  /** Custom fetch implementation (defaults to global fetch). */
  fetch?: typeof fetch;
  /** Extra headers merged into every request. */
  headers?: Record<string, string>;
  /** AbortSignal that, when aborted, cancels all in-flight requests. */
  signal?: AbortSignal;
}

/** The HTTP methods the client uses. */
type HttpMethod = "GET" | "POST" | "DELETE";

/** Standard error raised when the API returns a non-2xx response. */
export class ApiError extends ArcRouteError {
  readonly status: number;
  readonly body: unknown;

  constructor(message: string, status: number, body: unknown) {
    super(message, `API_ERROR_${status}`, { status });
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

/**
 * Low-level fetch client for the Arc Route HTTP API. All methods return typed,
 * bigint-restored payloads and throw {@link ApiError} on non-2xx responses.
 */
export class ArcRouteClient {
  private readonly endpoint: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly baseHeaders: Record<string, string>;
  private readonly externalSignal?: AbortSignal;

  constructor(options: ArcRouteClientOptions) {
    if (!options.endpoint || !/^https?:\/\//.test(options.endpoint)) {
      throw new ArcRouteError(
        `invalid endpoint: ${options.endpoint ?? "(missing)"}`,
        "BAD_ENDPOINT",
      );
    }
    this.endpoint = trimSlash(options.endpoint);
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
    this.maxRetries = options.maxRetries ?? 2;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.baseHeaders = {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": USER_AGENT,
      ...options.headers,
    };
    this.externalSignal = options.signal;
  }

  // -- high-level convenience methods --------------------------------------

  /**
   * `POST /v1/intents` — submit a transfer intent and receive candidate routes.
   * Returns the best quote (route + simulation) the node could produce.
   */
  async quoteRoute(intent: TransferIntent): Promise<RouteQuoteResponse> {
    return this.request<RouteQuoteResponse>("POST", "/v1/intents", intent);
  }

  /**
   * `POST /v1/intents/:id/execute` — execute a previously quoted route.
   * Returns the (eventually terminal) execution result.
   */
  async executeRoute(intentId: string, routeId: string): Promise<ExecutionResult> {
    return this.request<ExecutionResult>(
      "POST",
      `/v1/intents/${encodeURIComponent(intentId)}/execute`,
      { routeId },
    );
  }

  /** `GET /v1/intents/:id/result` — poll an intent's execution status. */
  async getStatus(intentId: string): Promise<ExecutionResult> {
    return this.request<ExecutionResult>(
      "GET",
      `/v1/intents/${encodeURIComponent(intentId)}/result`,
    );
  }

  /**
   * `GET /v1/routes/:id` — fetch a previously computed route by id. Useful for
   * re-display or audit.
   */
  async getRoute(routeId: string): Promise<Route> {
    return this.request<Route>("GET", `/v1/routes/${encodeURIComponent(routeId)}`);
  }

  /** `DELETE /v1/intents/:id` — cancel a not-yet-settled intent. */
  async cancelIntent(intentId: string): Promise<{ cancelled: boolean }> {
    return this.request<{ cancelled: boolean }>(
      "DELETE",
      `/v1/intents/${encodeURIComponent(intentId)}`,
    );
  }

  /** `GET /v1/config` — fetch the routing node's active configuration. */
  async getConfig(): Promise<RouterConfig> {
    const res = await this.request<ConfigResponse>("GET", "/v1/config");
    return res.config;
  }

  // -- request core --------------------------------------------------------

  /**
   * Performs an HTTP request with timeout + retry. BigInt-safe on both
   * directions. Non-2xx responses throw {@link ApiError}.
   */
  async request<T>(method: HttpMethod, path: string, body?: unknown): Promise<T> {
    const url = this.endpoint + path;
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      // Compose a per-attempt AbortController linked to the external signal.
      const controller = new AbortController();
      const onExternalAbort = () => controller.abort();
      this.externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

      try {
        const init: RequestInit = {
          method,
          headers: this.buildHeaders(),
          signal: controller.signal,
        };
        if (body !== undefined && method !== "GET") {
          init.body = stringifyJson(body);
        }

        const response = await withTimeout(
          this.fetchImpl(url, init),
          this.timeoutMs,
        );

        this.externalSignal?.removeEventListener("abort", onExternalAbort);
        return await this.parseResponse<T>(response);
      } catch (err) {
        this.externalSignal?.removeEventListener("abort", onExternalAbort);
        lastError = err;
        // Retry only on network errors / timeouts / 5xx. 4xx is a hard failure.
        if (err instanceof ApiError && err.status < 500) throw err;
        if (this.externalSignal?.aborted) throw toArcRouteError(err);
        // No more attempts left — fall through to final throw.
      }
    }

    throw toArcRouteError(lastError);
  }

  /** Builds the header bag, including auth when configured. */
  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = { ...this.baseHeaders };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return headers;
  }

  /** Parses the fetch Response, mapping non-2xx to {@link ApiError}. */
  private async parseResponse<T>(response: Response): Promise<T> {
    const text = await response.text();
    const parsed = text ? parseJson<unknown>(text) : undefined;

    if (!response.ok) {
      const message =
        (isApiErrorBody(parsed) && parsed.error) ||
        `request failed: ${response.status} ${response.statusText}`;
      throw new ApiError(message, response.status, parsed);
    }
    return parsed as T;
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function trimSlash(s: string): string {
  return s.endsWith("/") ? s.slice(0, -1) : s;
}

interface ApiErrorBody {
  error?: string;
  code?: string;
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return typeof value === "object" && value !== null && "error" in value;
}

/** Normalizes an arbitrary thrown value into an ArcRouteError subclass. */
function toArcRouteError(err: unknown): ArcRouteError {
  if (err instanceof ArcRouteError) return err;
  if (err instanceof Error) {
    if (err.name === "AbortError" || /aborted/i.test(err.message)) {
      return new ExecutionError("request aborted", {});
    }
    return new ArcRouteError(err.message, "NETWORK_ERROR");
  }
  return new ArcRouteError(String(err), "NETWORK_ERROR");
}

// Re-export the error types callers most commonly catch on.
export { ArcRouteError, ExecutionError, RoutingError, SimulationError };
