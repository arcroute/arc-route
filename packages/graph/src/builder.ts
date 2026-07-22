/**
 * @arc-route/graph/builder — Constructs a {@link RoutingGraph} from liquidity
 * snapshots and bridge topology.
 *
 * A `GraphBuilder` is mutable while being assembled; call {@link GraphBuilder.build}
 * to produce an immutable {@link RoutingGraph}. Liquidity can be refreshed on
 * an existing graph via {@link GraphBuilder.applyLiquidity}.
 */

import type {
  BridgeId,
  ChainId,
  GraphEdge,
  LiquidityInfo,
} from "@arc-route/types";
import { RoutingGraph } from "./index.js";

/** A bridge's static topology: the (chain, token) pairs it can move between. */
export interface BridgeLane {
  bridgeId: BridgeId;
  fromChain: ChainId;
  fromToken: string;
  toChain: ChainId;
  toToken: string;
}

/**
 * Builds a routing graph. Lanes describe *which* connections exist; liquidity
 * snapshots describe *how much* can flow. An edge only becomes traversable
 * once it has liquidity assigned (available > 0).
 */
export class GraphBuilder {
  private readonly lanes: BridgeLane[] = [];
  private readonly liquidity = new Map<string, LiquidityInfo>();
  /** whether to include lanes with zero reported liquidity */
  private includeZeroLiquidity = false;

  /** Registers a one-way bridge lane. Call once per direction. */
  addLane(lane: BridgeLane): this {
    this.lanes.push(lane);
    return this;
  }

  /** Registers several lanes at once. */
  addLanes(lanes: readonly BridgeLane[]): this {
    for (const lane of lanes) this.lanes.push(lane);
    return this;
  }

  /**
   * Records a liquidity snapshot for a (bridge, chain, token). The latest
   * snapshot wins if the same key is set twice.
   */
  setLiquidity(info: LiquidityInfo): this {
    this.liquidity.set(this.liqKey(info), info);
    return this;
  }

  /** Records several liquidity snapshots. */
  setLiquidityBatch(infos: readonly LiquidityInfo[]): this {
    for (const info of infos) this.liquidity.set(this.liqKey(info), info);
    return this;
  }

  /**
   * When true, edges with `available === 0n` are still added to the graph
   * (useful for visualization). Default false — routing only sees liquid edges.
   */
  withZeroLiquidityEdges(include: boolean): this {
    this.includeZeroLiquidity = include;
    return this;
  }

  /** Produces the routing graph from the current lanes + liquidity. */
  build(): RoutingGraph {
    const graph = new RoutingGraph();
    for (const lane of this.lanes) {
      const liquidity = this.liquidity.get(this.laneLiqKey(lane));
      if (!liquidity) continue;
      if (!this.includeZeroLiquidity && liquidity.available <= 0n) continue;

      const edge: GraphEdge = {
        bridgeId: lane.bridgeId,
        from: { chainId: lane.fromChain, token: lane.fromToken },
        to: { chainId: lane.toChain, token: lane.toToken },
        liquidity,
      };
      graph.addEdge(edge);
    }
    return graph;
  }

  /**
   * Re-applies the current liquidity snapshots onto `graph`, replacing the
   * liquidity on every edge whose (bridge, chain, token) matches a snapshot.
   * Useful for live refresh without rebuilding topology.
   */
  applyLiquidity(graph: RoutingGraph): void {
    for (const edge of graph.getEdges()) {
      const liq = this.liquidity.get(this.liqKey(edge.liquidity));
      if (liq) {
        edge.liquidity = liq;
      }
    }
  }

  private liqKey(info: LiquidityInfo): string {
    return `${info.bridgeId}:${info.chain}:${info.token}`;
  }

  private laneLiqKey(lane: BridgeLane): string {
    return `${lane.bridgeId}:${lane.fromChain}:${lane.fromToken}`;
  }
}

/**
 * Convenience: builds a graph from lanes + liquidity in one call.
 * @returns a fresh {@link RoutingGraph}
 */
export function buildGraph(
  lanes: readonly BridgeLane[],
  liquidity: readonly LiquidityInfo[],
  options?: { includeZeroLiquidity?: boolean },
): RoutingGraph {
  const builder = new GraphBuilder()
    .addLanes(lanes)
    .setLiquidityBatch(liquidity);
  if (options?.includeZeroLiquidity) builder.withZeroLiquidityEdges(true);
  return builder.build();
}

/** Re-exported for callers that import everything from the builder module. */
export type { Path } from "./index.js";
