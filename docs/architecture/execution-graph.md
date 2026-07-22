# Execution Graph

The execution graph is the data structure at the heart of Arc Route's routing
layer. It models the entire cross-chain liquidity surface — chains, venues,
pools, and bridges — as a single weighted directed graph. Path discovery,
hop constraints, and capacity reasoning all reduce to graph operations over
this structure.

The graph lives in [`@arc-route/graph`](../../packages/graph).

## The node/edge model

A **node** represents a _state_ of capital: a `(chain, asset)` pair. "1,000
USDC on Ethereum" and "1,000 USDC on Base" are different nodes, because moving
between them requires an edge with its own cost and risk. This state-based
framing is what lets the engine reason about routes generically: a hop is
always a transition from one node to another, regardless of whether it is a
swap, a bridge, or a deposit.

An **edge** represents an _executable transition_ between two nodes. Every
edge carries the metadata the solver needs to simulate and score it:

| Field | Meaning |
|-------|---------|
| `kind` | The transition type: `swap`, `bridge`, `deposit`, `withdraw`. |
| `capacity` | Maximum input the edge can absorb (available depth). |
| `cost` | Fixed + proportional cost to traverse (gas, fee, slippage basis). |
| `latencyMs` | Expected time to finalize the transition. |
| `reliability` | Historical success rate of the edge, in `[0, 1]`. |
| `venue` | The provider (DEX, bridge, protocol) backing the edge. |

```
            swap                        bridge
   (chain A, USDC) ───────────► (chain A, WETH) ─────────► (chain B, WETH)
        node                     edge                       node
```

Edges are directed: the reverse transition is a _different_ edge with its own
capacity and cost (bridges, in particular, are asymmetric). The graph stores
both, so routing from A→B and B→A produces genuinely different candidate sets.

## Liquidity as depth

The single most important edge property is **capacity**. Real liquidity is
fragmented across many venues and degrades as you consume it — a 1,000 USDC
swap gets a different price than a 1,000,000 USDC swap against the same pool.
Rather than collapse this into a single quote, the graph preserves depth
information so the simulation engine can model slippage against the actual
amount being routed. See
[liquidity-aggregation.md](../routing/liquidity-aggregation.md) for how
fragmented depth across venues is merged into the edges the engine sees.

## Path discovery

Given an `Intent` (source node, target node, amount), routing is a search for
all simple paths from source to target within a hop budget. The
[`routing-engine`](../../packages/routing-engine) package drives this over the
graph built by `@arc-route/graph`.

Discovery is **bounded and pruned**:

1. **Hop constraint.** An intent declares `maxHops` (typically 3–5). Paths
   exceeding it are rejected outright. This bounds the search — without it, the
   number of candidate paths grows factorially with graph density.
2. **Capacity pruning.** Any edge whose `capacity` is below the amount being
   routed is not traversable for this intent and is skipped. This prevents the
   engine from generating paths that are provably infeasible.
3. **Token-aware adjacency.** From a node, only edges whose input asset matches
   the node's asset are followed. The graph is effectively a set of
   asset-specific subgraphs joined by bridges and swaps.
4. **Cycle elimination.** Because routing searches simple paths, revisiting a
   node is forbidden. Arbitrage loops are not valid routes and are excluded by
   construction.

```
   (A, USDC) ──swap──► (A, WETH) ──bridge──► (B, WETH) ──swap──► (B, USDC) ──deposit──► (Arc, USDC)
        \_________________________ maxHops: 5 _________________________/
```

The output of discovery is a **`PathSet`**: a ranked-by-discovery-order list of
candidate paths, each a sequence of edges with the intent's amount flowing
through them. Discovery deliberately does not pick a winner — it enumerates
feasible options. Selection happens after simulation, where cost and risk can
be measured precisely.

## Hop constraints in practice

The hop budget is the user's primary lever over the latency/cost/reliability
tradeoff:

- **`maxHops: 1–2`** — direct or single-intermediary routes. Fastest, lowest
  gas, but may not exist for exotic pairs and cannot reach deep liquidity that
  requires a bridge hop.
- **`maxHops: 3–4`** — the default. Covers most cross-chain pairs through one
  swap + one bridge + one deposit. Balances reach against latency.
- **`maxHops: 5+`** — rare. Reaches thin liquidity via extra intermediary
  assets. Higher gas and more failure surface; the scoring layer must justify
  the extra hops with materially better output.

Because discovery is hop-bounded, increasing `maxHops` widens the candidate set
(and the work the solver must do) monotonically. The engine caps the absolute
number of candidates it will return regardless of `maxHops`, so an adversarial
or pathological graph cannot trigger unbounded work.

## Why a graph, not a router per pair

Treating routing as graph search, rather than a hand-written router per
source/destination pair, has three consequences that shape the whole protocol:

1. **New venues are cheap to add.** A new DEX, pool, or bridge is just a new
   set of edges. Discovery, simulation, and scoring need no changes.
2. **Multi-hop falls out for free.** A path with three hops is not a special
   case; it is one of many paths the search returns.
3. **Scoring is uniform.** Every candidate path is scored by the same function
   over the same edge metadata, so comparisons are apples-to-apples.

The tradeoff is that the graph must be kept fresh: capacity, reliability, and
cost drift as markets move and bridges degrade. The graph package exposes
update primitives that the bridge registry and liquidity ingestion feed into
on a continuous basis — see [bridge-selection.md](../bridges/bridge-selection.md).

## Summary

- Capital states are **nodes**; executable transitions are **edges** with
  capacity, cost, latency, and reliability.
- Routing is bounded, capacity-pruned simple-path search within a hop budget.
- Discovery enumerates feasible candidates; selection is deferred to the
  solver after simulation.
- Adding liquidity sources is purely additive to the graph.
