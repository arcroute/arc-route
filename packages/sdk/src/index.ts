/**
 * @arc-route/sdk — The public client-facing SDK for the Arc Route protocol.
 *
 * {@link ArcRouteSDK} is the one class integrators reach for. It hides the
 * routing node pool, intent id generation, quoting, execution, and status
 * streaming behind a small, documented surface. For lower-level control
 * (custom transports, in-process execution), use the `@arc-route/routing-engine`
 * and `@arc-route/client` packages directly.
 *
 * ## Example
 * ```ts
 * const sdk = new ArcRouteSDK({ nodes: [{ url: "https://router.example.com" }] });
 * const intent = sdk.createIntent({
 *   sourceChain: "ethereum",
 *   sourceToken: "0xa0b8…eb48", // USDC
 *   destinationToken: "USDC",
 *   amount: 1_000_000_000n,      // 1000 USDC (6 decimals)
 *   sender: "0x…",
 *   recipient: "0x…",
 * });
 * const { route, result } = await sdk.route(intent, {
 *   onStatus: (u) => console.log(u.status),
 * });
 * ```
 */

import {
  RoutingNodeClient,
  createDefaultNodeClient,
} from "./client.js";
import type {
  NodeClient,
  NodeEndpoint,
  StatusStreamUpdate,
} from "./client.js";
import type {
  ChainId,
  ExecutionResult,
  ExecutionStatus,
  Route,
  RouterConfig,
  SimulationResult,
  TransferIntent,
} from "@arc-route/types";
import { DEFAULT_CONFIG } from "@arc-route/types";
import {
  ArcRouteError,
  ExecutionError,
  RoutingError,
  createId,
  noopLogger,
} from "@arc-route/shared";
import type { Logger } from "@arc-route/shared";

// ---------------------------------------------------------------------------
// Public input types
// ---------------------------------------------------------------------------

/** The caller-supplied fields of a transfer intent. The SDK fills in the rest. */
export interface CreateIntentInput {
  sourceChain: ChainId;
  /** Token address/mint or canonical symbol on the source chain. */
  sourceToken: string;
  /**
   * Destination token on Arc. Defaults to matching `sourceToken` when omitted.
   */
  destinationToken?: string;
  /** Amount in the token's smallest unit (wei / lamports / micro-USDC). */
  amount: bigint;
  sender: string;
  recipient: string;
  /** Optional unix-second deadline after which the intent is invalid. */
  deadline?: number;
}

/** Constructor options for {@link ArcRouteSDK}. */
export interface ArcRouteSDKOptions {
  /**
   * One or more routing node endpoints. Providing several enables automatic
   * failover. At least one is required.
   */
  nodes: NodeEndpoint[];
  /**
   * Factory that builds a node HTTP client from an endpoint. Defaults to
   * {@link createDefaultNodeClient} (the fetch-based {@link ArcRouteClient}).
   * Override for tests or alternate transports.
   */
  nodeClientFactory?: (endpoint: NodeEndpoint) => NodeClient;
  /** Override protocol defaults (max hops, slippage, weights, …). */
  config?: Partial<RouterConfig>;
  /** Optional API key applied to every node that doesn't set its own. */
  apiKey?: string;
  /** Inject a logger for diagnostics. */
  logger?: Logger;
  /** AbortSignal tied to the SDK's lifetime (cancels in-flight requests). */
  signal?: AbortSignal;
}

/** Options for {@link ArcRouteSDK.route}. */
export interface RouteOptions {
  /** Stream status updates as the route executes. */
  onStatus?: (update: StatusStreamUpdate) => void;
  /** Polling interval for status streaming, in ms. Default 2_000. */
  pollIntervalMs?: number;
  /** Max time to wait for a terminal status, in ms. Default 10 minutes. */
  timeoutMs?: number;
  /** When true, only quote — do not execute. */
  dryRun?: boolean;
  /** AbortSignal to cancel the in-flight route. */
  signal?: AbortSignal;
}

/** The result of {@link ArcRouteSDK.route}. */
export interface RouteResult {
  intent: TransferIntent;
  route: Route;
  simulation: SimulationResult;
  /** Present only when `dryRun` is false (or default). */
  result?: ExecutionResult;
}

