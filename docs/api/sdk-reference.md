# SDK Reference

The `@arc-route/sdk` package is the consumer-facing entry point to Arc Route.
It wraps the [client transport](../../packages/client) and exposes a small,
typed surface for requesting routes, inspecting quotes, and executing them
atomically. This document is the API reference for the public `ArcRouteSDK`
class and its supporting types.

> The SDK targets TypeScript 5.6+ and ships ESM. Amounts are passed as
> `bigint` to preserve integer precision for token units. See the
> [quick start](../../README.md#quick-start) for a runnable example.

## Installation

```bash
pnpm add @arc-route/sdk
# or
npm install @arc-route/sdk
```

## `ArcRouteSDK`

The main class. Construct it once with configuration and a signer, then call
`quote` / `route` / `execute` against it.

### Constructor

```ts
import { ArcRouteSDK } from '@arc-route/sdk';

const sdk = new ArcRouteSDK({
  network: 'mainnet',          // 'mainnet' | 'testnet'
  signer,                      // EIP-1193 provider, viem, or ethers signer
  endpoint?,                   // optional custom API endpoint
  defaultSlippageBps?: 50,     // optional default (default: 50 = 0.5%)
});
```

| Option | Type | Required | Description |
|--------|------|----------|-------------|
| `network` | `'mainnet' \| 'testnet'` | yes | Target network. |
| `signer` | `EIP1193Provider \| Signer` | yes | The user's signer or wallet provider. Used for signing the execution transaction on the source chain. |
| `endpoint` | `string` | no | Override the default API endpoint for the transport client. |
| `defaultSlippageBps` | `number` | no | Default max slippage in basis points, applied when `execute` omits it. |

---

## `quote()`

Get a non-binding quote for an intent without building a full executable
route. Useful for UIs that need a fast price preview.

```ts
const quote = await sdk.quote({
  fromChain: 1,
  toChain: 8453,
  fromToken: '0xA0b8…eBay',  // USDC address, or symbol
  toToken: 'USDC',           // Arc-native alias or address
  amount: 1_000n,            // 1,000 USDC, in base units (bigint)
  maxHops?: 4,
});
```

**Returns:** a `Quote`

| Field | Type | Description |
|-------|------|-------------|
| `outputAmount` | `bigint` | Estimated received amount, in `toToken` units. |
| `estGasUsd` | `number` | All-in gas across hops, in USD. |
| `estTimeSec` | `number` | Estimated time to final settlement. |
| `priceImpactBps` | `number` | Estimated slippage, in basis points. |

Quotes are read-only and do not reserve liquidity; re-run `quote` or `route`
before execution if time has passed.

---

## `route()`

Build a full, simulated, scored route for an intent. This is the primary call
before execution.

```ts
const route = await sdk.route({
  fromChain: 1,
  toChain: 8453,
  fromToken: '0xA0b8…eBay',
  toToken: 'USDC',
  amount: 1_000n,
  maxHops: 4,
  preferences?: {
    minReliability?: 0.9,     // drop paths below this reliability (default 0.8)
    maxSlippageBps?: 50,
  },
});
```

| Intent field | Type | Required | Description |
|--------------|------|----------|-------------|
| `fromChain` | `number \| string` | yes | Source chain ID (or alias). |
| `toChain` | `number \| string` | yes | Destination chain ID (or alias, e.g. `'arc'`). |
| `fromToken` | `string` | yes | Source token address or known symbol. |
| `toToken` | `string` | yes | Destination token address or known symbol. |
| `amount` | `bigint` | yes | Amount in base units (bigint). |
| `maxHops` | `number` | no | Hop budget (default: `4`). |
| `preferences` | `object` | no | Tuning constraints (see below). |

| Preference | Type | Default | Description |
|------------|------|---------|-------------|
| `minReliability` | `number` | `0.8` | Floor; paths below this are dropped at simulation. |
| `maxSlippageBps` | `number` | `50` | Max acceptable slippage, in basis points. |

**Returns:** a `Route`

```ts
interface Route {
  id: string;                 // route identifier, carried end-to-end
  hops: Hop[];                // ordered list of hops
  summary: {
    outputAmount: bigint;     // what arrives, in toToken units
    estGasUsd: number;        // all-in gas, USD
    estTimeSec: number;       // est. time to settlement
    slippageBps: number;      // total slippage
    score: number;            // composite score [0,1]
    hops: number;             // hop count
  };
  intent: Intent;             // the intent this route satisfies
}
```

A `Route` is the simulated, scored plan. Passing it to `execute()` commits it.

---

## `execute()`

Commit a route atomically. The user signs one transaction on the source chain;
the execution layer provisions downstream gas and submits each hop within the
atomic envelope.

```ts
const result = await sdk.execute(route, {
  slippageBps: 50,           // max realized slippage per hop
  deadlineSec?: 300,         // optional; route expires after this many seconds
});
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `slippageBps` | `number` | `sdk.defaultSlippageBps` | Max slippage tolerance per hop. A breach reverts the hop and triggers refund-at-source. |
| `deadlineSec` | `number` | — | If set, the route is not executed after this many seconds. |

**Returns:** an `ExecutionResult`

```ts
type ExecutionResult =
  | { status: 'settled'; routeId: string; receipts: HopReceipt[] }
  | { status: 'refunded'; routeId: string; refundReceipt: HopReceipt };
```

`'settled'` means the route fully executed and capital arrived. `'refunded'`
means a hop could not complete and capital was returned to the source asset —
a normal, expected outcome, not an exception. See
[failure-recovery.md](../routing/failure-recovery.md).

Because execution is asynchronous across chains, `execute()` resolves when the
route reaches a terminal state. Use `status()` / events to track progress for
longer routes.

---

## `status()`

Look up the current state of a route by its identifier.

```ts
const status = await sdk.status(route.id);
// { state: 'pending' | 'executing' | 'settled' | 'refunded', ... }
```

**Returns:** a `RouteStatus` describing the route's current state, including
its settlement state (provisional vs. attested/final). See
[settlement.md](../security/settlement.md) for what finality means.

---

## `on()`

Subscribe to route lifecycle events for real-time UIs.

```ts
const off = sdk.on('route:progress', (evt) => {
  console.log(evt.routeId, evt.hopIndex, evt.state);
});

sdk.on('route:settled', (evt) => { /* final */ });
sdk.on('route:refunded', (evt) => { /* refunded at source */ });

// later
off();
```

| Event | Payload | When |
|-------|---------|------|
| `route:progress` | `{ routeId, hopIndex, state }` | A hop advances state. |
| `route:settled` | `{ routeId, receipts }` | Route reached final settlement. |
| `route:refunded` | `{ routeId, refundReceipt }` | Route refunded at source. |
| `route:failed` | `{ routeId, reason }` | Unrecoverable error (rare; see failure docs). |

The returned unsubscribe function stops the listener.

---

## Token and chain references

Chains are referenced by numeric EVM chain ID (e.g. `1`, `8453`, `42161`) or
by alias for non-EVM destinations (e.g. `'arc'`). See
[supported-chains.md](../protocol/supported-chains.md).

Tokens are referenced by address or by a known symbol the SDK resolves per
chain (e.g. `'USDC'`). For token addresses, always pass checksummed EIP-55
addresses; the SDK validates and will reject malformed input.

---

## Errors

The SDK throws typed errors so callers can branch on cause rather than parsing
strings:

| Error | Meaning |
|-------|---------|
| `NoFeasiblePathError` | Discovery found no path within the hop budget / capacity. |
| `InsufficientLiquidityError` | No candidate path had enough depth for the amount. |
| `SlippageExceededError` | A hop's realized slippage exceeded the tolerance (surfaces after execution; result is `refunded`). |
| `SimulationError` | Simulation could not complete for a candidate path. |
| `SignatureRejectedError` | The user rejected the source-chain signature. |
| `RouteExpiredError` | The route's deadline passed before execution. |

All errors include the originating `routeId` where applicable.

---

## End-to-end example

```ts
import { ArcRouteSDK } from '@arc-route/sdk';

const sdk = new ArcRouteSDK({ network: 'mainnet', signer });

const route = await sdk.route({
  fromChain: 1,
  toChain: 8453,
  fromToken: 'USDC',
  toToken: 'USDC',
  amount: 1_000_000000n,   // 1,000 USDC (6 decimals)
  maxHops: 4,
});

sdk.on('route:progress', (e) => console.log('hop', e.hopIndex, e.state));

const result = await sdk.execute(route, { slippageBps: 50 });

if (result.status === 'settled') {
  console.log('settled:', result.receipts);
} else {
  console.log('refunded at source:', result.refundReceipt);
}
```

For more, see [`examples/`](../../examples) in the repository and the
[architecture docs](../architecture/overview.md) for the pipeline the SDK
drives.
