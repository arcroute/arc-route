# Failure & Recovery

Arc Route's core user-facing guarantee is **atomicity**: a route either fully
settles, or the user is refunded at the source. There is no third state where
the user is left holding an intermediate asset on a chain they never intended
to use. This document covers how that guarantee is delivered — the rollback
model, refund-at-source, retry logic, and what "failed" actually means to the
user.

## Why atomicity is the contract

A route is a sequence of dependent hops: the output of hop *i* is the input to
hop *i+1*. If hop 3 of 5 fails, the user's capital is sitting in the asset hop
2 produced, on whatever chain hop 2 landed on. Without an atomicity guarantee,
that is the worst possible outcome — the user now holds an illiquid position
they did not ask for, on a chain they may not even have a wallet configured for,
and they have to manually unwind it.

The protocol refuses to expose that state. Either capital arrives at the
intended destination, or it returns to where it started. The user's mental model
is always one of two outcomes: **settled** or **refunded**.

## Defense in depth

Failures are handled at three layers, in order. Each layer catches what it can
so that fewer failures reach the expensive, on-chain rollback path.

### Layer 1 — Simulation gates (prevent)

Most failures never happen because they are caught at
[simulation](./simulation-engine.md), before any transaction is signed:

- Paths above the failure-probability threshold are dropped and never scored.
- Hops whose simulated slippage exceeds tolerance are filtered out.
- Stale or unhealthy edges are excluded from candidate paths.

A route that reaches execution has already passed a battery of feasibility
checks, so the common case is that execution succeeds on the first try.

### Layer 2 — Atomic execution envelope (contain)

When execution submits the route's hops, it does so inside an atomic envelope.
Each hop's success is a precondition for the next: if hop *i* reverts at
execution time despite its simulation — the expected cause is racing liquidity
or a transient bridge issue — the envelope stops. No subsequent hop is
attempted, because its input no longer exists.

The envelope's job at this point is not to retry the failing hop blindly. It is
to get the user's capital back to a known, safe state without exposing the
intermediate position.

### Layer 3 — Refund at source (recover)

This is the guarantee. When a route cannot complete, the execution layer
**refunds the user in their original source asset**, on their original source
chain. The capital that successfully passed through earlier hops is unwound
back to `(fromChain, fromToken)`.

Refund-at-source has three properties that make it the right default:

1. **Predictable for the user.** The refund is in exactly the asset and on
   exactly the chain they started with. They do not need gas on an
   intermediate chain, and they do not receive a token they have to figure out
   how to exit. See [gas-abstraction.md](./gas-abstraction.md) — the refund
   path is itself gas-abstracted.
2. **No intermediate exposure.** At no point does the user hold an asset they
   did not intend to hold. The "failed" intermediate state exists only
   transiently inside the execution envelope and is resolved before the user
   sees a result.
3. **Idempotent.** A route carries an identifier end to end. A refund for a
   given route is applied exactly once; retried settlement or duplicate
   attestations do not double-pay or double-refund.

To the user, the SDK surfaces this as a result status, not an error to debug:

```ts
const result = await sdk.execute(route);
console.log(result.status); // 'settled' | 'refunded'
```

A `refunded` result is a normal, expected outcome, not a thrown exception. The
user gets their capital back and can immediately retry or pick a different
route.

## What "failure" means and what it does not

It is worth being precise about which problems are the protocol's and which are
not.

| Event | Arc Route's response |
|-------|----------------------|
| Hop reverts due to racing liquidity | Refund at source. This is the canonical handled failure. |
| Bridge lane degrades mid-route | Hop treated as failed → refund at source. Bridge health feeds future [scoring](./route-scoring.md). |
| Gas exceeds estimate beyond margin | Treated as failure → refund at source, rather than overcharging the user. |
| Slippage exceeds user tolerance at execution | Hop reverts → refund at source. The tolerance is the user's hard guarantee. |
| Source chain congested / tx not included | Retried with backoff up to a limit, then surfaced as pending. No funds at risk; nothing has executed yet. |
| Underlying chain or bridge is exploited | Out of Arc Route's control. Settlement finality governs what is considered authoritative; see [settlement](../security/settlement.md). |

The protocol guarantees it will not _create_ a bad state for the user through
its own execution. It cannot insure against failures of the chains and bridges
it routes over — those are dependencies, and their security is reported to the
respective project.

## Retry logic

Retries are deliberately conservative. The execution layer distinguishes two
kinds of retryable situations:

- **Pre-execution retries.** If the source-chain transaction is not included
  (congestion, low priority fee), it is re-broadcast with an adjusted fee up to
  a bounded number of attempts. Nothing has executed yet, so there is no state
  to unwind — this is safe and automatic.
- **Fresh-route retries.** After a `refunded` result, the SDK can request a new
   route against the now-current graph. This is a fresh intent, not a blind
   retry of the same path — the failed hop's degradation is already reflected
   in edge reliability, so the new route will tend to avoid the same problem.
   Blindly retrying an identical route is not automatic policy, because a
   repeat failure wastes gas.

The invariant throughout: a retry never compounds state. Each attempt either
settles or refunds to the same known source state.

## Settlement interaction

A route is only "final" once [settlement](../security/settlement.md) attests
it. Before supermajority consensus, a route is provisional. This means:

- A `settled` execution result becomes truly final only with validator
  attestation.
- A `refunded` result is itself reflected in the attested state, so the user's
  source-asset return is authoritative, not just a promise from one solver.

Finality is therefore objective and does not depend on trusting the solver that
executed the route — only on the validator set's consensus.

## Summary

- A route either fully **settles** or is **refunded at source**. There is no
  exposed intermediate-failure state.
- Failures are handled in three layers: simulation gates prevent most, the
  atomic execution envelope contains the rest, and refund-at-source recovers.
- Refund-at-source returns capital in the original source asset, gas-abstracted,
  idempotent, and with no intermediate token exposure.
- A `refunded` result is a normal status, not an exception; the user can retry
  with a fresh route.
- Retries never compound state; finality is established by validator consensus,
  not by the solver.
