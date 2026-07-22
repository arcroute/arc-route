/**
 * benchmarks/routing.bench.ts
 *
 * Vitest micro-benchmarks for the routing hot paths.
 *
 * Measures:
 *   - path finding on a fixed graph at varying hop limits (1, 2, 3, 4)
 *   - scoring a single route vs. ranking a candidate cohort
 *   - the full engine `route(intent)` round-trip at increasing sizes
 *
 * Run with:
 *   pnpm vitest bench benchmarks/routing.bench.ts
 *   pnpm vitest bench --run
 */
import { bench, describe } from 'vitest';
import type { Path, RouteEdge, RoutingIntent } from '@arc-route/types';
import { RoutingGraph } from '@arc-route/graph';
import { DefaultScorer, rankRoutes, scoreRoute } from '@arc-route/scoring';
import { RoutingEngine } from '@arc-route/routing-engine';
import { DefaultLiquidityProvider } from '@arc-route/shared';

const SCORER = new DefaultScorer({
  weights: { cost: 0.35, speed: 0.2, reliability: 0.3, liquidity: 0.15 },
  normalization: 'minmax',
  costScalingExponent: 1.1,
});

/** Build a line graph: c0 -> c1 -> ... -> cN. Width controls candidate fan-out. */
function buildLineGraph(width: number, length: number): RoutingGraph {
  const g = new RoutingGraph();
  for (let i = 0; i < length - 1; i++) {
    for (let b = 0; b < width; b++) {
      const edge: RouteEdge = {
        id: `e_${i}_${b}` as RouteEdge['id'],
        fromChain: `c${i}`,
        toChain: `c${i + 1}`,
        fromToken: 'T0',
        toToken: 'T0',
        bridgeId: `bridge_${b}`,
        available: 1_000_000_000_000n,
        feeBps: 1 + b,
        estimatedTimeSec: 30 + b * 10,
        reliability: 0.99 - b * 0.01,
        priceImpactBps: b,
      };
      g.addEdge(edge);
    }
  }
  return g;
}

function buildEngine(width: number, length: number): RoutingEngine {
  const liquidity = new DefaultLiquidityProvider();
  for (let i = 0; i < length - 1; i++) {
    for (let b = 0; b < width; b++) {
      liquidity.set(`bridge_${b}`, `c${i}`, 'T0', 1_000_000_000_000n);
      liquidity.set(`bridge_${b}`, `c${i + 1}`, 'T0', 1_000_000_000_000n);
    }
  }
  return new RoutingEngine({ liquidity, graph: buildLineGraph(width, length), scorer: SCORER });
}

function intent(length: number): RoutingIntent {
  return {
    sourceChain: 'c0',
    sourceToken: 'T0',
    destinationChain: `c${length - 1}`,
    destinationToken: 'T0',
    amount: 1_000_000_000n,
    sender: '0x000000000000000000000000000000000000beef',
    recipient: '0x000000000000000000000000000000000000cafe',
  };
}

// ---------------------------------------------------------------------------
// Path finding — sensitivity to hop limit
// ---------------------------------------------------------------------------

describe('path finding', () => {
  const graph = buildLineGraph(2, 5); // 5-node line, 2 parallel bridges per hop

  bench('findPaths maxHops=1', () => {
    graph.findPaths('c0', 'c1', { maxHops: 1 });
  });

  bench('findPaths maxHops=2', () => {
    graph.findPaths('c0', 'c2', { maxHops: 2 });
  });

  bench('findPaths maxHops=3', () => {
    graph.findPaths('c0', 'c3', { maxHops: 3 });
  });

  bench('findPaths maxHops=4', () => {
    graph.findPaths('c0', 'c4', { maxHops: 4 });
  });

  bench('outgoing adjacency (liquidity-filtered)', () => {
    graph.outgoing('c0', { minAvailable: 900_000_000_000n });
  });
});

// ---------------------------------------------------------------------------
// Scoring — single route vs. cohort ranking
// ---------------------------------------------------------------------------

describe('scoring', () => {
  const samplePath: Path = {
    sourceChain: 'c0',
    destinationChain: 'c2',
    amount: 1_000_000_000n,
    edges: [
      {
        id: 'b1' as RouteEdge['id'],
        fromChain: 'c0',
        toChain: 'c1',
        fromToken: 'T0',
        toToken: 'T0',
        bridgeId: 'bridge_0',
        available: 1e12,
        feeBps: 2,
        estimatedTimeSec: 60,
        reliability: 0.99,
        priceImpactBps: 1,
      },
      {
        id: 'b2' as RouteEdge['id'],
        fromChain: 'c1',
        toChain: 'c2',
        fromToken: 'T0',
        toToken: 'T0',
        bridgeId: 'bridge_1',
        available: 1e12,
        feeBps: 3,
        estimatedTimeSec: 90,
        reliability: 0.98,
        priceImpactBps: 2,
      },
    ],
  };

  bench('scoreRoute (2-hop)', () => {
    scoreRoute(samplePath, {
      weights: { cost: 0.35, speed: 0.2, reliability: 0.3, liquidity: 0.15 },
      normalization: 'minmax',
      costScalingExponent: 1.1,
    });
  });

  const cohort: Path[] = Array.from({ length: 16 }, (_, i) => ({
    ...samplePath,
    edges: samplePath.edges.map((e) => ({ ...e, feeBps: e.feeBps + i })),
  }));

  bench('rankRoutes (16 candidates)', () => {
    rankRoutes(cohort, {
      weights: { cost: 0.35, speed: 0.2, reliability: 0.3, liquidity: 0.15 },
      normalization: 'minmax',
      costScalingExponent: 1.1,
    });
  });
});

// ---------------------------------------------------------------------------
// Full engine round-trip — scales with graph width / hop count
// ---------------------------------------------------------------------------

describe('RoutingEngine.route (end-to-end)', () => {
  const engineNarrow = buildEngine(1, 3); // 1 bridge/hop, 3 nodes
  const engineWide = buildEngine(3, 4); // 3 bridges/hop, 4 nodes
  const engineLong = buildEngine(2, 6); // 2 bridges/hop, 6 nodes

  bench('route — narrow graph (1 bridge/hop, 2-hop target)', () => {
    engineNarrow.route(intent(3), { maxHops: 2 });
  });

  bench('route — wide graph (3 bridges/hop, 3-hop target)', () => {
    engineWide.route(intent(4), { maxHops: 3, topN: 5 });
  });

  bench('route — long graph (2 bridges/hop, 5-hop target, maxHops=4)', () => {
    engineLong.route(intent(6), { maxHops: 4, topN: 5 });
  });
});
