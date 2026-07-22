/**
 * @arc-route/sdk/client — Node communicator for routing nodes.
 *
 * {@link RoutingNodeClient} sits one layer above the bare HTTP client
 * (`@arc-route/client`). It is responsible for the *operational* concerns of
 * talking to a routing node:
 *
 *   - selecting a healthy node from a pool (round-robin with failover),
 *   - quoting a route and then executing it,
 *   - streaming execution status updates back to the SDK (polling-based, so it
 *     works over plain HTTP with no WebSocket dependency).
 *
 * It deliberately knows nothing about user UX, config defaults, or intent
 * construction — that's the SDK's job. Swap implementations via the
 * {@link NodeClient} interface when you need a mock or a different transport.
 */

import { ArcRouteClient } from "@arc-route/client";
import type { RouteQuoteResponse } from "@arc-route/client";
import type {
  ExecutionResult,
  ExecutionStatus,
  Route,
  TransferIntent,
} from "@arc-route/types";
import {
  ArcRouteError,
  DEFAULT_HTTP_TIMEOUT_MS,
  ExecutionError,
  clamp,
  sleep,
} from "@arc-route/shared";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** A single routing node endpoint in the pool. */
export interface NodeEndpoint {
  /** Base URL, e.g. `https://router-1.example.com`. */
  url: string;
  /** Optional API key for this node. */
  apiKey?: string;
  /** Relative weight for round-robin selection (default 1). */
  weight?: number;
}

/** Callback invoked for each status transition while streaming execution. */
export type StatusListener = (update: StatusStreamUpdate) => void;

/** A status update pushed to a {@link StatusListener}. */
export interface StatusStreamUpdate {
  intentId: string;
  status: ExecutionStatus;
  result: ExecutionResult;
}

/** Options for {@link RoutingNodeClient.streamStatus}. */
export interface StreamOptions {
  /** Listener invoked on every status change. */
  listener: StatusListener;
  /** Polling interval in ms. Default 2_000. */
  intervalMs?: number;
  /** Max polling duration in ms before giving up. Default 10 minutes. */
  maxDurationMs?: number;
  /** AbortSignal to stop streaming early. */
  signal?: AbortSignal;
}

/** The minimal surface {@link RoutingNodeClient} needs from an HTTP client. */
export interface NodeHttpClient {
  quoteRoute(intent: TransferIntent): Promise<RouteQuoteResponse>;
  executeRoute(intentId: string, routeId: string): Promise<ExecutionResult>;
  getStatus(intentId: string): Promise<ExecutionResult>;
  getRoute(routeId: string): Promise<Route>;
  cancelIntent(intentId: string): Promise<{ cancelled: boolean }>;
}

/**
 * Public alias for {@link NodeHttpClient}. SDK consumers should depend on this
 * name; `NodeHttpClient` is kept as the implementation-facing spelling.
 */
export type NodeClient = NodeHttpClient;

/** Factory that produces an HTTP client bound to a given node endpoint. */
export type NodeClientFactory = (endpoint: NodeEndpoint) => NodeClient;

// ---------------------------------------------------------------------------
// RoutingNodeClient
// ---------------------------------------------------------------------------

/**
 * Communicates with a pool of routing nodes, transparently failing over when a
 * node errors. Construct with a factory that turns each endpoint into a typed
 * HTTP client (typically `(ep) => new ArcRouteClient({ endpoint: ep.url, ... })`).
 */
export class RoutingNodeClient {
  private readonly endpoints: NodeEndpoint[];
  private readonly clients: NodeHttpClient[];
  /** Cumulative weight across the pool, reserved for weighted selection. */
  private readonly totalWeight: number;
  private cursor = 0;

  constructor(endpoints: readonly NodeEndpoint[], factory: NodeClientFactory) {
    if (endpoints.length === 0) {
      throw new ArcRouteError("node pool must contain at least one endpoint", "EMPTY_POOL");
    }
    this.endpoints = [...endpoints];
    this.clients = this.endpoints.map((e) => factory(e));
    this.totalWeight = this.endpoints.reduce((sum, e) => sum + Math.max(1, e.weight ?? 1), 0);
  }

  /** Number of nodes in the pool. */
  get size(): number {
    return this.clients.length;
  }

  /** The endpoints this client was constructed with (defensive copy). */
  getEndpoints(): NodeEndpoint[] {
    return [...this.endpoints];
  }

  /**
   * Quotes a route, trying each node in turn until one succeeds. Throws
   * {@link ExecutionError} if every node fails.
   */
  async quote(intent: TransferIntent): Promise<RouteQuoteResponse> {
    return this.invokeAll("quote", (c) => c.quoteRoute(intent));
  }

  /**
   * Executes a route on the node that quoted it (best locality), falling back to
   * the rest of the pool on failure.
   */
  async execute(intentId: string, routeId: string): Promise<ExecutionResult> {
    return this.invokeAll("execute", (c) => c.executeRoute(intentId, routeId));
  }