// ---------------------------------------------------------------------------
// ArcRouteSDK
// ---------------------------------------------------------------------------

/**
 * The main client-facing SDK. Construct once, reuse across many intents.
 *
 * The SDK is safe to share across async contexts; node selection and failover
 * are handled internally by {@link RoutingNodeClient}.
 */
export class ArcRouteSDK {
  private readonly node: RoutingNodeClient;
  private readonly logger: Logger;
  private readonly config: RouterConfig;
  private readonly signal?: AbortSignal;

  constructor(options: ArcRouteSDKOptions) {
    if (!options.nodes || options.nodes.length === 0) {
      throw new ArcRouteError("at least one routing node must be provided", "NO_NODES");
    }
    const endpoints = options.nodes.map((n) =>
      n.apiKey ? n : { ...n, apiKey: options.apiKey },
    );
    const factory = options.nodeClientFactory ?? createDefaultNodeClient;
    this.node = new RoutingNodeClient(endpoints, factory);
    this.logger = options.logger ?? noopLogger;
    this.config = mergeConfig(DEFAULT_CONFIG, options.config);
    this.signal = options.signal;

    if (this.signal?.aborted) {
      throw new ArcRouteError("SDK constructed with an already-aborted signal", "ABORTED");
    }
  }

  /** Number of routing nodes the SDK will fail over across. */
  get nodeCount(): number {
    return this.node.size;
  }

  /** A defensive copy of the effective config. */
  getConfig(): RouterConfig {
    return { ...this.config };
  }

  /**
   * Builds a fully-formed {@link TransferIntent} from user input, assigning a
   * fresh id and defaulting the destination chain to `"arc"`. Does not contact
   * any node — purely local.
   */
  createIntent(input: CreateIntentInput): TransferIntent {
    validateAmount(input.amount);
    validateAddress(input.sender, "sender");
    validateAddress(input.recipient, "recipient");
    if (input.sourceToken.length === 0) {
      throw new ArcRouteError("sourceToken must not be empty", "BAD_INTENT");
    }

    return {
      id: createId("intent"),
      sourceChain: input.sourceChain,
      sourceToken: input.sourceToken,
      destinationChain: "arc",
      destinationToken: input.destinationToken ?? input.sourceToken,
      amount: input.amount,
      sender: input.sender,
      recipient: input.recipient,
      ...(input.deadline !== undefined ? { deadline: input.deadline } : {}),
    };
  }

  /**
   * Quotes and (by default) executes a route end-to-end, streaming status
   * updates via `onStatus` if provided. Returns the final outcome.
   *
   * - Throws {@link RoutingError} if no node can produce a viable route.
   * - Execution *failures* are **not** thrown — they appear in
   *   {@link RouteResult.result} with a `failed`/`refunded` status.
   * - Throws {@link ExecutionError} only on infra-level problems (all nodes
   *   unreachable, aborted, timed out).
   */
  async route(intent: TransferIntent, options?: RouteOptions): Promise<RouteResult> {
    const log = this.logger.child("route");
    this.assertAlive();

    log.info("quoting intent", { intentId: intent.id });
    const quote = await this.node.quote(intent);
    if (!quote.simulation.feasible) {
      throw new RoutingError("quoted route is not feasible", {
        intentId: intent.id,
        routeId: quote.route.id,
        failureProbability: quote.simulation.failureProbability,
      });
    }

    if (options?.dryRun) {
      return {
        intent,
        route: quote.route,
        simulation: quote.simulation,
      };
    }

    log.info("executing route", { intentId: intent.id, routeId: quote.route.id });
    const initial = await this.node.execute(intent.id, quote.route.id);

    if (options?.onStatus) {
      options.onStatus({
        intentId: intent.id,
        status: initial.status,
        result: initial,
      });
    }

    // Stream until terminal (or until the caller's deadline / abort fires).
    const final = isTerminal(initial.status)
      ? initial
      : await this.node.streamStatus(intent.id, {
          listener: (u) => options?.onStatus?.(u),
          intervalMs: options?.pollIntervalMs,
          maxDurationMs: options?.timeoutMs,
          ...(this.signal ? { signal: this.signal } : {}),
          ...(options?.signal ? { signal: options.signal } : {}),
        });

    log.info("route complete", {
      intentId: intent.id,
      status: final.status,
      settled: final.settledAmount.toString(),
    });

    return {
      intent,
      route: quote.route,
      simulation: quote.simulation,
      result: final,
    };
  }

