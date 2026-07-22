# Roadmap

This document tracks Arc Route's development from foundation to a fully
expanded, multi-chain routing protocol. Phases are sequential: each builds on
the previous phase's stable surface. Dates are targets, not commitments, and
shift as the protocol and its integrations mature.

> Status reflects the repository at the time of writing. For the live state of
> each component, follow the linked issues and milestones.

## Status legend

| Badge | Meaning |
|-------|---------|
| ![complete](https://img.shields.io/badge/complete-2EA44F) | Shipped and stable. |
| ![in_progress](https://img.shields.io/badge/in_progress-FE9A00) | Actively under development on `main`. |
| ![planned](https://img.shields.io/badge/planned-9AA0A6) | Scoped; not yet started. |
| ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Researching feasibility; may change. |

---

## Phase 0 — Foundation

![complete](https://img.shields.io/badge/status-complete-2EA44F)

Establish the protocol's core: the type system, the liquidity graph, route
scoring, and the routing engine that composes them. No external execution yet —
this phase is about a correct, fast, well-tested reasoning layer.

| Component | Status | Description |
|-----------|--------|-------------|
| Core types & schemas | ![complete](https://img.shields.io/badge/complete-2EA44F) | `Intent`, `Route`, `Hop`, `ChainId`, bridge/scoring primitives in `@arc-route/types`. |
| Shared utilities | ![complete](https://img.shields.io/badge/complete-2EA44F) | Codecs, constants, and signer abstractions in `@arc-route/shared`. |
| Liquidity graph | ![complete](https://img.shields.io/badge/complete-2EA44F) | Node/edge model, adjacency, depth-weighted path discovery, hop constraints (`@arc-route/graph`). |
| Route scoring | ![complete](https://img.shields.io/badge/complete-2EA44F) | Cost / speed / reliability / liquidity weights with reliability dominant (`@arc-route/scoring`). |
| Routing engine | ![complete](https://img.shields.io/badge/complete-2EA44F) | Discover → Simulate → Score orchestration (`@arc-route/routing-engine`). |
| Toolchain | ![complete](https://img.shields.io/badge/complete-2EA44F) | pnpm + Turborepo + Biome + Vitest + Changesets. |

**Exit criteria:** The engine produces, simulates, and ranks valid routes over
a static liquidity graph with full unit and integration test coverage.

---

## Phase 1 — Genesis

![in_progress](https://img.shields.io/badge/status-in_progress-FE9A00)

Bring the foundation online: boot the validator set, seed initial liquidity,
harden the simulation engine against live data, and prove the atomic execution
and refund path end to end on testnets.

| Component | Status | Description |
|-----------|--------|-------------|
| Validator boot | ![in_progress](https://img.shields.io/badge/in_progress-FE9A00) | Stand up the validator set and consensus for settlement; supermajority finality. |
| Liquidity seeding | ![in_progress](https://img.shields.io/badge/in_progress-FE9A00) | Onboard first liquidity providers and ingest live depth into the graph. |
| Simulation hardening | ![in_progress](https://img.shields.io/badge/in_progress-FE9A00) | Calibrate gas estimation, slippage, and failure-probability models against live RPCs. |
| Atomic execution | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Multi-hop execution with rollback and refund-at-source on testnets. |
| Bridge registry v1 | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Health-monitored registry for the initial bridge set. |

**Exit criteria:** A full `Intent → Execution → Settlement` flow runs on
testnets with a live validator set, and failed routes are deterministically
refunded at source.

---

## Phase 2 — Routing Live

![planned](https://img.shields.io/badge/status-planned-9AA0A6)

Public mainnet execution. The SDK reaches general availability, the first
bridge integrations ship, and real capital moves through the protocol.

| Component | Status | Description |
|-----------|--------|-------------|
| Public mainnet execution | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Open routing and execution for the Phase-1 chain set. |
| SDK GA (`1.0`) | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Stable public API for `@arc-route/sdk` with SemVer guarantees. |
| Bridge integrations | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Hyperlane, LayerZero, deBridge, Wormhole, Circle CCTP adapters. |
| Route explorer (app) | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Public explorer for inspecting historical and live routes. |
| Operator dashboard (app) | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Validator/liquidity analytics and controls. |

**Exit criteria:** Production routes settle on mainnet through at least three
bridges, the SDK is stable, and the explorer/dashboard are publicly usable.

---

## Phase 3 — Expansion

![planned](https://img.shields.io/badge/status-planned-9AA0A6)

Scale out: more chains, more bridges, and richer multi-leg routing. Advanced
features that the graph/scoring foundation is already designed to support.

| Component | Status | Description |
|-----------|--------|-------------|
| Extended chain support | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Additional L1s/L2s beyond the Phase-2 set. |
| Additional bridges | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | More canonical bridges and native asset lanes. |
| Advanced multi-leg routing | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Split routes, parallel legs, and intent composition. |
| MEV-aware scoring | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Incorporate private-mempool and MEV considerations into reliability. |
| ROUTE token utility | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Staking, fee distribution, and governance hooks. See [tokenomics](./docs/tokenomics/overview.md). |

**Exit criteria:** Arc Route routes across a broad chain/bridge matrix with
non-trivial multi-leg paths, and the protocol's economic layer is live.

---

## How to influence the roadmap

- **Upvote** existing issues to signal demand.
- **Open a discussion** for new integrations (chains, bridges, features) so we
  can scope fit before implementation.
- **Contribute** — see [CONTRIBUTING.md](./CONTRIBUTING.md). High-quality
  bridge adapters and test coverage are especially welcome in Phases 2–3.

This roadmap is a living document and is updated as phases complete and
priorities evolve. For announcements, follow
[**@arcroutesol on X**](https://x.com/arcroutesol).
