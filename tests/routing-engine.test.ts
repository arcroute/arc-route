/**
 * Integration test for @arc-route/routing-engine — the full
 * intent -> candidates -> ranked -> result pipeline.
 *
 * This is a black-box test of the engine's public surface; it feeds a
 * RoutingIntent and asserts on the shape, ranking, and rejection semantics
 * of the RoutingResult.
 */
import { describe, expect, it } from 'vitest';
import type {
  RouteResult,
  RoutingIntent,
  RoutingOptions,
  RouteRejection,
  RouteStatus,
} from '@arc-route/types';
import { DefaultLiquidityProvider } from '@arc-route/shared';
import { RoutingEngine } from '@arc-route/routing-engine';

/**
 * Wire up an engine against the fixture liquidity. The provider is seeded
 * with the canonical ethereum -> optimism / arc corridor so every test in
 * this file shares a deterministic network topology.
 */
function makeEngine() {
  const liquidity = new DefaultLiquidityProvider();
  // ethereum <-> arc <-> optimism corridor (arc-bridge)
  liquidity.set('arc-bridge', 'ethereum', 'T0', 1_000_000_000_000n);
  liquidity.set('arc-bridge', 'arc', 'T0', 900_000_000_000n);
  liquidity.set('arc-bridge', 'optimism', 'T0', 800_000_000_000n);
  // ethereum -> optimism direct (cctp)
  liquidity.set('cctp', 'ethereum', 'T0', 750_000_000_000n);
  liquidity.set('cctp', 'optimism', 'T0', 600_000_000_000n);
  // ethereum -> polygon -> arbitrum -> base (slow path)
  liquidity.set('stargate', 'ethereum', 'T0', 180_000_000_000n);
  liquidity.set('stargate', 'polygon', 'T0', 90_000_000_000n);
  liquidity.set('layerzero', 'polygon', 'T0', 95_000_000_000n);
  liquidity.set('layerzero', 'arbitrum', 'T0', 80_000_000_000n);
  liquidity.set('hop', 'arbitrum', 'T0', 220_000_000_000n);
  liquidity.set('hop', 'base', 'T0', 100_000_000_000n);

  return new RoutingEngine({ liquidity });
}

function intent(overrides: Partial<RoutingIntent> = {}): RoutingIntent {
  return {
    sourceChain: 'ethereum',
    sourceToken: 'T0',
    destinationChain: 'optimism',
    destinationToken: 'T0',
    amount: 1_000_000_000n, // 1k USDC in atomic units
    sender: '0x0000000000000000000000000000000000000001',
    recipient: '0x0000000000000000000000000000000000000002',
    ...overrides,
  };
}

describe('RoutingEngine', () => {
  it('returns a single best route for a simple direct intent', () => {
    const engine = makeEngine();
    const result = engine.route(intent());

    expect(result.status).toBe('success' as RouteStatus);
    expect(result.routes.length).toBeGreaterThan(0);

    const best = result.bestRoute;
    expect(best).toBeDefined();
    expect(best?.sourceChain).toBe('ethereum');
    expect(best?.destinationChain).toBe('optimism');
    // The cheapest, fastest corridor in this topology is cctp direct.
    expect(best?.edges[0]?.bridgeId).toBe('cctp');
    expect(best?.score.total).toBeGreaterThan(0);
  });

  it('exposes ranked candidates sorted by total score descending', () => {
    const engine = makeEngine();
    const result: RouteResult = engine.route(intent(), { maxHops: 3 });

    const totals = result.routes.map((r) => r.score.total);
    for (let i = 1; i < totals.length; i++) {
      expect(totals[i]).toBeLessThanOrEqual(totals[i - 1]!);
    }
    expect(result.routes[0]?.score.total).toBe(result.bestRoute?.score.total);
  });

  it('includes rejected candidates with a reason', () => {
    const engine = makeEngine();
    const result = engine.route(
      // 1e12 exceeds every direct edge; only the arc two-hopper survives.
      intent({ amount: 900_000_000_000n }),
      { maxHops: 3 },
    );

    expect(result.rejections.length).toBeGreaterThan(0);
    const cctpRejection = result.rejections.find(
      (r: RouteRejection) => r.route.edges[0]?.bridgeId === 'cctp',
    );
    expect(cctpRejection).toBeDefined();
    expect(typeof cctpRejection?.reason).toBe('string');
  });

  it('falls back to a multi-hop route when the direct edge lacks liquidity', () => {
    const engine = makeEngine();
    const result = engine.route(
      // 800e9 exceeds cctp's 750e9 ethereum liquidity but arc-bridge can carry it.
      intent({ amount: 800_000_000_000n }),
      { maxHops: 3 },
    );

    expect(result.status).toBe('success');
    const best = result.bestRoute!;
    expect(best.edges.length).toBe(2);
    expect(best.edges[0]?.toChain).toBe('arc');
    expect(best.edges[1]?.toChain).toBe('optimism');
  });

  it('returns a no-route result when the corridor is empty', () => {
    const engine = makeEngine();
    const result = engine.route(
      intent({ destinationChain: 'nonexistent' }),
      { maxHops: 3 } satisfies RoutingOptions,
    );
    expect(result.status).toBe('no-route');
    expect(result.bestRoute).toBeUndefined();
    expect(result.routes).toEqual([]);
  });

  it('respects the maxHops option', () => {
    const engine = makeEngine();
    const result = engine.route(
      intent({ destinationChain: 'base' }),
      { maxHops: 2 }, // ethereum -> polygon -> arbitrum -> base needs 3 hops
    );
    expect(result.status).toBe('no-route');
  });

  it('respects the topN option by capping the number of returned candidates', () => {
    const engine = makeEngine();
    const result = engine.route(intent(), { maxHops: 3, topN: 1 });
    expect(result.routes.length).toBeLessThanOrEqual(1);
  });

  it('honours a bridge allowlist', () => {
    const engine = makeEngine();
    const result = engine.route(intent(), {
      maxHops: 3,
      bridgeAllowlist: ['arc-bridge'],
    } satisfies RoutingOptions);

    for (const r of result.routes) {
      expect(r.edges.every((e) => e.bridgeId === 'arc-bridge')).toBe(true);
    }
    expect(result.bestRoute?.edges.every((e) => e.bridgeId === 'arc-bridge')).toBe(true);
  });

  it('drops routes below the minimum score threshold', () => {
    const engine = makeEngine();
    const result = engine.route(intent(), {
      maxHops: 3,
      minScoreThreshold: 0.99, // artificially high to force filtering
    });
    // With such a strict threshold we expect either no routes, or that
    // everything returned clears the bar.
    for (const r of result.routes) {
      expect(r.score.total).toBeGreaterThanOrEqual(0.99);
    }
  });

  it('is deterministic: identical inputs yield identical best routes', () => {
    const engine = makeEngine();
    const a = engine.route(intent());
    const b = engine.route(intent());
    expect(a.bestRoute?.edges.map((e) => e.id)).toEqual(b.bestRoute?.edges.map((e) => e.id));
    expect(a.bestRoute?.score.total).toBe(b.bestRoute?.score.total);
  });
});
