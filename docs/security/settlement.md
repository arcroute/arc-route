# Settlement

Settlement is the protocol's finality layer. It is what separates "a solver
says this route completed" from "this route's outcome is objectively final."
After the [execution layer](../architecture/execution-pipeline.md#4-execute)
commits a route, the resulting state change must be attested by an independent
set of validators before it is treated as settled. This document describes that
process, the consensus rule, and the finality guarantee it provides.

## Why settlement exists

The execution layer is operated by solvers, and a solver is a trusted actor
only up to a point. Without an independent settlement layer, the user's only
recourse against a dishonest or faulty solver would be off-chain trust and
social reputation. Settlement removes that dependency: it establishes an
objective, validator-attested record of the route's outcome that does not
depend on trusting any single solver.

This is the same separation of concerns that runs through the whole
architecture — [routing and scoring are pure](../architecture/overview.md),
[execution is atomic](../routing/failure-recovery.md), and settlement is
authoritative. Each layer fails independently and safely.

## The validator set

A set of independent validators observes route executions and attests to their
outcomes. Validators are distinct from solvers: they do not execute routes,
they only observe and sign the resulting state. This separation is load-bearing
for the security model, because it means the actor attesting finality has no
incentive to misrepresent an execution it did not perform.

Each validator independently verifies that a route's execution produced the
claimed state change — capital left the source, arrived (or was refunded) at
the destination, and the atomicity invariant held — and signs an attestation
over that outcome.

## Supermajority consensus

A route is considered **settled** once a **supermajority** of the validator set
has signed the same attestation. Concretely, finality requires more than two
thirds of validators to agree:

$$
\text{settled} \iff \frac{\text{signers}}{\text{validators}} > \frac{2}{3}
$$

The choice of a two-thirds threshold is deliberate:

- It tolerates up to one third of validators being unavailable, faulty, or
  adversarial without blocking finality.
- It means no single solver can forge finality by colluding with a minority of
  validators — an attacker would need to corrupt a supermajority, a strictly
  harder and more expensive proposition.
- It bounds liveness: as long as more than two thirds of validators are
  honest and online, routes reach finality.

Below the threshold, a route is **provisional**, not final. The protocol never
reports a route as settled on the strength of a sub-threshold attestation.

## The finality guarantee

Once a route is settled, its outcome is treated as authoritative by the
protocol regardless of what any individual solver later claims. This covers
both terminal states:

- **Settled execution.** Capital arrived at the destination. The user can rely
  on this state; no solver can unwind or revise it.
- **Settled refund.** A route that refunded at source is attested as refunded,
  so the user's returned capital is authoritative — not merely one solver's
  word that it tried to refund.

Finality is therefore objective and symmetric: both success and refund become
trust-minimized once supermajority consensus is reached.

## Relationship to atomic execution

Settlement does not create atomicity — [execution](../routing/failure-recovery.md)
already guarantees that a route either settles or refunds. Settlement makes
that guarantee _verifiable_ and _final_. The two layers compose:

1. Execution produces an outcome (`settled` or `refunded`) atomically.
2. Validators observe and attest that outcome.
3. Supermajority consensus makes the outcome final and irreversible.

Because execution already refuses to expose intermediate-failure states,
validators are attesting a clean terminal outcome, never a messy partial one.
Settlement's job is to convert that terminal outcome into objective finality,
not to adjudicate half-finished routes.

## Liveness and the non-final case

A well-functioning route reaches settlement quickly once executed. But the
system must handle the case where consensus is slow or stalled:

- **Slow attestations.** If validators are slow to sign (network latency,
  brief unavailability), the route remains provisional longer. Capital is not
  at risk — execution's atomicity holds — but finality is delayed.
- **No supermajority reachable.** If a sustained supermajority cannot be
  achieved (large validator outage), the route stays provisional indefinitely
  rather than being reported as final on a weak basis. The protocol fails to
  _non-finality_, not to a wrong state.

Failing to non-finality is the safe failure mode: it prioritizes correctness
over speed. Users and integrators are always told the true state — provisional
or settled — and are never given a false finality signal.

## What settlement does and does not guarantee

| | Guaranteed | Not guaranteed |
|---|---|---|
| **Outcome** | The attested terminal state (settled or refunded) is final and cannot be revised by a solver. | — |
| **Atomicity** | Execution already enforces all-or-refund; settlement attests which occurred. | — |
| **Underlying chains/bridges** | — | Security of the chains and bridges themselves. A bridge exploit is outside Arc Route's control; settlement attests the route's execution, not the soundness of every dependency. |
| **Speed** | Finality is reached as fast as honest supermajority consensus allows. | A specific, hard latency bound under adversarial network conditions. |

The boundary matters: settlement makes the protocol's own execution
trust-minimized, but it cannot insure against failures of the chains and
bridges the protocol routes over. Those are dependencies, and their security is
the responsibility of their respective projects — see
[SECURITY.md](../../SECURITY.md#scope).

## Summary

- Settlement is an independent, validator-attested finality layer that does not
  trust the solver that executed the route.
- Validators observe route outcomes and sign attestations; a route is settled
  once a **supermajority (> 2/3)** agrees.
- The two-thirds threshold tolerates up to one-third faulty validators and
  makes forging finality require corrupting a supermajority.
- Both terminal states — successful execution and refund-at-source — become
  objective and final under consensus.
- The system fails to non-finality rather than to a wrong state when consensus
  is unavailable.
