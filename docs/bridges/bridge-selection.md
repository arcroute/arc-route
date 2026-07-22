# Bridge Selection

Bridges are the riskiest edges in any cross-chain route. They carry capital
across consensus boundaries, they fail in ways DEXs do not (pauses,
degradation, lane exhaustion), and their reliability varies over time. Arc
Route treats bridge selection as a first-class, health-aware concern rather
than a static mapping. This document covers the bridge registry, how health is
monitored, and how degradation steers routing away from unhealthy lanes.

## Bridges are edges, with extra weight

In the [execution graph](../architecture/execution-graph.md), every bridge
between two chains is an edge with the standard metadata — capacity, cost,
latency, reliability — plus bridge-specific fields like finality mode and lane
identifier. There is no single "the bridge" between chain A and chain B: each
integrated bridge is its own edge, and routing chooses among them (or avoids
them) based on the current state of that edge.

The implication is that bridge selection is not a separate code path. It is
graph routing, where the bridge edges' `reliability` and `capacity` are kept
fresh by the bridge registry. A bridge that degrades sees its edge reliability
fall, and the [scoring function](../routing/route-scoring.md) — which weights
reliability highest — naturally routes away from it without any special-case
logic.

## The bridge registry

The registry is the single source of truth for the bridges Arc Route
integrates with. For each bridge it tracks:

| Field | Meaning |
|-------|---------|
| `id` | Stable identifier for the bridge adapter. |
| `protocol` | The backing protocol (Hyperlane, LayerZero, deBridge, …). See [supported bridges](./supported-bridges.md). |
| `lanes` | The `(fromChain, toChain, asset)` tuples the bridge serves. |
| `capacity` | Current available depth per lane. |
| `costModel` | Fixed + proportional fee and gas assumptions. |
| `latencyProfile` | Expected time-to-finality per lane, per finality mode. |
| `health` | Live health state (see below). |
| `status` | `active` \| `degraded` \| `paused` \| `disabled`. |

Adapters read from the registry to construct graph edges, and write back
observed outcomes (success/failure, realized latency) so reliability statistics
stay current. The registry is the bridge between the off-chain health layer and
the routing layer.

## Health monitoring

A bridge's `health` is not a static property — it is a live signal computed
from continuous observation. The registry monitors, per lane:

- **Outcome rate** — recent successful-vs-failed message/transfer ratio. A
  spike in failures drops reliability immediately.
- **Latency** — observed time-to-finality against the bridge's profile.
  Sustained slowdowns indicate congestion or degraded operators.
- **Capacity utilization** — how full the lane is. A near-full lane has less
  headroom and is closer to throttling.
- **Upstream protocol signals** — known pauses, oracle outages, or validator
  issues reported by the bridge protocol itself.

These feed a composite health score that maps onto the edge's effective
`reliability`. The mapping is conservative on the downside: health degradation
reduces reliability faster than good health raises it, so the system reacts
quickly to trouble and recovers only with sustained good behavior. This bias is
deliberate and mirrors the scoring invariant that weak reliability is never
hidden.

## Degradation avoidance

Health-aware selection produces three behaviors that make routes robust to
bridge trouble:

1. **Soft avoidance.** A bridge whose reliability has dipped is still a
   candidate, but its lowered score means routing prefers healthier
   alternatives when they exist. The user is not exposed to a brittle lane just
   because it is marginally cheaper.
2. **Hard avoidance.** A bridge in `degraded` or worse health has its capacity
   tightened or its edge excluded outright for new routes until it recovers.
   The simulation engine treats an excluded bridge edge as unavailable, so no
   candidate path is built over it.
3. **Recovery.** A bridge that returns to good health has its restrictions
   lifted gradually as sustained good outcomes rebuild confidence — not all at
   once on a single good observation.

Because this all happens through edge metadata and the scoring function, there
is no "bridge picker" module to keep in sync with routing. The same path
discovery and scoring code that handles swaps handles bridges, and health
steers both.

## Selection criteria in practice

When multiple bridges serve the same lane, the effective choice emerges from
the interplay of four factors, in roughly this order of influence under default
[scoring weights](../routing/route-scoring.md):

1. **Reliability / health.** Dominant. An unhealthy bridge loses to a healthy
   one almost regardless of other factors.
2. **Capacity vs. amount.** A bridge whose lane is too shallow for the routed
   amount is not a candidate; depth headroom also feeds the liquidity axis.
3. **Cost.** Fees and gas, folded into the route's all-in cost.
4. **Latency.** Time-to-finality, contributing to the speed axis.

For a typical route, this resolves to "the healthiest bridge that has the
depth, at a fair price, in reasonable time" — which is exactly what a careful
operator would pick manually, automated and applied per route.

## Freshness and the staleness guard

Bridge health is perishable. The registry tags every health reading with a
timestamp, and the simulation engine treats a bridge edge whose health is past
its freshness window as _stale_ rather than _good_. A stale edge is either
refreshed before use or excluded, so routing never plans a path over a bridge
whose good health is merely unverified. This is the same staleness discipline
applied to [liquidity depth](../routing/liquidity-aggregation.md), extended to
bridges.

## Summary

- Each integrated bridge is an edge in the graph; there is no separate
  bridge-selection path.
- The bridge registry is the source of truth for lanes, capacity, cost,
  latency, and live health per bridge.
- Health is a live signal (outcomes, latency, utilization, upstream signals)
  that maps conservatively onto edge reliability.
- Degradation is avoided softly (lower score) and hard (exclusion), with
  gradual recovery — all through the scoring function, not special cases.
- Staleness guards ensure routing never plans over bridges whose good health
  is unverified.
