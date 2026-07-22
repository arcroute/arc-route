# Future Integrations

This document tracks the chains and bridges Arc Route is evaluating beyond the
[currently supported set](./supported-chains.md). Everything here is
**prospective**: listed because it fits the protocol's direction, but subject
to the integration-readiness criteria (bridge coverage, liquidity ingestion,
gas estimation, health monitoring) described in
[supported-chains.md](./supported-chains.md).

Items marked _exploring_ are still being researched and may change or be
dropped; items marked _planned_ are scoped for a future phase.

## Chains under consideration

| Chain | Category | Status | Rationale |
|-------|----------|--------|-----------|
| Avalanche (43114) | EVM L1 | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Strong stablecoin depth; CCTP + Wormhole lanes available. |
| Blast (81457) | EVM L2 | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Growing DEX surface; native yield primitives. |
| Mode (34443) | OP-Stack L2 | ![planned](https://img.shields.io/badge/planned-9AA0A6) | OP-Stack lineage eases adapter reuse. |
| zkSync Era (324) | ZK L2 | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Different proving model; gas estimation needs validation. |
| Scroll (534352) | ZK L2 | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | EVM-equivalent; bridge coverage under review. |
| Linea (59144) | ZK L2 | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Growing liquidity; CCTP lane available. |
| Mantle (5000) | Modular L2 | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Distinct data-availability model. |
| Solana | Non-EVM L1 | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | High throughput; requires non-EVM adapter and bridge model. |
| Sui / Aptos | Non-EVM L1 (Move) | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Move-based; would extend routing beyond EVM assumptions. |
| Bitcoin (via wrappers/bridges) | Non-EVM L1 | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Custodial/wrapped paths only; evaluating trust model. |

## Bridges under consideration

These bridges are candidates to join the
[active bridge set](../bridges/supported-bridges.md). Each must expose the
health, capacity, and finality signals the [selection layer](../bridges/bridge-selection.md)
requires.

| Bridge | Model | Status | Rationale |
|--------|-------|--------|-----------|
| Across | Optimistic bridge | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Mature, fast fills for EVM pairs; good relayer health signals. |
| Stargate | LayerZero-powered OFT bridge | ![planned](https://img.shields.io/badge/planned-9AA0A6) | Composable with existing LayerZero integration. |
| Hop | Bonded-AMM rollup bridge | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Strong L2↔L1 UX; evaluating current liquidity levels. |
| Synapse | AMM + bridge | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Wide chain matrix; capacity monitoring TBD. |
| CCIP (Chainlink) | DON-attested messaging | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Strong security model; integration complexity under review. |
| Axelar | Gateway + delegator bridge | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Supports non-EVM reach (Cosmos ecosystem). |
| Nitro (Across) | Optimistic settlement | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Higher-throughput variant; evaluating. |

## Selection criteria for new integrations

A chain or bridge moves from this list into the supported set only when it
satisfies the protocol's integration bar. The criteria, in priority order:

1. **Observable health.** The integration must expose signals (outcome rate,
   latency, capacity, upstream status) that the bridge registry can consume.
   Without health observability, a bridge cannot be scored reliably and will
   not be activated.
2. **Bridge coverage.** A new chain needs at least one healthy lane to the
   active set; a new bridge needs lanes that add genuine capacity or reach, not
   redundant depth.
3. **Liquidity depth.** There must be enough routable depth that the
   [simulation engine](../routing/simulation-engine.md) can model slippage
   accurately rather than returning routes that revert at execution.
4. **Gas estimation fidelity.** Gas units and price must be reliably
   observable so simulation's cost estimate is honest.
5. **Demand.** Integrations are prioritized by user and integrator demand,
   tracked through GitHub issues and discussions.

## How to propose an integration

Integrations are driven by real demand. To propose a chain or bridge:

- Open a [GitHub Discussion](https://github.com/arcroute/arc-route/discussions)
  describing the chain/bridge, the lanes it would add, and the use cases it
  unlocks.
- If you can contribute an adapter, reference
  [CONTRIBUTING.md](../../CONTRIBUTING.md) — high-quality adapters that meet
  the health/capacity interface are the fastest path to activation.

Proposals that fit the [design philosophy](../../README.md#design-philosophy)
and that come with evidence of liquidity and health observability move fastest.

## Summary

- A broad set of EVM L1/L2s and several non-EVM chains are under evaluation
  for Phases 2–3.
- Seven bridges (Across, Stargate, Hop, Synapse, CCIP, Axelar, Nitro) are
  candidates to extend the active bridge set.
- All integrations are gated on observable health, bridge coverage, liquidity
  depth, and gas-estimation fidelity — not just demand.
- Propose integrations via GitHub Discussions; adapter contributions are
  welcome and accelerate activation.
