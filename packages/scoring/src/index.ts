/**
 * @arc-route/scoring — Route scoring & ranking engine.
 *
 * A {@link RouteScorer} combines four normalized signals — cost, speed,
 * reliability, and liquidity — into a single 0..1 score using caller-supplied
 * {@link ScoringWeights}. Lower-is-better signals (cost, latency) are inverted
 * so that a higher score always means a better route.
 *
 * Normalization is performed *across a candidate set* (via {@link RouteScorer.rank}
 * or {@link RouteScorer.scoreBatch}) because absolute cost numbers are only
 * meaningful relative to the alternatives. The single-route {@link RouteScorer.score}
 * overload treats the route as the best of a singleton set.
 */

import { clamp } from "@arc-route/shared";
import type {
  Route,
  RouteHop,
  ScoringWeights,
} from "@arc-route/types";
import { DEFAULT_SCORING_WEIGHTS } from "@arc-route/types";

/**
 * A scored route. The `score` field is in [0, 1] where 1 is the best possible.
 * Per-dimension subscores are exposed for transparency and debugging.
 */
export interface ScoredRoute {
  route: Route;
  score: number;
  subscores: {
    cost: number;
    speed: number;
    reliability: number;
    liquidity: number;
  };
}

/**
 * Scores and ranks candidate routes. Instances are stateless beyond the
 * configured weights, so a single scorer can be reused across many batches.
 */
export class RouteScorer {
  private readonly defaultWeights: ScoringWeights;

  constructor(weights: ScoringWeights = { ...DEFAULT_SCORING_WEIGHTS }) {
    this.defaultWeights = normalizeWeights(weights);
  }

  /**
   * Scores a batch of routes against each other. Costs and latencies are
   * normalized across the batch, so the resulting scores are comparable.
   *
   * Returns the routes decorated with their scores, **in input order** — use
   * {@link RouteScorer.rank} if you want them sorted.
   */
  scoreBatch(routes: readonly Route[], weights?: ScoringWeights): ScoredRoute[] {
    if (routes.length === 0) return [];

    const w = weights ? normalizeWeights(weights) : this.defaultWeights;
    const stats = computeBatchStats(routes);

    return routes.map((route) => {
      const cost = costSubscore(route.totalCost, stats);
      const speed = speedSubscore(route.totalLatencyMs, stats);
      const reliability = route.reliabilityScore;
      const liquidity = route.liquidityScore;

      const score =
        cost * w.cost +
        speed * w.speed +
        reliability * w.reliability +
        liquidity * w.liquidity;

      return {
        route,
        score: clamp(score, 0, 1),
        subscores: { cost, speed, reliability, liquidity },
      };
    });
  }

  /**
   * Scores a single route in isolation. When the route is the only candidate,
   * it receives the maximum cost/speed subscores (there is nothing cheaper or
   * faster to compare against). Reliability and liquidity come straight from
   * the route. To get comparable scores, use {@link RouteScorer.scoreBatch}.
   */
  score(route: Route, weights?: ScoringWeights): ScoredRoute {
    const single = this.scoreBatch([route], weights);
    const head = single[0];
    // scoreBatch([route]) always yields exactly one entry.
    return head!;
  }

  /**
   * Ranks routes best-to-worst by score. Convenience wrapper around
   * {@link RouteScorer.scoreBatch} + a descending sort. Ties are broken by
   * confidence (higher first), then by route id for determinism.
   *
   * @returns the routes (without scores) sorted best-first
   */
  rank(routes: readonly Route[], weights?: ScoringWeights): Route[] {
    const scored = this.scoreBatch(routes, weights);
    scored.sort(compareScored);
    return scored.map((s) => s.route);
  }

  /**
   * Like {@link RouteScorer.rank} but returns the decorated {@link ScoredRoute}s,
   * so callers can inspect subscores or display them.
   */
  rankWithScores(routes: readonly Route[], weights?: ScoringWeights): ScoredRoute[] {
    const scored = this.scoreBatch(routes, weights);
    scored.sort(compareScored);
    return scored;
  }

  /** Picks the single best route, or `undefined` if the batch is empty. */
  best(routes: readonly Route[], weights?: ScoringWeights): Route | undefined {
    if (routes.length === 0) return undefined;
    return this.rank(routes, weights)[0];
  }
}

// ---------------------------------------------------------------------------
// Normalization helpers
// ---------------------------------------------------------------------------

/** Aggregated min/max used to normalize cost & latency across a batch. */
interface BatchStats {
  minCost: bigint;
  maxCost: bigint;
  minLatency: number;
  maxLatency: number;
}

/**
 * Weights are normalized to sum to 1 so that the final score stays in [0, 1]
 * regardless of how the caller configured them. A zero-sum weights object is
 * treated as uniform.
 */
function normalizeWeights(w: ScoringWeights): Readonly<ScoringWeights> {
  const sum = w.cost + w.speed + w.reliability + w.liquidity;
  if (!Number.isFinite(sum) || sum <= 0) {
    return { cost: 0.25, speed: 0.25, reliability: 0.25, liquidity: 0.25 };
  }
  return {
    cost: w.cost / sum,
    speed: w.speed / sum,
    reliability: w.reliability / sum,
    liquidity: w.liquidity / sum,
  };
}

