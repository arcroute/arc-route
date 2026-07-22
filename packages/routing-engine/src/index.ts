/**
 * @arc-route/routing-engine — The orchestrator.
 *
 * {@link RoutingEngine} is the single entry point of the protocol. Given a
 * {@link TransferIntent}, it:
 *   1. discovers candidate paths through the {@link RoutingGraph},
 *   2. converts each path into a {@link Route} via hop cost/latency estimates,
 *   3. simulates each route (feasibility, output, slippage) via a {@link Simulator},
 *   4. scores & ranks the feasible routes with the {@link RouteScorer},
 *   5. commits and executes the best route through the {@link Executor}.
 *
 * Dependencies are injected, so the engine is agnostic to the concrete graph,
 * simulator, scorer, and executor implementations.
 */

import type { Executor, ExecutionListener, ExecutionOptions } from "@arc-route/execution";
import type { Path, RoutingGraph } from "@arc-route/graph";
import type { RouteScorer } from "@arc-route/scoring";
import type {
  ExecutionResult,
  GraphEdge,
  LiquidityInfo,
  Route,
  RouteHop,
  RouterConfig,
  SimulationResult,
  TransferIntent,
} from "@arc-route/types";
import {
  ConsoleLogger,
  ExecutionError,
  RoutingError,
  SimulationError,
  clamp,
  createId,
  noopLogger,
  withTimeout,
} from "@arc-route/shared";
import type { Logger } from "@arc-route/shared";
import { DEFAULT_CONFIG } from "@arc-route/types";

// ---------------------------------------------------------------------------
// Hop estimator — turns a graph edge into a RouteHop's cost/latency/reliability
// ---------------------------------------------------------------------------

/** Estimated bridge economics for a single hop. */
export interface HopEstimate {
  estimatedGasCost: bigint;
  estimatedBridgeFee: bigint;
  estimatedLatencyMs: number;
  reliabilityScore: number;
}

/**
 * Turns a {@link GraphEdge} (plus the amount being routed) into a
 * {@link HopEstimate}. Real implementations call each bridge's quote endpoint;
 * {@link DefaultHopEstimator} below provides a deterministic fallback derived
 * from the edge's liquidity.
 */
export interface HopEstimator {
  estimate(edge: GraphEdge, amount: bigint): Promise<HopEstimate>;
}

/**
 * A heuristic estimator that derives cost/latency/reliability from a bridge id
 * and the edge's reported liquidity, with no network calls. Good enough for
 * simulation and a sensible default when no live quote source is configured.
 */
export class DefaultHopEstimator implements HopEstimator {
  async estimate(edge: GraphEdge, amount: bigint): Promise<HopEstimate> {
    const profile = BRIDGE_PROFILES[edge.bridgeId] ?? DEFAULT_BRIDGE_PROFILE;
    const liq = edge.liquidity;

    // Reliability degrades when the amount consumes a large share of depth.
    const utilization = liquidityUtilization(amount, liq);
    const reliability = clamp(profile.baseReliability * (1 - utilization * 0.5), 0, 1);

    // Bridge fee scales mildly with amount (capped) — modelled as bps of amount.
    const amountFee = scaleByAmount(amount, profile.feeBps);

    return {
      estimatedGasCost: profile.gasCost,
      estimatedBridgeFee: profile.bridgeFeeBase + amountFee,
      estimatedLatencyMs: profile.latencyMs,
      reliabilityScore: reliability,
    };
  }
}

interface BridgeProfile {
  gasCost: bigint;
  bridgeFeeBase: bigint;
  feeBps: number;
  latencyMs: number;
  baseReliability: number;
}

const BRIDGE_PROFILES: Record<string, BridgeProfile> = {
  "circle-cctp": {
    gasCost: 150_000n * 20n, // ~150k gas @ 20 gwei (wei)
    bridgeFeeBase: 0n,
    feeBps: 0, // CCTP is fee-less beyond gas
    latencyMs: 4 * 60_000, // ~4 min finality
    baseReliability: 0.995,
  },
  hyperlane: {
    gasCost: 220_000n * 20n,
    bridgeFeeBase: 500_000_000_000_000n, // 0.0005 ETH
    feeBps: 5,
    latencyMs: 90_000,
    baseReliability: 0.98,
  },
  layerzero: {
    gasCost: 200_000n * 20n,
    bridgeFeeBase: 800_000_000_000_000n,
    feeBps: 8,
    latencyMs: 60_000,
    baseReliability: 0.985,
  },
  debridge: {
    gasCost: 180_000n * 20n,
    bridgeFeeBase: 600_000_000_000_000n,
    feeBps: 6,
    latencyMs: 75_000,
    baseReliability: 0.975,
  },
  wormhole: {
    gasCost: 250_000n * 20n,
    bridgeFeeBase: 1_000_000_000_000_000n,
    feeBps: 10,
    latencyMs: 120_000,
    baseReliability: 0.97,
  },
};

