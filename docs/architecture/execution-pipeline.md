# Execution Pipeline

The execution pipeline is the five-stage flow that turns an `Intent` into a
settled route. Each stage has a single responsibility, a typed input, and a
typed output, and the only stages that touch chain state are the last two.
Everything upstream of execution is a pure function over immutable data.

```
   Intent
     │
     ▼
 ┌──────────┐    ┌──────────────┐    ┌─────────┐    ┌──────────┐    ┌───────────┐
 │ Discover │───►│   Simulate   │───►│  Score  │───►│ Execute  │───►│  Settle   │
 └──────────┘    └──────────────┘    └─────────┘    └──────────┘    └───────────┘
   graph            gas/slippage/     ranked         atomic hops     validator
   path search      failure model     candidates     + refund         consensus
```

This document describes each stage's input, output, and contract. The stages
are implemented across [`routing-engine`](../../packages/routing-engine),
[`graph`](../../packages/graph), [`scoring`](../../packages/scoring), and
[`execution`](../../packages/execution).

---

## 1. Discover

**Goal:** enumerate feasible paths from source to target within the intent's
hop budget.

| | |
|---|---|
| **Input** | `Intent` `{ fromChain, toChain, fromToken, toToken, amount, maxHops }` |
| **Output** | `PathSet` — a list of candidate paths, each a sequence of edges |
| **Package** | `@arc-route/graph`, driven by `@arc-route/routing-engine` |
| **Mutates chain state?** | No |

Discovery searches the liquidity graph for simple paths whose every edge has
capacity greater than or equal to the routed amount. It applies three
pruning rules — hop budget, capacity floor, asset adjacency — so the candidate
set is both feasible and bounded. Discovery does not estimate cost or risk; it
only asks _what is reachable_. See [execution-graph.md](./execution-graph.md).

If discovery returns an empty set, the pipeline halts with a
`NO_FEASIBLE_PATH` result and the user is told the intent cannot be served
under the given constraints.

---

## 2. Simulate

**Goal:** for each candidate path, estimate what would actually happen if it
were executed right now.

| | |
|---|---|
| **Input** | `PathSet` + current market state (RPC depth, gas oracles) |
| **Output** | `SimulationReport` per path: `outputAmount`, `gasEstimate`, `slippageBps`, `failureProbability`, per-hop breakdown |
| **Package** | simulation logic in `@arc-route/routing-engine`, consuming `@arc-route/graph` edge metadata |
| **Mutates chain state?** | No (read-only `eth_call`-style estimates) |

Simulation walks each path edge by edge, composing the output of one hop as the
input to the next. For every hop it estimates:

- **Gas** — the gas units and gas-price for the hop, in the source chain's
  unit and converted to USD.
- **Slippage** — the price impact of routing `amount` through the edge,
  modeled against the edge's depth curve rather than a point quote.
- **Failure probability** — a per-hop estimate derived from the edge's
  `reliability` history and current health signals.

The outputs compose multiplicatively along the path: a route's overall
`failureProbability` is `1 − Π(1 − p_i)` across hops, and its overall slippage
is the sum of per-hop impacts. Paths whose simulated `failureProbability`
exceeds a hard threshold are dropped here, before scoring — a path too brittle
to consider never reaches the ranking stage. See
[simulation-engine.md](../routing/simulation-engine.md).

---

## 3. Score

**Goal:** rank surviving simulated paths and select the best one.

| | |
|---|---|
| **Input** | list of `(path, SimulationReport)` pairs |
| **Output** | `Score` per path + the winning `ExecutionPlan` |
| **Package** | `@arc-route/scoring` |
| **Mutates chain state?** | No |

Scoring projects each path onto four axes — **cost**, **speed**,
**reliability**, and **liquidity** — and combines them into a single scalar
with reliability weighted highest. The winning path becomes the
`ExecutionPlan`, which carries the signed, simulated route forward. Critically,
an `ExecutionPlan` cannot be constructed without a passing `SimulationReport`,
so the type system enforces "no execution without simulation" at compile time.
See [route-scoring.md](../routing/route-scoring.md).

---

## 4. Execute

**Goal:** commit the selected route atomically.

| | |
|---|---|
| **Input** | `ExecutionPlan` + user signature |
| **Output** | `ExecutionResult` — `settled` or `refunded`, with receipts |
| **Package** | `@arc-route/execution` |
| **Mutates chain state?** | **Yes** |

Execution submits the plan's hops in dependency order. Because each hop was
simulated immediately before, the common case is that all hops succeed and the
route settles. If a hop reverts at execution time despite its simulation — the
expected failure mode is racing liquidity or a transient bridge issue — the
execution layer does not surface a partial result. Instead it **refunds at the
source**: the user's capital returns to the original `(fromChain, fromToken)`
and the route result is `refunded`, not `failed`. A route ID is carried
end-to-end so retries and re-submissions are idempotent. See
[failure-recovery.md](../routing/failure-recovery.md).

---

## 5. Settle

**Goal:** establish objective finality for the executed route.

| | |
|---|---|
| **Input** | `ExecutionResult` |
| **Output** | `Settlement` — validator-attested, final state |
| **Package** | settlement layer (external to this repo) |
| **Mutates chain state?** | Yes (attestations) |

After execution, the resulting state change is attested by the validator set.
A route is settled once a **supermajority** of validators sign the resulting
state. This gives the user a finality guarantee that does not depend on
trusting the solver that executed the route. Settlement is covered in detail in
[settlement.md](../security/settlement.md).

---

## Stage contracts at a glance

| Stage | Pure? | Input | Output | Halts on |
|-------|-------|-------|--------|----------|
| Discover | Yes | `Intent` | `PathSet` | No feasible path |
| Simulate | Yes (read-only) | `PathSet` | `SimulationReport[]` | All paths exceed failure threshold |
| Score | Yes | `Path + report` | `Score[]`, `ExecutionPlan` | — |
| Execute | No | `ExecutionPlan` + sig | `ExecutionResult` | Hop reverts → refund at source |
| Settle | No | `ExecutionResult` | `Settlement` | No supermajority → not final |

The pure/imperative split is deliberate. The first three stages are
deterministic and fully testable in isolation; the last two are the only
sources of non-determinism, and both are designed to fail safe — execute fails
_to a refund_, and settle fails _to non-finality_ rather than to a wrong state.
