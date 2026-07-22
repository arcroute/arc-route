# Supported Bridges

Arc Route integrates with a curated set of bridges, each represented as an
adapter in the bridge registry and exposed as edges in the
[execution graph](../architecture/execution-graph.md). The set is deliberately
small and high-quality: every integrated bridge must expose the health,
capacity, and finality signals the [selection logic](./bridge-selection.md)
relies on.

This document lists the current integrations and their characteristics.
Integration status follows the same badge scheme as the
[roadmap](../../ROADMAP.md).

## Current integrations

### Hyperlane

![active](https://img.shields.io/badge/status-active-2EA44F)

A general-purpose interchain messaging protocol with a permissionless
deployment model. Arc Route uses Hyperlane lanes for asset transfers between
supported chains where its message-passing primitives are a good fit.

- **Model:** Interchain messages with a configurable ISM (Interchain Security
  Module) for verification.
- **Strengths:** Broad chain coverage via permissionless deployments; flexible
  verification.
- **Selection notes:** Reliability is driven by the configured ISM and the
  health of the lane's validators, both of which feed the registry.

### LayerZero

![active](https://img.shields.io/badge/status-active-2EA44F)

A cross-chain messaging protocol that uses configurable DVNs (Decentralized
Verifier Networks) for message verification between chains.

- **Model:** Endpoint-based messaging with decoupled verifiers and executors.
- **Strengths:** Mature, widely integrated, configurable security stacks.
- **Selection notes:** Lane health reflects DVN responsiveness and executor
  latency; degraded DVNs lower the edge's effective reliability.

### deBridge

![active](https://img.shields.io/badge/status-active-2EA44F)

A cross-chain interoperability layer with an off-chain attestation network
signed over by validators, designed for low-latency asset transfers.

- **Model:** Validator-signed attestations; claim-based delivery on the
  destination.
- **Strengths:** Fast finality for supported lanes; strong capital efficiency
  for stablecoin and major-asset flows.
- **Selection notes:** Preferred where speed matters and the asset/lane is
  supported; capacity is monitored per lane.

### Wormhole

![active](https://img.shields.io/badge/status-active-2EA44F)

A guardian-attested cross-chain message bridge supporting a wide chain matrix,
including non-EVM chains.

- **Model:** Guardian set signs observed messages; attestations are relayed to
  destination chains.
- **Strengths:** Broad chain support including EVM-adjacent ecosystems;
  well-tested guardian consensus.
- **Selection notes:** Reliability tracks guardian-set liveness and attestation
  latency; the bridge is weighted toward routes needing wide reach.

### Circle CCTP

![active](https://img.shields.io/badge/status-active-2EA44F)

Circle's native burn-and-mint transport for USDC across supported chains. Not a
general bridge — it moves only USDC — but it is the canonical, lowest-risk way
to move USDC between chains where supported.

- **Model:** USDC is burned on the source chain and minted on the destination,
  attested by Circle.
- **Strengths:** Native USDC with no wrapped intermediary; very high
  reliability for the asset it serves.
- **Selection notes:** Strongly preferred for USDC-denominated legs on
  supported chains; capacity follows Circle's attestation throughput.

## How integrations differ

The five bridges span three architectural families, and the registry models
them uniformly so the router does not have to special-case any of them:

| Bridge | Verification | Asset model | Best for |
|--------|--------------|-------------|----------|
| Hyperlane | Configurable ISM | Arbitrary messages | Flexible, permissionless lanes |
| LayerZero | Configurable DVNs | Arbitrary messages | Mature, configurable security |
| deBridge | Validator attestations | Claim-based transfer | Fast stable/major-asset flows |
| Wormhole | Guardian attestations | Message + token bridge | Wide chain reach |
| Circle CCTP | Circle attestation | Native USDC burn/mint | Canonical USDC movement |

Despite their differences, every adapter exposes the same interface to the
registry — lanes, capacity, cost model, latency profile, and health — so
[bridge selection](./bridge-selection.md) treats them interchangeably and ranks
them purely on the resulting edge metadata.

## Choosing among them

A user never selects a bridge. The router does, per route, based on the
intent's asset, amount, source, and destination, and on each bridge's current
health. For example:

- A **USDC** leg on a supported chain pair will tend to route via **Circle
  CCTP** when capacity allows, because native burn/mint is the lowest-risk,
  lowest-slippage option for that asset.
- A **non-USDC** asset, or a USDC leg on an unsupported pair, falls back to the
  healthiest general-purpose bridge serving that lane — typically deBridge for
  speed or Wormhole/LayerZero for reach.
- A bridge that is **degraded** at request time is avoided (softly or hard,
  per health), regardless of its nominal fit.

This is exactly the behavior the [selection](./bridge-selection.md) and
[scoring](../routing/route-scoring.md) design produces: no hardcoded
preferences, just health- and cost-aware ranking over a uniform adapter
interface.

## Integration status and the registry

The table below summarizes integration status. See
[future-integrations.md](../protocol/future-integrations.md) for bridges under
evaluation.

| Bridge | Status | Notes |
|--------|--------|-------|
| Hyperlane | ![active](https://img.shields.io/badge/active-2EA44F) | General messaging lanes. |
| LayerZero | ![active](https://img.shields.io/badge/active-2EA44F) | DVN-based messaging. |
| deBridge | ![active](https://img.shields.io/badge/active-2EA44F) | Validator-attested transfers. |
| Wormhole | ![active](https://img.shields.io/badge/active-2EA44F) | Guardian-attested, wide reach. |
| Circle CCTP | ![active](https://img.shields.io/badge/active-2EA44F) | Native USDC burn/mint. |

Adding a bridge is purely additive: a new adapter plus registry entries create
new edges, and routing, simulation, and scoring need no changes — provided the
adapter can supply the health and capacity signals the selection layer requires.
