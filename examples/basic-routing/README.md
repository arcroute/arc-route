# @arc-route/example-basic-routing

Minimal end-to-end routing example using the high-level [`@arc-route/sdk`][sdk].

It builds a routing intent (an `ethereum` -> `arc` USDC transfer), resolves a
route for it via the SDK, and prints the chosen hops, fees and score.

## Flow

1. Configure the SDK against a local arc-route node (`http://localhost:8545`).
2. Build a [`RoutingIntent`][intent] with `sdk.createIntent(...)`.
3. Resolve a route with `sdk.route(intent, options)`.
4. Summarise the best route (`result.bestRoute`), including per-hop fees,
   estimated settlement time and price impact.

## Run

```bash
pnpm install
pnpm --filter @arc-route/example-basic-routing start
```

> The SDK resolves routes from its local liquidity cache even without a live
> RPC, so this example is safe to run offline for inspection.

## Key types

| Symbol | Source | Purpose |
| --- | --- | --- |
| `ArcRouteSDK` | `@arc-route/sdk` | High-level client used by application code |
| `RoutingIntent` | `@arc-route/types` | Transfer description (source/destination/amount) |
| `RouteResult` | `@arc-route/types` | Ranked routes + best candidate + rejections |

[sdk]: ../../packages/sdk
[intent]: ../../packages/types/src/index.ts