/** Fallback profile used when a bridge id has no entry in {@link BRIDGE_PROFILES}. */
const DEFAULT_BRIDGE_PROFILE: BridgeProfile = BRIDGE_PROFILES.hyperlane!;

/** Fraction (0..1) of the edge's depth that `amount` would consume. */
function liquidityUtilization(amount: bigint, liq: LiquidityInfo): number {
  if (liq.available <= 0n) return 1;
  if (amount <= 0n) return 0;
  if (amount >= liq.available) return 1;
  // Downscale to float safely.
  let a = amount;
  let d = liq.available;
  const SAFE = 1n << 50n;
  while (a > SAFE || d > SAFE) {
    a /= 10n;
    d /= 10n;
    if (d === 0n) return 1;
  }
  return clamp(Number(a) / Number(d), 0, 1);
}

/** feeBps-denominated fee on `amount`, guarded against overflow. */
function scaleByAmount(amount: bigint, bps: number): bigint {
  if (bps <= 0 || amount <= 0n) return 0n;
  return (amount * BigInt(bps)) / 10_000n;
}

// ---------------------------------------------------------------------------
// Simulator — dry-runs a candidate route
// ---------------------------------------------------------------------------

/**
 * Simulates a route to assess feasibility and projected outcome. Real
 * implementations hit each bridge's simulator; {@link DefaultSimulator} derives
 * an estimate from the hop data.
 */
export interface Simulator {
  simulate(route: Route, intent: TransferIntent): Promise<SimulationResult>;
}

/**
 * A simulator that runs no transactions. Feasibility is decided by liquidity
 * (every hop must have enough available) and `maxSlippage`. Slippage grows with
 * path length and aggregate utilization.
 */
export class DefaultSimulator implements Simulator {
  private readonly graph: RoutingGraph;
  private readonly maxSlippage: number;

  constructor(graph: RoutingGraph, maxSlippage: number) {
    this.graph = graph;
    this.maxSlippage = maxSlippage;
  }

  async simulate(route: Route, intent: TransferIntent): Promise<SimulationResult> {
    if (route.hops.length === 0) {
      return {
        routeId: route.id,
        feasible: false,
        estimatedOutput: 0n,
        estimatedGas: 0n,
        estimatedSlippage: 0,
        failureProbability: 1,
      };
    }

    let remaining = intent.amount;
    let totalGas = 0n;
    let slippage = 0;
    let feasible = true;
    let failureProbability = 0.05; // base

    for (const hop of route.hops) {
      const edge = this.graph.getEdge(
        { chainId: hop.fromChain, token: intent.sourceToken },
        { chainId: hop.toChain, token: intent.destinationToken },
      );
      const liq = edge?.liquidity;
      if (!liq || liq.available < remaining) {
        feasible = false;
        break;
      }
      totalGas += hop.estimatedGasCost;
      const util = liquidityUtilization(remaining, liq);
      slippage += util * 0.01; // ~1% at full depth utilization per hop
      failureProbability += util * 0.1;
      // Fees deduct from the rolling amount.
      remaining -= hop.estimatedBridgeFee;
      if (remaining <= 0n) {
        feasible = false;
        break;
      }
    }

    const withinSlippage = slippage <= this.maxSlippage;
    return {
      routeId: route.id,
      feasible: feasible && withinSlippage,
      estimatedOutput: feasible ? remaining : 0n,
      estimatedGas: totalGas,
      estimatedSlippage: clamp(slippage, 0, 1),
      failureProbability: clamp(failureProbability, 0, 1),
    };
  }
}

// ---------------------------------------------------------------------------
// Routing engine options
// ---------------------------------------------------------------------------

/** Injectable dependencies for the {@link RoutingEngine}. */
export interface RoutingEngineDeps {
  graph: RoutingGraph;
  scorer: RouteScorer;
  executor: Executor;
  estimator?: HopEstimator;
  simulator?: Simulator;
}