  /** Fetches a previously quoted route by id (e.g. for re-display or audit). */
  async getRoute(routeId: string): Promise<Route> {
    this.assertAlive();
    return this.node.getRoute(routeId);
  }

  /** Polls the current execution status of an intent. */
  async getStatus(intentId: string): Promise<ExecutionResult> {
    this.assertAlive();
    return this.node.getStatus(intentId);
  }

  /**
   * Cancels a not-yet-settled intent. Returns true when the node acknowledged
   * the cancellation. Already-terminal intents cannot be cancelled.
   */
  async cancelRoute(intentId: string): Promise<boolean> {
    this.assertAlive();
    const res = await this.node.cancel(intentId);
    return res.cancelled;
  }

  /**
   * Subscribes to status updates for an intent until it reaches a terminal
   * status or the stream is aborted. Resolves with the final result. This is
   * what {@link ArcRouteSDK.route} uses internally when `onStatus` is set.
   */
  async streamStatus(
    intentId: string,
    listener: (update: StatusStreamUpdate) => void,
    options?: { intervalMs?: number; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<ExecutionResult> {
    this.assertAlive();
    return this.node.streamStatus(intentId, {
      listener,
      intervalMs: options?.intervalMs,
      maxDurationMs: options?.timeoutMs,
      ...(this.signal ? { signal: this.signal } : {}),
      ...(options?.signal ? { signal: options.signal } : {}),
    });
  }

  /** Throws if the SDK's lifetime signal has been aborted. */
  private assertAlive(): void {
    if (this.signal?.aborted) {
      throw new ExecutionError("SDK has been aborted", {});
    }
  }
}

// ---------------------------------------------------------------------------
// Validation & helpers
// ---------------------------------------------------------------------------

function validateAmount(amount: bigint): void {
  if (typeof amount !== "bigint" || amount <= 0n) {
    throw new ArcRouteError(`amount must be a positive bigint, got ${String(amount)}`, "BAD_AMOUNT");
  }
}

function validateAddress(addr: string, field: string): void {
  if (typeof addr !== "string" || addr.length < 3) {
    throw new ArcRouteError(`${field} address is too short: ${String(addr)}`, "BAD_ADDRESS");
  }
}

const TERMINAL_STATUSES: ReadonlySet<ExecutionStatus> = new Set(["settled", "failed", "refunded"]);

function isTerminal(status: ExecutionStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

/** Merges a partial override into a base config. */
function mergeConfig(base: RouterConfig, override?: Partial<RouterConfig>): RouterConfig {
  if (!override) return { ...base };
  return {
    maxHops: override.maxHops ?? base.maxHops,
    scoringWeights: override.scoringWeights ?? base.scoringWeights,
    minReliability: override.minReliability ?? base.minReliability,
    maxSlippage: override.maxSlippage ?? base.maxSlippage,
    deadlineMs: override.deadlineMs ?? base.deadlineMs,
  };
}

// ---------------------------------------------------------------------------
// Re-exports — the single import site for SDK consumers
// ---------------------------------------------------------------------------

export type {
  NodeClient,
  NodeEndpoint,
  StatusStreamUpdate,
} from "./client.js";
export { RoutingNodeClient, createDefaultNodeClient } from "./client.js";

// Core types & errors callers most commonly need:
export type {
  ChainId,
  ExecutionResult,
  ExecutionStatus,
  Route,
  RouterConfig,
  SimulationResult,
  TransferIntent,
} from "@arc-route/types";
export { DEFAULT_CONFIG } from "@arc-route/types";
export { ArcRouteError, ExecutionError, RoutingError } from "@arc-route/shared";
export type { Logger } from "@arc-route/shared";
