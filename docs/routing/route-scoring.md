# Route Scoring

Scoring is the stage that decides, among several simulated candidate paths,
which one the protocol commits to. It lives in
[`@arc-route/scoring`](../../packages/scoring). The design goal is simple to
state and subtle to implement: **pick the route most likely to settle reliably
for the user, not the one that looks cheapest in isolation.**

To do that, scoring projects every simulated path onto four axes and combines
them into a single comparable scalar, with reliability weighted highest.

## The four axes

Each axis is normalized to `[0, 1]` where `1` is best. Normalization is
performed against the current candidate set (the paths returned for this
intent), so scores are relative to what is actually available, not to some
global calibration that drifts.

| Axis | What it measures | Higher is better when… |
|------|------------------|------------------------|
| **Cost** | Total cost of the route: gas across all hops + fees + slippage, denominated in the source asset. | The route delivers more output for the same input. |
| **Speed** | Expected time to final settlement, summed across hop latencies. | The route settles faster. |
| **Reliability** | Probability the route settles without revert or refund, `Π(1 − p_i)` over per-hop failure probabilities. | The route is less likely to fail. |
| **Liquidity** | Headroom between the routed amount and the shallowest edge's capacity — how much slack the route has against racing liquidity. | The route is further from its depth limit. |

The first three are self-explanatory; **liquidity** deserves a note. A route
that consumes 99% of an edge's capacity is one racing transaction away from a
revert, even if its simulated slippage is currently fine. Liquidity headroom
penalizes routes that ride the edge of available depth, making the
reliability score more robust to real-world contention.

## The scoring function

The composite score is a weighted product that penalizes any single weak axis.
Using a product (rather than a sum) means a route cannot compensate for a
terrible reliability with excellent cost — a near-zero on any axis drags the
whole score down.

$$
\text{Score} = R^{\,w_R} \cdot C^{\,w_C} \cdot S^{\,w_S} \cdot L^{\,w_L}
$$

where $R, C, S, L \in [0,1]$ are the normalized reliability, cost, speed, and
liquidity terms, and the weights satisfy $w_R + w_C + w_S + w_L = 1$.

### Default weights

| Weight | Value | Rationale |
|--------|-------|-----------|
| $w_R$ (reliability) | **0.55** | Dominant. A route that reverts is worse than one that costs more, because a revert costs gas, time, and trust. |
| $w_C$ (cost) | 0.20 | Important, but never outweighs reliability. |
| $w_S$ (speed) | 0.15 | Matters for UX; secondary to not failing. |
| $w_L$ (liquidity) | 0.10 | A modifier that reinforces reliability against depth contention. |

Reliability is deliberately set above 50% so that **no combination of the other
three axes can override it**. Formally, because $w_C + w_S + w_L = 0.45 <
w_R = 0.55$, a path with materially worse reliability cannot beat a more
reliable one on cost/speed/liquidity alone. This is the single most important
property of the scoring function and it is enforced as an invariant in tests.

## Why reliability dominates

Consider two routes for the same intent:

- **Route A:** output 999.2 USDC, 92% reliability (cheap but brittle).
- **Route B:** output 997.0 USDC, 99.5% reliability (slightly less output,
  settles reliably).

A cost-only ranking picks A. But A's expected output, accounting for the
chance of revert (which costs gas and forces a retry or refund), is lower than
B's, and A degrades the user experience far more. With the default weights, B
scores higher — which is the behavior the protocol wants.

This reflects a deeper point: Arc Route routes **capital**, and the dominant
cost of moving capital is not the fee, it is the risk of it not arriving. A
revert is not free — it consumes gas, blocks the user's intent, and erodes
trust in the protocol. Pricing that risk into the score, explicitly and with a
weight that cannot be outvoted, is what makes routes behave well in practice.

## Failure-probability composition

Per-hop failure probabilities come from the
[simulation engine](./simulation-engine.md) and compose along the path:

$$
R = \prod_{i=1}^{n} (1 - p_i)
$$

so a route's reliability is the product of its hops' success probabilities.
This captures the intuitive fact that every additional hop multiplies the
chance of failure: two 95%-reliable hops in series yield ~90% reliability, not
95%. It is also why the hop budget matters — fewer hops means higher
compositional reliability, all else equal.

Paths whose $R$ falls below a hard floor (e.g. 0.80) are dropped during
simulation and never reach scoring at all. Scoring only ranks routes that are
already above the reliability bar.

## Normalization

Because scores are relative to the candidate set, normalization is recomputed
per intent. For each axis, the candidate paths' raw values are min-max scaled
into `[0, 1]`, with the direction chosen so that 1 is best (e.g. cost is
inverted: the cheapest path gets cost = 1). If all candidates tie on an axis,
that axis contributes uniformly and the weights effectively redistribute across
the others.

The consequence is that scoring is **self-calibrating**: it always picks the
best of what is actually available, even if the whole market is expensive or
slow on a given day. There is no global threshold to tune.

## Tuning and invariants

Weights are configurable per deployment, but two invariants are enforced and
tested:

1. **Reliability dominance:** $w_R > w_C + w_S + w_L$. The reliable path always
   wins ties against a brittle cheap path.
2. **Monotonicity:** if path X dominates path Y on every axis, X scores at
   least as high as Y. No pathological weight combination inverts an outright
   domination.

These invariants are encoded in the [`scoring`](../../packages/scoring) test
suite and must hold for any weight configuration a deployment ships with.

## Summary

- Four axes: cost, speed, reliability, liquidity — each normalized per intent.
- Composite score is a **weighted product**, so a weak axis cannot be hidden.
- **Reliability carries the majority weight and cannot be outvoted** by the
  other axes combined — this is the function's central invariant.
- A route that is slightly more expensive but reliably settles is preferred
  over a brittle cheap one, because the real cost of moving capital is the risk
  of it not arriving.
