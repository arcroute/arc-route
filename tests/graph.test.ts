/**
 * Unit tests for @arc-route/graph — the routing graph primitives.
 *
 * Covers:
 *  - edge add/remove + idempotency
 *  - adjacency lookups
 *  - liquidity availability filtering
 *  - path finding with hop limits (BFS) and no-path conditions
 *
 * These tests target the in-memory graph only; scoring and orchestration
 * are exercised by the sibling `scoring.test.ts` and `routing-engine.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import type { EdgeId, Path, RouteEdge } from '@arc-route/types';
import { RoutingGraph } from '@arc-route/graph';

/**
 * Build a small but representative graph used across the test suite.
 *
 * Topology (token T0 on every chain to keep the model token-homogeneous):
 *
 *   ethereum --arc-bridge--> arc --arc-bridge--> optimism
 *      |                                          ^
 *      +----------- cctp -------------------------+
 *      |
 *      +-- stargate --> polygon --layerzero--> arbitrum --hop--> base
 */
function buildGraph(): RoutingGraph {
  const g = new RoutingGraph();
  const edge = (id: string, from: string, to: string, bridgeId: string, available: bigint): RouteEdge => ({
    id: id as EdgeId,
    fromChain: from,
    toChain: to,
    fromToken: 'T0',
    toToken: 'T0',
    bridgeId,
    available,
    feeBps: 5,
    estimatedTimeSec: 120,
    reliability: 0.99,
    priceImpactBps: 0,
  });

  g.addEdge(edge('e_eth_arc', 'ethereum', 'arc', 'arc-bridge', 1_000_000_000_000n));
  g.addEdge(edge('e_arc_opt', 'arc', 'optimism', 'arc-bridge', 900_000_000_000n));
  g.addEdge(edge('e_eth_opt', 'ethereum', 'optimism', 'cctp', 750_000_000_000n));
  g.addEdge(edge('e_eth_poly', 'ethereum', 'polygon', 'stargate', 180_000_000_000n));
  g.addEdge(edge('e_poly_arb', 'polygon', 'arbitrum', 'layerzero', 95_000_000_000n));
  g.addEdge(edge('e_arb_base', 'arbitrum', 'base', 'hop', 220_000_000_000n));
  return g;
}