/** Options for a single {@link RoutingEngine.route} call. */
export interface RouteOptions {
  /** Override the engine's config for this one call (e.g. tighter maxSlippage). */
  config?: Partial<RouterConfig>;
  /** Execution listener streamed through from the executor. */
  listener?: ExecutionListener;
  /** Execution options forwarded to the executor. */
  execution?: ExecutionOptions;
  /** When true, stop after scoring and return the chosen route without executing. */
  dryRun?: boolean;
}

/** The outcome of a routing call: either executed, or (dry-run) just the route. */
export interface RouteOutcome {
  intent: TransferIntent;
  route: Route;
  simulation: SimulationResult;
  result?: ExecutionResult;
}

// ---------------------------------------------------------------------------
// RoutingEngine
// ---------------------------------------------------------------------------

/**
 * The main protocol entry point. Construct once with your deps and config, then
 * call {@link RoutingEngine.route} per transfer intent.
 *
 * The engine is safe to reuse across intents. Long-lived state (the graph) is
 * mutated by external refreshers, not by the engine itself.
 */
export class RoutingEngine {
  private readonly graph: RoutingGraph;
  private readonly scorer: RouteScorer;
  private readonly executor: Executor;
  private readonly estimator: HopEstimator;
  private readonly simulator: Simulator;
  private logger: Logger;
  private config: RouterConfig;

  constructor(deps: RoutingEngineDeps, config: RouterConfig = { ...DEFAULT_CONFIG }) {
    this.graph = deps.graph;
    this.scorer = deps.scorer;
    this.executor = deps.executor;
    this.estimator = deps.estimator ?? new DefaultHopEstimator();
    this.simulator =
      deps.simulator ?? new DefaultSimulator(deps.graph, config.maxSlippage);
    this.config = config;
    this.logger = noopLogger;
  }

  /** Replace the active config. Affects subsequent {@link route} calls. */
  configure(config: RouterConfig): this {
    this.config = { ...config };
    return this;
  }

  /** Attach a logger for diagnostics. */
  withLogger(logger: Logger): this {
    this.logger = logger;
    return this;
  }

  /**
   * Routes an intent end-to-end: discover → estimate → simulate → score →
   * (optionally) execute.
   *
   * Throws {@link RoutingError} when no feasible route can be found, and
   * {@link ExecutionError} (via the executor) only on programming errors —
   * execution *failures* are returned inside {@link RouteOutcome.result}.
   */
  async route(intent: TransferIntent, options?: RouteOptions): Promise<RouteOutcome> {
    const log = this.logger.child("route");
    const config = mergeConfig(this.config, options?.config);
    const started = Date.now();

    log.info("routing intent", { intentId: intent.id, amount: intent.amount.toString() });

    // 1. Discover candidate paths.
    const paths = this.discover(intent, config.maxHops);
    if (paths.length === 0) {
      throw new RoutingError("no route discovered for intent", {
        intentId: intent.id,
        sourceChain: intent.sourceChain,
      });
    }
    log.debug("discovered candidate paths", { count: paths.length });

    // 2. Estimate hops & roll up into Route objects.
    const routes = await this.buildRoutes(paths, intent);
    if (routes.length === 0) {
      throw new RoutingError("no route could be estimated for intent", { intentId: intent.id });
    }

    // 3. Simulate each route and drop infeasible ones.
    const simulated = await this.simulateAll(routes, intent);
    const feasible = simulated.filter((s) => s.simulation.feasible);
    if (feasible.length === 0) {
      const best = pickLowestFailure(simulated);
      throw new SimulationError("no feasible route after simulation", {
        intentId: intent.id,
        bestFailureProbability: best?.simulation.failureProbability,
      });
    }

    // 4. Score & rank.
    const ranked = this.scorer.rankWithScores(
      feasible.map((s) => s.route),
      config.scoringWeights,
    );
    const chosen = ranked[0]!;
    const chosenSim = feasible.find((s) => s.route.id === chosen.route.id)!.simulation;
    log.info("selected route", {
      routeId: chosen.route.id,
      score: chosen.score,
      hops: chosen.route.hops.length,
      elapsedMs: Date.now() - started,
    });

    if (options?.dryRun) {
      return { intent, route: chosen.route, simulation: chosenSim };
    }

    // 5. Commit & execute.
    const result = await this.execute(chosen.route, intent, options);
    return { intent, route: chosen.route, simulation: chosenSim, result };
  }

  // -- steps ---------------------------------------------------------------

