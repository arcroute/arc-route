# Arc Route

> An intelligent routing protocol for moving capital onto Arc.

[![CI](https://github.com/arcroute/arc-route/actions/workflows/ci.yml/badge.svg)](https://github.com/arcroute/arc-route/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?logo=typescript&logoColor=white)](./tsconfig.json)
[![pnpm](https://img.shields.io/badge/pnpm-9-F69220?logo=pnpm&logoColor=white)](./package.json)
[![X](https://img.shields.io/badge/X-%40arcroutesol-000000?logo=x&logoColor=white)](https://x.com/arcroutesol)
[![Launch](https://img.shields.io/badge/$ROUTE-Pons_on_Robinhood_Chain-CCFF00?style=flat)](./docs/protocol/robinhood-chain.md)

Arc Route is a cross-chain routing engine that discovers, simulates, scores, and
atomically executes multi-hop paths for moving liquidity onto the Arc network.
It treats fragmented liquidity, gas overhead, and bridge risk as a single graph
problem and returns the best end-to-end route for any intent.

> **Launch** — `$ROUTE` launches on **[Robinhood Chain](./docs/protocol/robinhood-chain.md)**
> (chain ID `4663`) via the **[Pons](https://docs.ponsfamily.com/)** launchpad.
> The contract address is announced at launch. See
> [tokenomics](./docs/tokenomics/overview.md) for details.

---

## How it works

```
                        ┌─────────────────────────────────────────────┐
   User Intent ───────► │   ROUTING LAYER                             │
   (src, dst, amount)   │   discovery · graph search · path finding   │
                        └──────────────────────┬──────────────────────┘
                                               │ candidate paths
                                               ▼
                        ┌─────────────────────────────────────────────┐
                        │   SIMULATION & SCORING                      │
                        │   gas est. · slippage · reliability · cost  │
                        └──────────────────────┬──────────────────────┘
                                               │ best route
                                               ▼
                        ┌─────────────────────────────────────────────┐
                        │   EXECUTION LAYER                           │
                        │   atomic hops · rollback · refund-at-source │
                        └──────────────────────┬──────────────────────┘
                                               │ settled state
                                               ▼
                        ┌─────────────────────────────────────────────┐
                        │   SETTLEMENT                                │
                        │   validator consensus · supermajority       │
                        └─────────────────────────────────────────────┘
                                               │
                                               ▼
                                     Capital on Arc
```

The pipeline flows `Intent → Discovery → Simulation → Scoring → Execution → Settlement`,
with atomic guarantees at every hop.

---

## Features

- **Multi-hop routing** — Compose swaps, bridges, and deposits into a single path across N chains.
- **Gas abstraction** — Gas is absorbed into the route; the user signs one transaction and pays in the source asset.
- **Liquidity aggregation** — Fragmented depth across DEXs and bridges is merged into a single effective quote.
- **Atomic execution** — Routes execute all-or-nothing with automatic refund-at-source on failure.
- **Route scoring** — Every path is ranked on cost, speed, reliability, and liquidity; reliability dominates the weight.
- **Bridge aggregation** — A registry of monitored bridges (Hyperlane, LayerZero, deBridge, Wormhole, Circle CCTP) with health-aware selection.

---

## Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) `>= 20`
- [pnpm](https://pnpm.io/) `>= 9` (enabled via `corepack`)

### Install

```bash
git clone https://github.com/arcroute/arc-route.git
cd arc-route
pnpm install
pnpm build
```

### SDK usage

```ts
import { ArcRouteSDK } from '@arc-route/sdk';

const sdk = new ArcRouteSDK({
  network: 'mainnet',
  signer, // any EIP-1193 / viem / ethers signer
});

// 1. Request a route for an intent
const route = await sdk.route({
  fromChain: 1,          // Ethereum
  toChain: 8453,         // Base
  fromToken: '0xA0b8…',  // USDC
  toToken: 'USDC',       // Arc-native
  amount: 1_000n,        // 1,000 USDC (bigint)
  maxHops: 4,
});

// 2. Inspect the quote
console.log(route.summary);
// { outputAmount, estGasUsd, estTimeSec, score, hops }

// 3. Execute atomically
const result = await sdk.execute(route, { slippageBps: 50 });
console.log(result.status); // 'settled' | 'refunded'
```

---

## Repository layout

```
arc-route/
├── packages/
│   ├── types/            # Shared domain types & schema definitions
│   ├── shared/           # Cross-package utilities, constants, codecs
│   ├── graph/            # Liquidity graph: nodes, edges, path discovery
│   ├── scoring/          # Route scoring (cost, speed, reliability, liquidity)
│   ├── routing-engine/   # Orchestration: discovery → simulate → score
│   ├── execution/        # Atomic execution, rollback, refund-at-source
│   ├── client/           # Transport client for the Arc Route API
│   └── sdk/              # Consumer-facing TypeScript SDK
├── apps/
│   ├── dashboard/        # Operator & analytics dashboard
│   ├── explorer/         # Public route explorer
│   └── simulator/        # Route simulation playground
├── docs/                 # Architecture & protocol documentation
├── examples/             # SDK usage examples
├── benchmarks/           # Performance benchmarks
├── scripts/              # Operational & release scripts
└── tests/                # Cross-package integration tests
```

Each package is published under the `@arc-route/*` npm scope and built with
`tsup`/`tsc` through [Turborepo](https://turbo.build/).

---

## Design philosophy

- **Routing is a graph problem.** Chains, pools, and bridges are nodes and edges with weights, not special cases. The engine reasons about paths generically.
- **Simulate before you commit.** No hop is executed without a prior off-chain simulation covering gas, slippage, and failure probability.
- **Atomicity is non-negotiable.** A route either fully settles or the user is refunded at the source. Partial execution is never surfaced as success.
- **Reliability beats cheapest price.** Scoring weights reliability above raw cost so a marginally cheaper but brittle path never wins.
- **Gas is a route concern, not a user concern.** The user signs one transaction; gas across hops is absorbed, modeled, and paid inside the route.
- **Composable, not monolithic.** The graph, scoring, routing, and execution packages each stand alone so integrators can adopt only what they need.

---

## Roadmap

| Phase | Name | Status | Focus |
|-------|------|--------|-------|
| 0 | Foundation | ![complete](https://img.shields.io/badge/complete-2EA44F) | Core types, liquidity graph, route scoring |
| 1 | Genesis | ![in_progress](https://img.shields.io/badge/in_progress-FE9A00) | Validator boot, liquidity seeding, simulation hardening |
| 2 | Routing Live | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Public execution, SDK GA, bridge integrations |
| 3 | Expansion | ![planned](https://img.shields.io/badge/planned-9AA0A6) | More chains, more bridges, advanced multi-leg routing |

See [ROADMAP.md](./ROADMAP.md) for the full breakdown.

---

## Documentation

| Area | Document |
|------|----------|
| Architecture | [overview](./docs/architecture/overview.md), [execution graph](./docs/architecture/execution-graph.md), [execution pipeline](./docs/architecture/execution-pipeline.md) |
| Routing | [route scoring](./docs/routing/route-scoring.md), [gas abstraction](./docs/routing/gas-abstraction.md), [liquidity aggregation](./docs/routing/liquidity-aggregation.md), [simulation engine](./docs/routing/simulation-engine.md), [failure & recovery](./docs/routing/failure-recovery.md) |
| Bridges | [bridge selection](./docs/bridges/bridge-selection.md), [supported bridges](./docs/bridges/supported-bridges.md) |
| Security | [settlement](./docs/security/settlement.md) |
| Protocol | [supported chains](./docs/protocol/supported-chains.md), [Robinhood Chain & Pons launch](./docs/protocol/robinhood-chain.md), [future integrations](./docs/protocol/future-integrations.md) |
| Tokenomics | [ROUTE overview](./docs/tokenomics/overview.md) |
| API | [SDK reference](./docs/api/sdk-reference.md) |

---

## Contributing

Arc Route is built in the open and contributions are welcome. We use a pnpm +
Turborepo + Biome + Changesets workflow with conventional commits.

```bash
pnpm install
pnpm build
pnpm test
```

Before opening a PR, run `pnpm lint` and `pnpm typecheck`, add a changeset for
any user-facing change, and ensure the test suite passes. See
[CONTRIBUTING.md](./CONTRIBUTING.md) for the full guide, and
[CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md) for community standards.

---

## Security

The protocol handles value transfer and is held to a high security bar. Please
**do not** open public issues for vulnerabilities. See
[SECURITY.md](./SECURITY.md) for responsible disclosure, scope, and our
response timeline. Settlement and validator consensus are documented in
[docs/security/settlement.md](./docs/security/settlement.md).

---

## License

[MIT](./LICENSE) © 2026 Arc Route

---

## Links

- **Documentation:** [`docs/`](./docs)
- **X / Twitter:** [https://x.com/arcroutesol](https://x.com/arcroutesol)
- **Issues:** [GitHub Issues](https://github.com/arcroute/arc-route/issues)
- **Discussions:** [GitHub Discussions](https://github.com/arcroute/arc-route/discussions)
