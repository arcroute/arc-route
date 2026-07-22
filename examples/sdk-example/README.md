# @arc-route/example-sdk

An advanced SDK workflow that resolves a route, submits it for execution, and
streams settlement status events to completion (or failure).

This example is the canonical reference for application code that needs
end-to-end observability of a transfer, not just route selection.

## Flow

1. **Resolve** — `sdk.route(intent, options)` returns a ranked list of
   candidate routes (`RouteScored[]`), the best of which is `result.bestRoute`.
2. **Execute** — `sdk.execute(route, { dryRun })` submits the chosen route and
   returns a `routeId`. With `dryRun: true` the engine simulates the full path
   without broadcasting.
3. **Watch** — `sdk.watch(routeId)` is an async iterator of `ExecutionEvent`s
   covering `dispatched -> in-flight -> settled | failed | reverted`.
4. **Retry** — transient failures can be retried with backoff via
   `sdk.retry(routeId, { maxAttempts, backoffBaseMs })`.

## Run

```bash
pnpm install
pnpm --filter @arc-route/example-sdk start
```

## Status lifecycle

```
dispatched -> in-flight -> confirmed -> settled
                                   \-> failed  (retryable)
                                   \-> reverted
```

The `ExecutionStatus` enum is exported from [`@arc-route/execution`][exec].

## Key types

| Symbol | Source | Purpose |
| --- | --- | --- |
| `ArcRouteSDK` | `@arc-route/sdk` | Client: `route`, `execute`, `watch`, `retry` |
| `ExecutionStatus` | `@arc-route/execution` | Terminal/transitional status enum |
| `ExecutionEvent` | `@arc-route/types` | One element of the watch stream |
| `RouteScored` | `@arc-route/types` | A ranked route candidate |

[exec]: ../../packages/execution