  /** Discovers candidate simple paths from the intent's source to Arc. */
  discover(intent: TransferIntent, maxHops: number): Path[] {
    const source = { chainId: intent.sourceChain, token: intent.sourceToken };
    const dest = { chainId: intent.destinationChain, token: intent.destinationToken };
    return this.graph.findPaths(source, dest, maxHops);
  }

  /** Converts paths into scored-but-unranked Route objects via the estimator. */
  async buildRoutes(paths: readonly Path[], intent: TransferIntent): Promise<Route[]> {
    const routes: Route[] = [];
    for (let i = 0; i < paths.length; i++) {
      const path = paths[i]!;
      const hops: RouteHop[] = [];
      const liquidities: number[] = [];
      for (const edge of path) {
        const est = await this.estimator.estimate(edge, intent.amount);
        hops.push({
          bridgeId: edge.bridgeId,
          fromChain: edge.from.chainId,
          toChain: edge.to.chainId,
          estimatedGasCost: est.estimatedGasCost,
          estimatedBridgeFee: est.estimatedBridgeFee,
          estimatedLatencyMs: est.estimatedLatencyMs,
          reliabilityScore: est.reliabilityScore,
        });
        liquidities.push(edge.liquidity.depth);
      }
      routes.push(rollupLocal(`${intent.id}:p${i}`, hops, liquidities));
    }
    return routes;
  }

  /** Simulates every route, retaining results for diagnostics. */
  async simulateAll(routes: readonly Route[], intent: TransferIntent): Promise<Array<{ route: Route; simulation: SimulationResult }>> {
    const out: Array<{ route: Route; simulation: SimulationResult }> = [];
    for (const route of routes) {
      const simulation = await withTimeout(
        this.simulator.simulate(route, intent),
        this.config.deadlineMs,
      );
      out.push({ route, simulation });
    }
    return out;
  }

  /** Commits and runs the chosen route through the executor. */
  private async execute(
    route: Route,
    intent: TransferIntent,
    options?: RouteOptions,
  ): Promise<ExecutionResult> {
    this.executor.commit(route); // bookkeeping / status transition
    return this.executor.run(
      route,
      intent.sender,
      intent.recipient,
      options?.listener,
      options?.execution,
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Merges a partial override into a base config, filling gaps with defaults. */
function mergeConfig(base: RouterConfig, override?: Partial<RouterConfig>): RouterConfig {
  if (!override) return base;
  return {
    maxHops: override.maxHops ?? base.maxHops,
    scoringWeights: override.scoringWeights ?? base.scoringWeights,
    minReliability: override.minReliability ?? base.minReliability,
    maxSlippage: override.maxSlippage ?? base.maxSlippage,
    deadlineMs: override.deadlineMs ?? base.deadlineMs,
  };
}

/**
 * Local roll-up (avoids a workspace cycle: scoring imports nothing from the
 * engine, and we don't want the engine to depend on scoring's rollupRoute for
 * this internal step). Mirrors {@link rollupRoute}'s math.
 */
function rollupLocal(id: string, hops: readonly RouteHop[], liquidities: readonly number[]): Route {
  let totalCost = 0n;
  let totalLatencyMs = 0;
  let reliability = 1;
  let liquidity = 1;
  for (let i = 0; i < hops.length; i++) {
    const hop = hops[i]!;
    totalCost += hop.estimatedGasCost + hop.estimatedBridgeFee;
    totalLatencyMs += hop.estimatedLatencyMs;
    reliability *= clamp(hop.reliabilityScore, 0, 1);
    liquidity = Math.min(liquidity, clamp(liquidities[i] ?? hop.reliabilityScore, 0, 1));
  }
  return {
    id,
    hops: [...hops],
    totalCost,
    totalLatencyMs,
    reliabilityScore: clamp(reliability, 0, 1),
    liquidityScore: clamp(liquidity, 0, 1),
    confidence: 0.8, // estimator-only confidence; raised by the simulator upstream
  };
}

/** Returns the entry with the lowest failure probability (tie -> first). */
function pickLowestFailure(
  entries: ReadonlyArray<{ simulation: SimulationResult }>,
): { simulation: SimulationResult } | undefined {
  let best: { simulation: SimulationResult } | undefined;
  for (const e of entries) {
    if (!best || e.simulation.failureProbability < best.simulation.failureProbability) best = e;
  }
  return best;
}

/** Re-exported so engine consumers can build intents/ids without extra deps. */
export function newIntentId(): string {
  return createId("intent");
}

// Re-export the engine's most-used types & helpers for a single import site.
export { ConsoleLogger, ExecutionError, RoutingError, SimulationError };
export type { Logger };
