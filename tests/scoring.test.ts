/**
 * Unit tests for @arc-route/scoring — route scoring & ranking.
 *
 * Covers:
 *  - per-dimension scoring math (cost, speed, reliability, liquidity)
 *  - weighted total score
 *  - deterministic ranking order (highest total first)
 *  - config-driven weight overrides
 */
import { describe, expect, it } from 'vitest';
import type { Path, RouteEdge, ScoringConfig, ScoringWeights } from '@arc-route/types';
import { DefaultScorer, normalizeMinmax, rankRoutes, scoreRoute } from '@arc-route/scoring';

function edge(partial: Partial<RouteEdge>): RouteEdge {
  return {
    id: partial.id ?? 'e',
    fromChain: partial.fromChain ?? 'ethereum',
    toChain: partial.toChain ?? 'arc',
    fromToken: 'T0',
    toToken: 'T0',
    bridgeId: partial.bridgeId ?? 'arc-bridge',
    available: partial.available ?? 1_000_000_000n,
    feeBps: partial.feeBps ?? 5,
    estimatedTimeSec: partial.estimatedTimeSec ?? 60,
    reliability: partial.reliability ?? 0.99,
    priceImpactBps: partial.priceImpactBps ?? 0,
  };
}

function path(edges: RouteEdge[], amount = 1_000_000_000n): Path {
  return {
    sourceChain: edges[0]?.fromChain ?? 'ethereum',
    destinationChain: edges[edges.length - 1]?.toChain ?? 'arc',
    edges,
    amount,
  };
}

const DEFAULT_WEIGHTS: ScoringWeights = {
  cost: 0.35,
  speed: 0.2,
  reliability: 0.3,
  liquidity: 0.15,
};

const DEFAULT_CONFIG: ScoringConfig = {
  weights: DEFAULT_WEIGHTS,
  normalization: 'minmax',
  costScalingExponent: 1.1,
};

