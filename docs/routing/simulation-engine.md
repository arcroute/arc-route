# Simulation Engine

Simulation is the stage that separates Arc Route from routers that quote first
and discover their problems at execution time. Before any hop is committed, the
simulation engine walks each candidate path and estimates, against current
market state, exactly what would happen: how much gas each hop costs, how much
slippage the routed amount incurs, and how likely each hop is to fail. Scoring
and execution both depend on these estimates — an `ExecutionPlan` cannot be
constructed without a passing simulation, so the type system enforces
"simulate before you commit."

This document covers what simulation estimates, how, and how the estimates
compose into the numbers the rest of the pipeline uses.

## What simulation produces

For every candidate path, simulation returns a `SimulationReport` containing:

| Field | Meaning |
|-------|---------|
| `outputAmount` | The amount of the target asset that would arrive, after all hops' costs and slippage. |
| `gasEstimate` | Total gas across all hops, in USD for cross-chain comparability. |
| `slippageBps` | Total price impact, in basis points, summed across hops. |
| `failureProbability` | Overall probability the route reverts, derived from per-hop estimates. |
| `perHop` | A breakdown: gas, slippage, and failure probability for each hop. |

These four aggregates are what [scoring](./route-scoring.md) consumes. The
per-hop breakdown is what the execution layer uses to provision gas and detect
weak links.

## The three estimators

### Gas estimation

For each hop, simulation computes gas against the chain and hop kind:

```
hopGasUsd = gasUnits(chain, hopKind)
          × gasPrice(chain)
          × price(nativeToken(chain))
```

- `gasUnits` is derived from the operation type (swap, bridge, deposit) and the
  specific venue/contract, using calibrated constants where exact tracing is
  unavailable.
- `gasPrice` is the current network price, EIP-1559-aware on supporting chains
  (base fee + priority fee), with a safety margin to absorb intra-block
  movement between simulation and execution.
- The USD conversion makes gas comparable across chains, so a route's total
  `gasEstimate` is a meaningful single number rather than a mix of gwei-units
  on different networks.

See [gas-abstraction.md](./gas-abstraction.md) for how this estimate is then
absorbed into the route's all-in cost and prepaid at execution.

### Slippage modeling

Slippage is the estimate most often done badly in routers, because the cheap
approach — take a small-amount spot quote and scale it linearly — hides the
slippage cliff that real amounts hit. Arc Route models slippage against the
edge's **depth curve**, not a point quote.

Each edge in the [liquidity graph](../architecture/execution-graph.md) carries
how its price impact scales with input amount (preserved through aggregation —
see [liquidity-aggregation.md](./liquidity-aggregation.md)). Given the routed
amount for that hop, simulation evaluates the curve to get the hop's price
impact in basis points, and the output amount leaving the hop becomes the
input to the next. Slippage is **compositional and amount-aware**: a 500k route
through a venue gets a genuinely different, larger slippage than a 1k route,
and that is reflected in `outputAmount` and `slippageBps` before the user
approves anything.

The execution layer separately enforces a maximum slippage tolerance per hop
(the user-facing `slippageBps` parameter on `execute()`). If realized slippage
at execution exceeds this, the hop reverts and the route refunds at source —
so the simulated estimate is a best-effort forecast, and the tolerance is the
hard guarantee that the user is never filled at an unacceptable price.

### Failure probability

Every hop is assigned a failure probability `p_i ∈ [0, 1]` from two inputs:

1. **Edge reliability history** — the edge's empirical success rate over a
   recent window (does this venue/bridge revert under load? has it degraded?).
2. **Current health signals** — for bridges, live health from the bridge
   registry; for venues, depth headroom and gas-price spikes that correlate
   with contention.

The route's overall reliability is the product of per-hop success
probabilities:

$$
R = \prod_{i=1}^{n} (1 - p_i)
$$

so `failureProbability = 1 − R`. This composition is why hop count matters:
each additional hop multiplies the chance of failure. A path whose
`failureProbability` exceeds a hard threshold is dropped at simulation and
never reaches scoring — brittle paths are filtered before they can be ranked.

## How simulation walks a path

Simulation is edge-by-edge, feeding each hop's output as the next hop's input:

```
amount_0 = intent.amount
for each edge e_i in path:
    gas_i      = estimateGas(e_i, amount_i)
    slip_i     = depthImpact(e_i, amount_i)        // basis points
    p_i        = failureProb(e_i, health(e_i))
    amount_{i+1} = apply(e_i, amount_i, slip_i)    // output → next input

gasEstimate         = Σ gas_i
slippageBps         = Σ slip_i
failureProbability  = 1 − Π (1 − p_i)
outputAmount        = amount_n
```

This is a pure function of the path, the graph's current edge metadata, and the
live market state (gas prices, depth, health). Given the same inputs it returns
the same report — which makes simulation deterministic, cacheable, and fully
unit-testable with a frozen graph fixture.

## Read-only and side-effect free

Simulation is strictly a read operation against chain state: it uses
`eth_call`-style estimates and oracle reads, never broadcasting a transaction.
This is what makes it cheap enough to run on every candidate path an intent
produces. The non-determinism of the protocol is confined to the
[execution](../architecture/execution-pipeline.md#4-execute) and
[settlement](../architecture/execution-pipeline.md#5-settle) stages; simulation
is reproducible given the same world.

## Freshness and confidence

Estimates are only as good as the data behind them. Two guards keep
simulation honest:

- **Edge freshness.** An edge past its staleness window is treated as
  unavailable, not as a stale quote. The engine will not simulate through
  depth it cannot trust.
- **Safety margins.** Gas estimates carry a margin to absorb movement between
  simulation and execution; if realized gas exceeds the estimate beyond the
  margin, execution treats it as a failure and refunds, rather than silently
  charging the user more.

These guards are the bridge between simulation's forecast and execution's
guarantee: simulation predicts, and execution enforces hard limits that
protect the user when the prediction is wrong.

## Summary

- Simulation runs on every candidate path before any commitment, producing
  `outputAmount`, `gasEstimate`, `slippageBps`, and `failureProbability`.
- Gas is estimated per hop, EIP-1559-aware, and converted to USD for
  comparability.
- Slippage is modeled against depth curves (amount-aware), not scaled spot
  quotes — so large routes get correct, larger slippage.
- Failure probability composes multiplicatively across hops; paths above a
  failure threshold are dropped before scoring.
- Simulation is a pure, read-only function: deterministic, cacheable, and
  testable, with staleness guards and safety margins translating its forecast
  into execution guarantees.
