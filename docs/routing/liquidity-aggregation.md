# Liquidity Aggregation

Cross-chain liquidity is fragmented by construction. The same asset pair is
split across many DEXs and pools on one chain, and bridged depth is further
split across many bridges between any two chains. A router that queries one
venue at a time sees shallow depth and returns poor prices; a router that
ignores fragmentation returns routes that revert the moment real volume flows
through them. Arc Route solves this by **aggregating fragmented depth into a
single effective view** before routing ever runs.

## The fragmentation problem

Consider moving 500,000 USDC onto Arc. The depth required to do that well is
almost never in one place:

- On the source chain, USDC→WETH depth is split across Uniswap, Curve, Balancer,
  and a dozen smaller pools. No single pool absorbs 500k cleanly.
- Across chains, USDC bridges are split across CCTP lanes, LayerZero, deBridge,
  Wormhole, and Hyperlane — each with different capacity, speed, and cost.
- The "best" venue depends on amount: a 1k route and a 500k route should not
  use the same path, because the 500k route exhausts the shallow venue's depth
  and pays ruinous slippage.

A naive router that picks the venue with the best spot price for a tiny amount
and scales it up will, for large amounts, hit slippage cliffs it never
modeled. The result is either a bad price or a revert at execution.

## The aggregation solution

Arc Route does not route against individual venue quotes. It routes against a
**merged view** of depth that the [`graph`](../../packages/graph) package
constructs and maintains. Aggregation happens in two places.

### Within a chain: merging venue depth

For a given `(chain, assetA, assetB)` pair, the graph ingests depth curves
from every relevant venue — each DEX, each pool — and exposes them to the
router as a set of candidate edges. Aggregation here means the router sees
_all_ of them as options rather than a single pre-chosen venue, and the
[simulation engine](./simulation-engine.md) can model splitting or sequencing
across them when a single venue's depth is insufficient.

Crucially, depth is not collapsed to a point quote. Each edge carries its
**depth curve** — how price impact scales with amount — so simulation can
compute the real slippage for the exact amount being routed, not a
small-amount spot price extrapolated linearly. This is what lets a 500k route
and a 1k route get genuinely different, correct answers from the same graph.

### Across bridges: depth as edges

Bridges are handled the same way. Each bridge between two chains is an edge in
the graph with its own capacity, cost, latency, and reliability. There is no
single "the bridge" between chain A and chain B — there is a set of edges, and
routing picks among them (or composes across them) based on the routed amount
and the current health of each. See
[bridge-selection.md](../bridges/bridge-selection.md) for how bridge health
feeds into edge reliability.

## Depth merging

When multiple venues offer economically equivalent transitions (e.g. two
USDC→WETH pools on the same chain), the graph can represent them either as
parallel edges — kept distinct so the router can choose or split — or, where
it is safe to do so, as a single **merged edge** whose depth curve is the
combination of the underlying curves. Merging is valid when the venues are
truly interchangeable for routing purposes (same asset pair, same chain,
comparable reliability); it reduces graph size and search cost without losing
information.

The merge is conservative: a merged edge's capacity is the sum of capacities,
but its reliability is the _minimum_ of the constituents, so a single shaky
venue drags the merged edge's reliability down rather than being averaged
away. This preserves the scoring invariant that weak reliability is never
hidden by aggregation.

## Why amount-aware aggregation matters

The payoff of aggregation shows up most clearly at scale. Three regimes:

- **Small amounts** (well within any venue's depth): aggregation mainly adds
  optionality — the router can pick the cheapest venue. Price impact is
  negligible either way.
- **Medium amounts** (approaching a single venue's depth): aggregation lets the
  router split across venues or pick a deeper one, avoiding the slippage cliff
  that a single-venue router would hit.
- **Large amounts** (beyond any single venue): aggregation is what makes the
  route feasible at all. A single-venue router simply fails or reverts; the
  aggregated graph finds a path that distributes the flow across enough depth.

Because depth curves are preserved through aggregation, the simulation engine
can tell the router _in advance_ that a single-venue route would revert, and
the router can prefer a split or multi-hop alternative before any transaction
is signed.

## Keeping the view fresh

Aggregation is only as good as the data behind it. Depth drifts continuously
as markets move and as other traders consume liquidity, and bridge capacity
drifts as lanes fill and clear. The graph therefore exposes update primitives
that two continuous processes feed:

1. **Depth ingestion** polls/subscribes to venue depth and refreshes edge
   capacity and curves on a tight cadence.
2. **Bridge health monitoring** updates bridge edges' reliability and capacity
   from the bridge registry's health signals — see
   [bridge-selection.md](../bridges/bridge-selection.md).

Stale edges are not served as fresh. Every edge carries a freshness timestamp,
and the simulation engine treats edges past their staleness window as
unavailable for the current intent rather than routing against stale depth.
This is the mechanism that prevents the graph from returning a great-looking
route through liquidity that no longer exists.

## Summary

- Liquidity is fragmented within chains (many DEXs/pools) and across chains
  (many bridges); a single-venue router returns poor or reverting routes at
  scale.
- Arc Route aggregates depth into the graph as candidate edges, preserving
  each venue's depth curve so simulation can model amount-aware slippage.
- Where venues are interchangeable, edges can be merged conservatively: summed
  capacity, minimum reliability — so weak reliability is never averaged away.
- Amount-aware aggregation is what makes large routes feasible and what lets
  the engine reject infeasible single-venue routes _before_ execution.
- A continuous freshness layer keeps the aggregated view current; stale edges
  are excluded rather than routed against.