describe('RoutingGraph', () => {
  describe('edge management', () => {
    it('adds edges and exposes them via adjacency', () => {
      const g = buildGraph();
      expect(g.size()).toBe(6);

      const ethOut = g.outgoing('ethereum');
      expect(ethOut.map((e) => e.toChain).sort()).toEqual(['arc', 'optimism', 'polygon']);
    });

    it('deduplicates edges with the same id (idempotent add)', () => {
      const g = new RoutingGraph();
      const e: RouteEdge = {
        id: 'dup' as EdgeId,
        fromChain: 'ethereum',
        toChain: 'arc',
        fromToken: 'T0',
        toToken: 'T0',
        bridgeId: 'arc-bridge',
        available: 100n,
        feeBps: 1,
        estimatedTimeSec: 10,
        reliability: 1,
        priceImpactBps: 0,
      };
      g.addEdge(e);
      g.addEdge(e);
      expect(g.size()).toBe(1);
      expect(g.hasEdge('dup')).toBe(true);
    });

    it('removes an edge and updates adjacency', () => {
      const g = buildGraph();
      expect(g.removeEdge('e_eth_opt')).toBe(true);
      expect(g.hasEdge('e_eth_opt')).toBe(false);
      expect(g.size()).toBe(5);
      // ethereum should no longer route directly to optimism
      expect(g.outgoing('ethereum').some((e) => e.toChain === 'optimism')).toBe(false);
    });

    it('returns false when removing an unknown edge', () => {
      const g = buildGraph();
      expect(g.removeEdge('does-not-exist')).toBe(false);
    });
  });

  describe('liquidity availability', () => {
    it('filters edges that cannot cover the requested amount', () => {
      const g = buildGraph();
      const reachable = g.outgoing('ethereum', { minAvailable: 800_000_000_000n });
      // arc-bridge (1e12) and cctp (7.5e11) qualify; stargate (1.8e11) does not
      expect(reachable.map((e) => e.toChain).sort()).toEqual(['arc', 'optimism']);
    });

    it('getLiquidity reports the stored availability for a chain/bridge pair', () => {
      const g = buildGraph();
      expect(g.getLiquidity('arc', 'arc-bridge')).toBe(900_000_000_000n);
    });

    it('getLiquidity returns 0n for an unknown chain/bridge', () => {
      const g = buildGraph();
      expect(g.getLiquidity('nope', 'nope')).toBe(0n);
    });
  });

  describe('path finding', () => {
    it('finds a direct 1-hop path', () => {
      const g = buildGraph();
      const paths = g.findPaths('ethereum', 'optimism', { maxHops: 3 });
      const direct = paths.find((p) => p.edges.length === 1);
      expect(direct).toBeDefined();
      expect(direct?.edges[0]?.bridgeId).toBe('cctp');
    });

    it('finds a 2-hop path when the direct edge is filtered out by liquidity', () => {
      const g = buildGraph();
      // Request more than cctp (7.5e11) but within arc-bridge capacity.
      const paths = g.findPaths('ethereum', 'optimism', {
        maxHops: 3,
        amount: 800_000_000_000n,
      });
      // The direct cctp edge is now liquidity-insufficient; we should still
      // discover the ethereum -> arc -> optimism two-hopper.
      const twoHop = paths.find((p) => p.edges.length === 2);
      expect(twoHop).toBeDefined();
      expect(twoHop?.edges.map((e) => e.toChain)).toEqual(['arc', 'optimism']);
    });

    it('respects the hop limit', () => {
      const g = buildGraph();
      const shallow = g.findPaths('ethereum', 'base', { maxHops: 2 });
      // ethereum -> polygon -> arbitrum -> base needs 3 hops, so none at <=2
      expect(shallow.every((p) => p.edges.length <= 2)).toBe(true);
      expect(shallow.find((p) => p.edges.length === 3)).toBeUndefined();

      const deep = g.findPaths('ethereum', 'base', { maxHops: 3 });
      expect(deep.some((p) => p.edges.length === 3)).toBe(true);
    });

    it('returns a typed Path with the correct edge sequence', () => {
      const g = buildGraph();
      const [first] = g.findPaths('ethereum', 'optimism', { maxHops: 1 });
      const path: Path = first!;
      expect(path.sourceChain).toBe('ethereum');
      expect(path.destinationChain).toBe('optimism');
      expect(path.edges[0]?.fromChain).toBe('ethereum');
      expect(path.edges[path.edges.length - 1]?.toChain).toBe('optimism');
    });

    it('returns an empty array when source and destination are disconnected', () => {
      const g = new RoutingGraph();
      g.addEdge({
        id: 'iso' as EdgeId,
        fromChain: 'a',
        toChain: 'b',
        fromToken: 'T0',
        toToken: 'T0',
        bridgeId: 'arc-bridge',
        available: 1n,
        feeBps: 0,
        estimatedTimeSec: 1,
        reliability: 1,
        priceImpactBps: 0,
      });
      expect(g.findPaths('a', 'z', { maxHops: 5 })).toEqual([]);
    });

    it('returns an empty array for a self route (source == destination)', () => {
      const g = buildGraph();
      expect(g.findPaths('ethereum', 'ethereum', { maxHops: 3 })).toEqual([]);
    });

    it('honours a bridge allowlist', () => {
      const g = buildGraph();
      const paths = g.findPaths('ethereum', 'optimism', {
        maxHops: 3,
        bridgeAllowlist: ['arc-bridge'],
      });
      // Only the two-hopper via arc remains; the direct cctp edge is excluded.
      expect(paths.every((p) => p.edges.every((e) => e.bridgeId === 'arc-bridge'))).toBe(true);
    });
  });
});