describe('scoring', () => {
  describe('normalizeMinmax', () => {
    it('maps values into the [0,1] range relative to the cohort', () => {
      const values = [10, 20, 30, 40, 50];
      const norm = normalizeMinmax(values);
      expect(norm[0]).toBeCloseTo(0, 10);
      expect(norm[4]).toBeCloseTo(1, 10);
      expect(norm[2]).toBeCloseTo(0.5, 10);
    });

    it('returns all-equal 1 when every value is identical (avoids divide-by-zero)', () => {
      const norm = normalizeMinmax([7, 7, 7]);
      expect(norm.every((v) => v === 1)).toBe(true);
    });
  });

  describe('scoreRoute', () => {
    it('scores a cheap, fast, reliable single-hop route near 1.0', () => {
      const p = path([
        edge({ id: 'a', feeBps: 1, estimatedTimeSec: 30, reliability: 1.0, priceImpactBps: 0, available: 1e12 }),
      ]);
      const scored = scoreRoute(p, DEFAULT_CONFIG);
      expect(scored.score.total).toBeGreaterThan(0.9);
      expect(scored.score.reliability).toBeCloseTo(1.0, 6);
    });

    it('reduces the total score as cost (fees + slippage) rises', () => {
      const cheap = scoreRoute(path([edge({ feeBps: 1, priceImpactBps: 0 })]), DEFAULT_CONFIG);
      const expensive = scoreRoute(path([edge({ feeBps: 30, priceImpactBps: 50 })]), DEFAULT_CONFIG);
      expect(cheap.score.total).toBeGreaterThan(expensive.score.total);
      expect(expensive.score.cost).toBeLessThan(cheap.score.cost);
    });

    it('reduces the total score as latency rises', () => {
      const fast = scoreRoute(path([edge({ estimatedTimeSec: 30 })]), DEFAULT_CONFIG);
      const slow = scoreRoute(path([edge({ estimatedTimeSec: 1800 })]), DEFAULT_CONFIG);
      expect(fast.score.speed).toBeGreaterThan(slow.score.speed);
      expect(fast.score.total).toBeGreaterThan(slow.score.total);
    });

    it('aggregates cost/latency/slippage across multi-hop routes', () => {
      const single = scoreRoute(
        path([edge({ id: 's', feeBps: 5, estimatedTimeSec: 120, priceImpactBps: 2 })]),
        DEFAULT_CONFIG,
      );
      const multi = scoreRoute(
        path([
          edge({ id: 'm1', feeBps: 5, estimatedTimeSec: 120, priceImpactBps: 2 }),
          edge({ id: 'm2', feeBps: 5, estimatedTimeSec: 120, priceImpactBps: 2 }),
        ]),
        DEFAULT_CONFIG,
      );
      expect(multi.score.cost).toBeLessThanOrEqual(single.score.cost);
      expect(multi.score.speed).toBeLessThanOrEqual(single.score.speed);
    });

    it('respects a custom weight configuration (cost-dominant)', () => {
      const costDominant: ScoringConfig = {
        weights: { cost: 0.95, speed: 0.02, reliability: 0.02, liquidity: 0.01 },
        normalization: 'minmax',
        costScalingExponent: 1.1,
      };
      const expensive = path([edge({ feeBps: 40, priceImpactBps: 60 })]);
      const scored = scoreRoute(expensive, costDominant);
      // With cost weight ~1, a very expensive route must score poorly overall.
      expect(scored.score.total).toBeLessThan(0.5);
    });
  });

  describe('rankRoutes', () => {
    it('returns routes sorted by total score descending', () => {
      const routes = [
        path([edge({ id: 'mid', feeBps: 20, estimatedTimeSec: 600, priceImpactBps: 20 })]),
        path([edge({ id: 'best', feeBps: 1, estimatedTimeSec: 30, priceImpactBps: 0 })]),
        path([edge({ id: 'worst', feeBps: 50, estimatedTimeSec: 1800, priceImpactBps: 60 })]),
      ];
      const ranked = rankRoutes(routes, DEFAULT_CONFIG);
      expect(ranked[0]?.edges[0]?.id).toBe('best');
      expect(ranked[ranked.length - 1]?.edges[0]?.id).toBe('worst');
    });

    it('produces a monotonically non-increasing total score sequence', () => {
      const routes = [
        path([edge({ id: 'a', feeBps: 10, estimatedTimeSec: 200, priceImpactBps: 5 })]),
        path([edge({ id: 'b', feeBps: 3, estimatedTimeSec: 60, priceImpactBps: 1 })]),
        path([edge({ id: 'c', feeBps: 25, estimatedTimeSec: 900, priceImpactBps: 30 })]),
        path([edge({ id: 'd', feeBps: 8, estimatedTimeSec: 300, priceImpactBps: 3 })]),
      ];
      const ranked = rankRoutes(routes, DEFAULT_CONFIG);
      for (let i = 1; i < ranked.length; i++) {
        expect(ranked[i]!.score.total).toBeLessThanOrEqual(ranked[i - 1]!.score.total);
      }
    });

    it('is stable for routes with identical scores (preserves input order)', () => {
      const identical = path([edge({ id: 'same', feeBps: 5, estimatedTimeSec: 120, priceImpactBps: 2 })]);
      const ranked = rankRoutes([identical, identical, identical], DEFAULT_CONFIG);
      expect(ranked.map((r) => r.edges[0]?.id)).toEqual(['same', 'same', 'same']);
    });
  });

  describe('DefaultScorer (class API)', () => {
    it('matches the functional scoreRoute output for the same config', () => {
      const scorer = new DefaultScorer(DEFAULT_CONFIG);
      const p = path([edge({ feeBps: 4, estimatedTimeSec: 90, priceImpactBps: 3 })]);
      const fnScore = scoreRoute(p, DEFAULT_CONFIG).score.total;
      const classScore = scorer.score(p).score.total;
      expect(classScore).toBeCloseTo(fnScore, 10);
    });

    it('can have its weights overridden at construction time', () => {
      const speedOnly: ScoringWeights = { cost: 0, speed: 1, reliability: 0, liquidity: 0 };
      const scorer = new DefaultScorer({ ...DEFAULT_CONFIG, weights: speedOnly });
      const fast = scorer.score(path([edge({ estimatedTimeSec: 30 })])).score.total;
      const slow = scorer.score(path([edge({ estimatedTimeSec: 1800 })])).score.total;
      expect(fast).toBeGreaterThan(slow);
    });
  });
});
