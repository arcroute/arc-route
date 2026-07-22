# Architecture Overview

Arc Route is structured as three cooperating layers — **routing**, **solver**,
and **settlement** — that together turn a high-level intent into settled capital
on Arc. Each layer is a discrete concern with a well-defined input and output,
implemented as a package in the monorepo. This separation keeps reasoning local
and lets integrators adopt only the pieces they need.

```
                        ┌──────────────────────────────────────────────┐
   Intent ────────────► │  ROUTING LAYER                               │
   fromChain, toChain,  │  @arc-route/graph · @arc-route/routing-engine│
   amount, token        │  candidate paths over the liquidity graph    │
                        └───────────────────────┬──────────────────────┘
                                                │  candidate paths
                                                ▼
                        ┌──────────────────────────────────────────────┐
                        │  SOLVER LAYER                                │
                        │  @arc-route/scoring · @arc-route/execution   │
                        │  simulate · rank · commit · atomic hops      │
                        └───────────────────────┬──────────────────────┘
                                                │  best route, executed
                                                ▼
                        ┌──────────────────────────────────────────────┐
                        │  SETTLEMENT LAYER                            │
                        │  validator consensus · supermajority ·       │
                        │  finality guarantee                          │
                        └───────────────────────┬──────────────────────┘
                                                │
                                                ▼
                                      Capital on Arc
```

## The routing layer

The routing layer answers: _given an intent, what paths exist?_ It is purely a
graph problem. Chains, liquidity venues (DEXs, pools), and bridges are nodes;
executable transitions between them are edges carrying capacity, cost, latency,
and reliability metadata. The [`graph`](../../packages/graph) package builds and
queries this structure; the [`routing-engine`](../../packages/routing-engine)
package orchestrates discovery across it.

Routing produces **candidate paths**, not a single answer. The layer is
deliberately agnostic about which path is "best" — that decision belongs to the
solver, where simulation data exists. Keeping generation and selection separate
makes the engine easy to test (deterministic graph in, candidate set out) and
easy to extend with new venue or bridge types without touching scoring logic.

See [execution-graph.md](./execution-graph.md) for the node/edge model and
[execution-pipeline.md](./execution-pipeline.md) for the full stage flow.

## The solver layer

The solver layer answers: _of these paths, which one do we commit to, and how
do we execute it safely?_ It is where the protocol's value-safety guarantees
live.

1. **Simulate.** Every candidate path is simulated off-chain before any
   transaction is signed. Simulation estimates gas, models slippage against
   current depth, and assigns a failure probability per hop. See
   [simulation-engine.md](../routing/simulation-engine.md).
2. **Score.** The [`scoring`](../../packages/scoring) package ranks simulated
   paths along four axes — cost, speed, reliability, and liquidity depth — with
   reliability weighted highest. See
   [route-scoring.md](../routing/route-scoring.md).
3. **Execute.** The [`execution`](../../packages/execution) package commits the
   winning route atomically: all hops succeed, or none are surfaced as success
   and the user is refunded at the source. See
   [failure-recovery.md](../routing/failure-recovery.md).

The solver is the only layer permitted to mutate on-chain state. Routing and
scoring are pure functions over immutable data; their outputs can be cached,
replayed, and audited independently of execution.

## The settlement layer

Settlement answers: _is this execution final?_ After the solver executes a
route, the resulting state change is attested by a set of validators. A route
is considered settled once a **supermajority** of validators sign the resulting
state, giving the user an objective finality guarantee that does not depend on
trusting any single solver. Settlement and consensus are covered in
[settlement.md](../security/settlement.md).

## Data flow

A single request moves through the layers as a strictly typed object:

```
Intent
  └─► RouteRequest          (routing-engine normalizes + validates)
        └─► PathSet         (graph: candidate paths, hop-constrained)
              └─► SimulationReport   (per-path gas/slippage/failure est.)
                    └─► Score[]      (scoring: ranked, reliability-weighted)
                          └─► ExecutionPlan  (winning route, signed)
                                └─► Settlement   (validator-attested, final)
```

Each arrow is a pure transformation except the last two, which interact with
chain state. This makes the bulk of the protocol deterministic and testable:
given the same graph and the same `Intent`, routing and scoring return the same
ranking. Only execution and settlement carry non-determinism, and both are
designed to fail safe.

## The atomic execution model

Atomicity is the solver's central promise and the reason the layering exists.
A route is a sequence of dependent hops: the output asset of hop *i* is the
input asset of hop *i+1*. If any hop fails, the protocol must not leave the
user with an intermediate, illiquid position on a chain they never intended to
hold capital on.

Arc Route guarantees this by construction:

- **Pre-commitment simulation.** No hop is submitted without a passing
  simulation, so most failures are caught before they reach the chain.
- **Refund-at-source.** If a hop reverts at execution time despite simulation
  (e.g. racing liquidity), the execution layer unwinds by refunding the user in
  the original source asset. The user never receives a partial outcome.
- **Idempotent settlement.** A route identifier is carried end to end, so a
  retried or re-attested route settles exactly once.

This model is why reliability dominates the scoring weight: a path that is
cheap but reverts frequently is worse than one that costs slightly more and
settles reliably, because a revert costs the user gas, time, and trust.

## Design invariants

The architecture is governed by a small set of invariants that every change
must preserve:

- **Routing never mutates chain state.** Only the solver does.
- **No hop executes without a simulation.** Simulation is a precondition for
  scoring and execution.
- **Atomicity over partial success.** A route settles fully or is refunded.
- **Reliability is the dominant score axis.** Cost never outweighs it.
- **Settlement requires supermajority consensus.** Finality is objective.

These invariants are encoded in the type system where possible (e.g. an
`ExecutionPlan` cannot be constructed without a `SimulationReport`) and in the
test suite otherwise.
