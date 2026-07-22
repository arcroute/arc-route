# Robinhood Chain & the Pons Launch

Arc Route launches `$ROUTE` on **Robinhood Chain** via the **[Pons](https://docs.ponsfamily.com/)**
launchpad. This document covers the chain configuration and how the launch
works.

## Robinhood Chain at a glance

Robinhood Chain is an EVM-compatible L2 designed for accessible, low-cost
onchain finance with native stablecoin rails.

| Property | Value |
|----------|-------|
| Chain name | Robinhood Chain |
| Chain ID | `4663` (`0x1237`) |
| Native currency | ETH |
| RPC endpoint | `https://rpc.mainnet.chain.robinhood.com` |
| Block explorer | [robinhoodchain.blockscout.com](https://robinhoodchain.blockscout.com) |
| Stablecoin | USDC (native) |

### Adding the network to a wallet

```json
{
  "chainId": "0x1237",
  "chainName": "Robinhood Chain",
  "nativeCurrency": { "name": "Ether", "symbol": "ETH", "decimals": 18 },
  "rpcUrls": ["https://rpc.mainnet.chain.robinhood.com"],
  "blockExplorerUrls": ["https://robinhoodchain.blockscout.com"]
}
```

## The Pons launch

`$ROUTE` launches through [Pons](https://docs.ponsfamily.com/), a fair-launch
launchpad on Robinhood Chain. Key mechanics:

- **Fixed supply** — 1,000,000,000 ROUTE, minted at launch. No additional minting.
- **Bonding curve** — Trading begins against a bonding curve inside Pons.
- **Graduation** — When the curve reaches the graduation threshold (≈ 4.2 ETH of
  volume), the pool graduates to a Uniswap V3 pool against WETH.
- **Flat fee** — 1% swap fee on the bonding curve; 0.0005 ETH launch fee.
- **No team allocation at launch** — Allocations, vesting, and treasury policy
  are disclosed separately as part of post-Genesis tokenomics.

Until the official contract address is announced at launch, **there is no
official `$ROUTE`**. Any token claiming to be Arc Route before the announcement
is an impersonation.

## Using Robinhood Chain in the SDK

Robinhood Chain is a first-class `ChainId` in `@arc-route/types` and can serve as
both a source and a destination in routing intents.

```ts
import { createArcRoute } from "@arc-route/sdk";

const sdk = createArcRoute();

const route = await sdk.route({
  fromChain: 4663,   // Robinhood Chain
  toChain: "arc",    // settle onto Arc
  // ...
});
```

## See also

- [Supported chains](./supported-chains.md)
- [Tokenomics overview](../tokenomics/tokenomics-overview.md)
- [Pons documentation](https://docs.ponsfamily.com/)
