# Supported Chains

Arc Route routes capital across the chains listed below. A chain's status
determines whether it is reachable as a source or destination in production
routing today, or whether it is on the near-term path. Status follows the same
badge scheme as the [roadmap](../../ROADMAP.md).

Chains appear as nodes in the [execution graph](../architecture/execution-graph.md);
their on-ramps/off-ramps to Arc and their bridge lanes to other chains are
modeled as edges, fed by the [bridge registry](../bridges/bridge-selection.md)
and [liquidity ingestion](../routing/liquidity-aggregation.md).

## Active chains

These chains are wired into the production graph and can serve as source or
destination for routes today (subject to [Phase 2](../../ROADMAP.md#phase-2--routing-live)
mainnet rollout status).

| Chain | Chain ID | Status | Notes |
|-------|----------|--------|-------|
| Ethereum | 1 | ![active](https://img.shields.io/badge/active-2EA44F) | Primary source chain; deepest liquidity and bridge lanes. |
| Robinhood Chain | 4663 | ![active](https://img.shields.io/badge/active-2EA44F) | **Launch chain for $ROUTE via [Pons](https://docs.ponsfamily.com/).** EVM L2 with native stablecoin rails. |
| Base | 8453 | ![active](https://img.shields.io/badge/active-2EA44F) | L2; strong USDC depth, CCTP-supported. |
| Arbitrum One | 42161 | ![active](https://img.shields.io/badge/active-2EA44F) | L2; broad DEX and bridge coverage. |
| Optimism | 10 | ![active](https://img.shields.io/badge/active-2EA44F) | L2; part of the initial chain set. |
| Polygon PoS | 137 | ![active](https://img.shields.io/badge/active-2EA44F) | Sidechain/L2; wide asset support. |

## Planned chains

Scheduled for integration during Phase 2/Phase 3. Not yet routable in
production; listed here so integrators can plan ahead.

| Chain | Chain ID | Status | Notes |
|-------|----------|--------|-------|
| Avalanche | 43114 | ![planned](https://img.shields.io/badge/planned-9AA0A6) | EVM L1; CCTP and Wormhole lanes. |
| Blast | 81457 | ![planned](https://img.shields.io/badge/planned-9AA0A6) | L2; expanding DEX surface. |
| Mode | 34443 | ![planned](https://img.shields.io/badge/planned-9AA0A6) | OP-Stack L2. |
| zkSync Era | 324 | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | ZK L2; adapter under evaluation. |
| Scroll | 534352 | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | ZK L2; adapter under evaluation. |
| Solana | — | ![exploring](https://img.shields.io/badge/exploring-6E56CF) | Non-EVM; requires a different bridge model. |

> For the full set of chains and bridges under consideration, see
> [future-integrations.md](./future-integrations.md).

## Chain readiness

A chain moves from _exploring_ to _active_ only when the integration can
satisfy the protocol's data and safety requirements. Adding a chain requires:

1. **Bridge coverage** — at least one healthy [bridge](../bridges/supported-bridges.md)
   lane connecting it to the existing active set.
2. **Liquidity ingestion** — a working feed of DEX/pool depth so the graph's
   edges carry real depth curves, not point quotes.
3. **Gas estimation** — reliable gas-price and gas-units data so
   [simulation](../routing/simulation-engine.md) can estimate hops accurately.
4. **Health monitoring** — the bridge registry must be able to observe lane
   outcomes and update reliability in real time.

A chain that cannot meet these is held at _planned_ or _exploring_ until it
can. This is why the active set is deliberately small: breadth without
observable health would produce routes the protocol cannot stand behind.

## Using chains in an intent

Chains are referenced in the SDK by their numeric EVM chain ID, or by alias for
non-EVM targets (e.g. `'arc'` for the Arc destination). See the
[SDK reference](../api/sdk-reference.md).

```ts
const route = await sdk.route({
  fromChain: 1,     // Ethereum
  toChain: 8453,    // Base
  // ...
});
```

## Summary

- Six active EVM chains form the routable set: Ethereum, **Robinhood Chain**
  (the $ROUTE launch chain), Base, Arbitrum One, Optimism, and Polygon PoS.
- A planned/exploring set (Avalanche, Blast, Mode, zkSync, Scroll, Solana) is
  queued for Phase 2/3.
- Chains activate only when bridge coverage, liquidity ingestion, gas
  estimation, and health monitoring are all in place.
- Refer to chains by EVM chain ID in the SDK; non-EVM destinations use aliases.
