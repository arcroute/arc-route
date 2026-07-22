/**
 * @arc-route/graph — The routing graph for cross-chain path discovery.
 *
 * A {@link RoutingGraph} is a directed multigraph whose nodes are
 * {@link GraphNode} (chain, token) pairs and whose edges are {@link GraphEdge}s
 * annotated with a bridge id and current {@link LiquidityInfo}.
 *
 * Path discovery is performed by a hop-limited depth-first search that avoids
 * revisiting nodes within a single path (no cycles), which keeps the result
 * set finite and gives the scorer a clean set of candidates to rank.
 */

import type { BridgeId, ChainId, GraphEdge, GraphNode, LiquidityInfo } from "@arc-route/types";
import { HARD_MAX_HOPS } from "@arc-route/shared";

/**
 * The serialized form of a discovered path: an ordered list of edges from a
 * source node to a destination node. Hops are in execution order.
 */
export type Path = readonly GraphEdge[];

/** Stable string key for a {@link GraphNode} (used internally & by callers). */
export function nodeKey(node: GraphNode): string {
  return `${node.chainId}:${node.token}`;
}

/**
 * A directed routing graph. Edges are keyed by their source node; multiple
 * bridges may connect the same pair of nodes, forming a multigraph.
 */
export class RoutingGraph {
  /** nodeKey -> outgoing edges */
  private readonly adjacency = new Map<string, GraphEdge[]>();
  /** nodeKey -> Set<nodeKey> for fast neighbor lookup */
  private readonly neighbors = new Map<string, Set<string>>();
  /** nodeKey -> node, to round-trip keys back to node objects */
  private readonly nodes = new Map<string, GraphNode>();
  private edgeCount = 0;

  /**
   * Adds a directed edge. Both endpoints are registered as nodes. Adding the
   * same `(from, to, bridge)` triple twice is a no-op.
   */
  addEdge(edge: GraphEdge): this {
    const fromK = nodeKey(edge.from);
    const toK = nodeKey(edge.to);

    this.nodes.set(fromK, edge.from);
    this.nodes.set(toK, edge.to);

    let outs = this.adjacency.get(fromK);
    if (!outs) {
      outs = [];
      this.adjacency.set(fromK, outs);
    }
    // Deduplicate identical bridge edges between the same node pair.
    const dup = outs.some(
      (e) => nodeKey(e.to) === toK && e.bridgeId === edge.bridgeId,
    );
    if (!dup) {
      outs.push(edge);
      this.edgeCount++;
    }

    let nbrs = this.neighbors.get(fromK);
    if (!nbrs) {
      nbrs = new Set();
      this.neighbors.set(fromK, nbrs);
    }
    nbrs.add(toK);

    return this;
  }

  /** Number of registered edges (post-dedup). */
  get size(): number {
    return this.edgeCount;
  }

  /** Number of registered nodes. */
  get nodeCount(): number {
    return this.nodes.size;
  }

  /** True when at least one edge has been added. */
  isEmpty(): boolean {
    return this.edgeCount === 0;
  }

  /** All registered nodes, in insertion order. */
  getNodes(): GraphNode[] {
    return [...this.nodes.values()];
  }

  /** All edges, in insertion order. */
  getEdges(): GraphEdge[] {
    const out: GraphEdge[] = [];
    for (const list of this.adjacency.values()) out.push(...list);
    return out;
  }

  /**
   * Returns the set of node keys reachable in one hop from `node`, or an empty
   * set if the node is unknown or has no outgoing edges.
   */
  getNeighborKeys(node: GraphNode): ReadonlySet<string> {
    return this.neighbors.get(nodeKey(node)) ?? new Set<string>();
  }

  /**
   * Returns all outgoing edges from `node`. Multiple bridges to the same
   * destination are returned as separate entries (the caller picks).
   */
  getOutgoingEdges(node: GraphNode): GraphEdge[] {
    return this.adjacency.get(nodeKey(node)) ?? [];
  }

  /**
   * Returns the current best (most liquid) edge directly connecting `from` to
   * `to`, or `undefined` if none exists. "Best" = highest `liquidity.available`.
   */
  getEdge(from: GraphNode, to: GraphNode): GraphEdge | undefined {
    const outs = this.adjacency.get(nodeKey(from));
    if (!outs) return undefined;
    const toK = nodeKey(to);
    let best: GraphEdge | undefined;
    for (const e of outs) {
      if (nodeKey(e.to) !== toK) continue;
      if (!best || e.liquidity.available > best.liquidity.available) best = e;
    }
    return best;
  }

  /** Current liquidity reported by `bridgeId` at `(chain, token)`, if any. */
  getLiquidity(bridgeId: BridgeId, chain: ChainId, token: string): LiquidityInfo | undefined {
    for (const edge of this.getEdges()) {
      if (
        edge.bridgeId === bridgeId &&
        edge.liquidity.chain === chain &&
        edge.liquidity.token === token
      ) {
        return edge.liquidity;
      }
    }
    return undefined;
  }

  /**
   * Finds all simple (cycle-free) paths from `source` to `destination` with at
   * most `maxHops` edges. The number of hops is capped at {@link HARD_MAX_HOPS}
   * to bound the search. Results are returned in DFS pre-order; callers should
   * hand the full set to the scorer rather than relying on a specific order.
   *
   * Performance note: with multigraphs the result set can grow quickly, so keep
   * `maxHops` small (the default config uses 3).
   */
  findPaths(source: GraphNode, destination: GraphNode, maxHops: number): Path[] {
    const limit = Math.min(Math.max(1, Math.floor(maxHops)), HARD_MAX_HOPS);
    const results: Path[] = [];
    const sourceKey = nodeKey(source);
    const destKey = nodeKey(destination);

    if (sourceKey === destKey) {
      // A zero-hop "path" is only meaningful if explicitly requested; we yield
      // the empty path so callers can detect source == destination.
      results.push([]);
      return results;
    }

    if (!this.nodes.has(sourceKey)) return results;

    const visited = new Set<string>([sourceKey]);
    const stack: GraphEdge[] = [];

    const dfs = (currentKey: string, depth: number): void => {
      if (depth >= limit) return;
      const outs = this.adjacency.get(currentKey);
      if (!outs) return;
      for (const edge of outs) {
        const nextKey = nodeKey(edge.to);
        if (visited.has(nextKey)) continue; // reject cycles
        stack.push(edge);
        visited.add(nextKey);

        if (nextKey === destKey) {
          results.push([...stack]);
        } else if (depth + 1 < limit) {
          dfs(nextKey, depth + 1);
        }

        stack.pop();
        visited.delete(nextKey);
      }
    };

    dfs(sourceKey, 0);
    return results;
  }

  /** Removes every edge and node. */
  clear(): void {
    this.adjacency.clear();
    this.neighbors.clear();
    this.nodes.clear();
    this.edgeCount = 0;
  }
}

export { GraphBuilder, buildGraph } from "./builder.js";
export type { BridgeLane } from "./builder.js";
