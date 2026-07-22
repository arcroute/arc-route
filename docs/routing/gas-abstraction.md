# Gas Abstraction

Gas is the most common reason cross-chain routing feels broken to end users. A
route that looks cheap in a quote can quietly cost more than expected once gas
across multiple hops, on multiple chains, in multiple tokens is accounted for —
and worse, the user may not hold the native gas token on every chain their
capital touches. Arc Route absorbs gas into the route itself so the user never
has to reason about it.

This document covers the user experience and the implementation that delivers
it.

## The problem

A naive multi-hop route exposes gas as a series of separate, user-visible
costs and prerequisites:

- The user must hold native ETH (or the chain's gas token) on **every chain a
  hop executes on**, even if they only ever wanted to move a USDC balance.
- Gas estimates are quoted per hop and don't compose cleanly, so the total
  route cost shown to the user is an undercount or a guess.
- Gas price volatility between quote and execution means the user can be
  surprised by the final deduction.
- Refund paths inherit the same problem: if a route fails on chain C, the user
  may need gas on chain C to get their money back.

The net effect is that gas is a leaky abstraction that breaks the promise of a
single, all-inclusive route.

## The Arc Route model

Arc Route makes gas a **first-class component of the route**, not a separate
user concern. Concretely:

1. **One signature, one source asset.** The user signs a single transaction on
   their source chain. They pay for the entire route — every hop's gas, every
   bridge fee, every swap slippage — denominated in the source asset they
   started with. They never need to acquire or hold a gas token on any
   intermediate chain.

2. **Gas is modeled, not estimated loosely.** During
   [simulation](./simulation-engine.md), each hop's gas is estimated precisely
   (gas units × current gas price × token conversion) and folded into the
   route's total cost. The cost the user sees at quote time is the cost the
   route is scored against — there is no separate, hand-wavy "plus gas" line.

3. **Gas is pre-funded inside the route.** The execution layer provisions gas
   for downstream hops as part of the route's own flow, using small atomic
   swaps from the routed asset into the required native token at each hop. The
   user is never asked to top up gas anywhere.

4. **Refunds are gas-abstracted too.** If a route reverts and the execution
   layer refunds at source, the refund path is itself gas-abstracted: the user
   gets their capital back in the original source asset without needing gas on
   the chain where the failure occurred. See
   [failure-recovery.md](./failure-recovery.md).

## Implementation

Gas abstraction is implemented across three packages.

### Simulation estimates gas per hop

The simulation engine walks each candidate path and, for every hop, computes:

```
hopGasUsd = gasUnits(chain, hopKind)
          × gasPrice(chain)            // current, with EIP-1559 awareness
          × price(nativeToken(chain))  // → USD, for cross-chain comparability
```

These per-hop estimates are summed into the route's `gasEstimate`, which feeds
directly into the **cost** axis of the [scoring function](./route-scoring.md).
Because the estimate is part of the scored cost, two routes are compared on
their true all-in cost, gas included — not their pre-gas quote.

### Execution funds gas atomically

The [`execution`](../../packages/execution) package treats gas provisioning as
part of each hop rather than as a prerequisite the user meets. For a hop on
chain C requiring native token N:

- If the routed asset is already N, gas is paid directly from the flow.
- Otherwise, a small atomic swap from the routed asset into N is executed as
  the first step of the hop, sized to cover the hop's estimated gas plus a
  safety margin. This swap is itself simulated and included in the hop's cost.

Because this happens inside the atomic execution envelope, a failure to
provision gas rolls back with the rest of the hop — the user is never left
half-funded.

### Slippage on gas swaps is bounded

Gas-provisioning swaps are small but not zero-impact. To keep them from
introducing unbounded slippage, the execution layer enforces a tight
slippage tolerance on these internal swaps and treats a breach as a hop
failure (triggering refund-at-source), rather than silently accepting worse
execution. This keeps the gas abstraction honest: the cost the user was quoted
is the cost they pay, or the route fails safe.

## What the user sees

From the SDK consumer's perspective, gas is invisible except as a single line
in the route summary:

```ts
const route = await sdk.route({ /* intent */ });
console.log(route.summary);
// {
//   outputAmount: 997000000n,   // what arrives on Arc, in toToken units
//   estGasUsd: 3.42,            // all-in gas across every hop, in USD
//   estTimeSec: 38,
//   score: 0.91,
//   hops: 3,
// }
```

`estGasUsd` is the sum of every hop's gas, already converted to USD at
simulation time and already deducted from `outputAmount` where relevant. There
is no separate "you also need 0.004 ETH on Base" step. The user approves the
route or does not, based on a single number.

## Limits and honesty

Gas abstraction is powerful but not magical. It does not eliminate gas cost —
it makes it legible and prepaid. Two things are always true:

- **Gas is real and is charged.** It appears in `estGasUsd` and is part of the
  scored cost. A route with more hops or more expensive chains genuinely costs
  more, and that is reflected in its score.
- **Estimates can shift.** Gas prices move between simulation and execution.
  The execution layer carries a safety margin and, if realized gas exceeds the
  estimate beyond the margin, treats it as a failure condition rather than
  silently deducting more from the user. The user is never surprised by an
  overcharge; at worst the route refunds and is retried.

## Summary

- The user signs once and pays in the source asset; they never need gas tokens
  on intermediate chains.
- Gas is estimated precisely during simulation and folded into the route's
  scored cost, so routes compare on true all-in cost.
- Execution provisions downstream gas atomically inside the route; gas-swap
  slippage is bounded and failure-safe.
- Refunds are gas-abstracted too — a failed route returns capital to source
  without requiring gas on the failing chain.
- Gas abstraction makes cost legible, not free; it is always reflected in
  `estGasUsd` and the route score.