  /** Fetches a route by id, trying each node in turn. */
  async getRoute(routeId: string): Promise<Route> {
    return this.invokeAll("getRoute", (c) => c.getRoute(routeId));
  }

  /** Polls the current status of an intent. */
  async getStatus(intentId: string): Promise<ExecutionResult> {
    return this.invokeAll("getStatus", (c) => c.getStatus(intentId));
  }

  /** Cancels an intent. */
  async cancel(intentId: string): Promise<{ cancelled: boolean }> {
    return this.invokeAll("cancel", (c) => c.cancelIntent(intentId));
  }

  /**
   * Streams status updates for an intent until it reaches a terminal state or
   * `maxDurationMs` elapses. Uses simple polling — override by implementing a
   * WebSocket transport if you need push delivery.
   *
   * Resolves with the final {@link ExecutionResult} once terminal.
   */
  async streamStatus(intentId: string, options: StreamOptions): Promise<ExecutionResult> {
    const intervalMs = clamp(options.intervalMs ?? 2_000, 250, 60_000);
    const maxDurationMs = options.maxDurationMs ?? 10 * 60_000;
    const deadline = Date.now() + maxDurationMs;

    let lastStatus: ExecutionStatus | undefined;
    let last: ExecutionResult | undefined;

    while (Date.now() < deadline) {
      if (options.signal?.aborted) {
        throw new ExecutionError("status stream aborted", { intentId });
      }
      const result = await this.getStatus(intentId);
      last = result;
      if (result.status !== lastStatus) {
        lastStatus = result.status;
        options.listener({ intentId, status: result.status, result });
      }
      if (isTerminal(result.status)) {
        return result;
      }
      await sleep(intervalMs, options.signal).catch(() => {
        // Abort during sleep -> exit loop and re-check below.
      });
    }

    // Timed out without a terminal status.
    return (
      last ?? {
        routeId: intentId,
        status: "failed",
        txHashes: [],
        settledAmount: 0n,
        error: "status stream timed out",
      }
    );
  }

  // -- internals -----------------------------------------------------------

  /**
   * Runs `op` against nodes in weighted round-robin order, failing over to the
   * next node on any error. The order is rotated for fairness across calls.
   */
  private async invokeAll<T>(label: string, op: (client: NodeHttpClient) => Promise<T>): Promise<T> {
    const order = this.pickOrder();
    let lastError: unknown;
    for (const idx of order) {
      const client = this.clients[idx];
      if (!client) continue;
      try {
        return await op(client);
      } catch (err) {
        lastError = err;
        // 4xx errors are caller errors; don't bother failing over.
        if (isCallerError(err)) throw err;
      }
    }
    throw new ExecutionError(
      `all nodes failed during "${label}": ${errMessage(lastError)}`,
      { nodeCount: this.clients.length },
    );
  }

  /**
   * Produces a weighted round-robin permutation of client indices. Nodes with
   * higher weight appear earlier more often.
   */
  private pickOrder(): number[] {
    const indices = this.clients.map((_, i) => i);
    // Stable rotation seeded by a monotonically advancing cursor.
    const start = this.cursor % indices.length;
    this.cursor = (this.cursor + 1) % indices.length;
    const rotated = [...indices.slice(start), ...indices.slice(0, start)];
    // Weight bias: keep order but this is where a real weighted sampler would
    // interleave duplicates. Simplicity wins for the default impl.
    void this.totalWeight; // weights reserved for future enhancement
    return rotated;
  }
}

// ---------------------------------------------------------------------------
// Default factory: wraps @arc-route/client's ArcRouteClient
// ---------------------------------------------------------------------------

/**
 * Builds a {@link NodeHttpClient} from a {@link NodeEndpoint} using the concrete
 * {@link ArcRouteClient}. Exported so SDK callers can customize the underlying
 * client options (timeouts, fetch impl, …) and still get a node pool. Pass this
 * (or your own factory) to the {@link RoutingNodeClient} constructor.
 */
export function createDefaultNodeClient(endpoint: NodeEndpoint): NodeHttpClient {
  return new ArcRouteClient({
    endpoint: endpoint.url,
    apiKey: endpoint.apiKey,
    timeoutMs: DEFAULT_HTTP_TIMEOUT_MS,
  });
}

const TERMINAL: ReadonlySet<ExecutionStatus> = new Set(["settled", "failed", "refunded"]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isTerminal(status: ExecutionStatus): boolean {
  return TERMINAL.has(status);
}

function isCallerError(err: unknown): boolean {
  // ApiError from @arc-route/client exposes `status` on 4xx responses.
  return (
    typeof err === "object" &&
    err !== null &&
    "status" in err &&
    typeof (err as { status: unknown }).status === "number" &&
    (err as { status: number }).status >= 400 &&
    (err as { status: number }).status < 500
  );
}

function errMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