function computeBatchStats(routes: readonly Route[]): BatchStats {
  let minCost = routes[0]!.totalCost;
  let maxCost = minCost;
  let minLatency = routes[0]!.totalLatencyMs;
  let maxLatency = minLatency;

  for (const r of routes) {
    if (r.totalCost < minCost) minCost = r.totalCost;
    if (r.totalCost > maxCost) maxCost = r.totalCost;
    if (r.totalLatencyMs < minLatency) minLatency = r.totalLatencyMs;
    if (r.totalLatencyMs > maxLatency) maxLatency = r.totalLatencyMs;
  }
  return { minCost, maxCost, minLatency, maxLatency };
}

/**
 * Cost subscore in [0, 1]. Cheaper is better. We compute the ratio in bigint
 * space to avoid `Number(bigint)` overflow for large amounts, then map into a
 * 0..1 range where the cheapest route scores 1 and the most expensive scores 0
 * (with proportional scaling in between; ties all score 1).
 *
 * Because `Number(totalCost - minCost)` can overflow for extreme values, we
 * compute `numerator / denominator` as a float directly via division of two
 * already-bounded bigint deltas — the delta itself may still be large, so we
 * guard with a length-based downscaling before converting to Number.
 */
function costSubscore(totalCost: bigint, stats: BatchStats): number {
  const { minCost, maxCost } = stats;
  if (maxCost === minCost) return 1; // all routes cost the same
  if (totalCost <= minCost) return 1;
  if (totalCost >= maxCost) return 0;

  const span = maxCost - minCost;
  const over = totalCost - minCost;
  const ratio = bigintRatio(over, span); // over/span in [0,1]
  // Lower cost => higher score: score = 1 - ratio.
  return clamp(1 - ratio, 0, 1);
}

/**
 * Speed (latency) subscore in [0, 1]. Faster is better. Uses simple Number
 * arithmetic since latencies are milliseconds and never overflow.
 */
function speedSubscore(totalLatencyMs: number, stats: BatchStats): number {
  const { minLatency, maxLatency } = stats;
  if (!Number.isFinite(totalLatencyMs)) return 0;
  if (maxLatency === minLatency) return 1;
  if (totalLatencyMs <= minLatency) return 1;
  if (totalLatencyMs >= maxLatency) return 0;
  const span = maxLatency - minLatency;
  const over = totalLatencyMs - minLatency;
  return clamp(1 - over / span, 0, 1);
}

/**
 * Computes `numerator / denominator` as a finite float from two non-negative
 * bigints. Handles arbitrary magnitude by downscaling both by a common power
 * of ten until they fit safely into a double, preserving the ratio.
 */
function bigintRatio(numerator: bigint, denominator: bigint): number {
  if (denominator === 0n) return 0;
  if (numerator === 0n) return 0;
  if (numerator === denominator) return 1;

  let n = numerator;
  let d = denominator;
  // Downscale until both fit within 2^53 to keep Number() exact-ish.
  const SAFE = 1n << 50n;
  while (n > SAFE || d > SAFE) {
    n /= 10n;
    d /= 10n;
    if (d === 0n) return 0; // underflow guard
  }
  return Number(n) / Number(d);
}

/** Sort comparator: higher score first, tie-break on confidence then id. */
function compareScored(a: ScoredRoute, b: ScoredRoute): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.route.confidence !== a.route.confidence) return b.route.confidence - a.route.confidence;
  return a.route.id < b.route.id ? -1 : a.route.id > b.route.id ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Route roll-up helpers (re-exported for the engine)
// ---------------------------------------------------------------------------

/**
 * Rolls up a list of hops into the aggregate fields of a {@link Route}.
 *
 * - Cost: sum of gas + bridge fees across hops.
 * - Latency: sum of per-hop estimates.
 * - Reliability: product of hop reliabilities (a path is only as reliable as
 *   its weakest hop, modeled multiplicatively).
 * - Liquidity: the minimum per-hop depth (a path is only as liquid as its
 *   shallowest hop). Pass `hopLiquidity` aligned with `hops`; when omitted,
 *   liquidity is approximated from hop reliability.
 *
 * @param id          the route id (typically derived from the intent)
 * @param hops        the ordered hops
 * @param confidence  how much of the data was simulated vs estimated (0..1)
 * @param hopLiquidity optional per-hop depth in [0,1], aligned with `hops`
 */
export function rollupRoute(
  id: string,
  hops: readonly RouteHop[],
  confidence: number,
  hopLiquidity?: readonly number[],
): Route {
  if (hops.length === 0) {
    return {
      id,
      hops: [],
      totalCost: 0n,
      totalLatencyMs: 0,
      reliabilityScore: 0,
      liquidityScore: 0,
      confidence,
    };
  }

  let totalCost = 0n;
  let totalLatencyMs = 0;
  let reliability = 1;
  let liquidity = 1;

  for (let i = 0; i < hops.length; i++) {
    const hop = hops[i]!;
    totalCost += hop.estimatedGasCost + hop.estimatedBridgeFee;
    totalLatencyMs += hop.estimatedLatencyMs;
    reliability *= clamp(hop.reliabilityScore, 0, 1);
    const hopLiq = hopLiquidity?.[i];
    const depth = hopLiq !== undefined ? clamp(hopLiq, 0, 1) : clamp(hop.reliabilityScore, 0, 1);
    liquidity = Math.min(liquidity, depth);
  }

  return {
    id,
    hops: [...hops],
    totalCost,
    totalLatencyMs,
    reliabilityScore: clamp(reliability, 0, 1),
    liquidityScore: clamp(liquidity, 0, 1),
    confidence: clamp(confidence, 0, 1),
  };
}
