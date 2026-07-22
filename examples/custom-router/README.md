# @arc-route/example-custom-router

Uses the routing engine and scorer **directly** (no SDK) with a custom scoring
policy — a latency-first configuration that prioritises fast settlement over
absolute lowest cost.

This is the entry point when you want full control over the liquidity source,
scoring weights, and candidate-selection policy.

## What it demonstrates

- **Custom scorer injection** — `new RoutingEngine({ scorer })` lets you pin a
  policy at the call site instead of relying on engine defaults.
- **Fixture-backed liquidity** — loads `fixtures/liquidity.json` via
  `FixtureLiquidityProvider`, so no live node is required.
- **Ad-hoc re-ranking** — `rankRoutes(candidates, config)` re-scores an
  existing candidate set under a different policy, useful for A/B comparisons.

## Custom weights

```ts
const latencyFirstWeights = {
  cost: 0.1,
  speed: 0.6,      // dominant
  reliability: 0.2,
  liquidity: 0.1,
};
```

Weights must sum to `1`. The engine normalises each dimension with min-max and
combines them into a single `score.total` in `[0, 1]`.

## Run

```bash
pnpm install
pnpm --filter @arc-route/example-custom-router start
```

> Run from the repo root so the relative path to `fixtures/liquidity.json`
> resolves correctly.

## Composing pieces

| Package | Symbol used | Role |
| --- | --- | --- |
| `@arc-route/graph` | `RoutingGraph` | Adjacency / path finding |
| `@arc-route/scoring` | `DefaultScorer`, `rankRoutes` | Policy-driven scoring |
| `@arc-route/routing-engine` | `RoutingEngine` | intent -> ranked result |
| `@arc-route/shared` | `FixtureLiquidityProvider` | Liquidity source |
| `@arc-route/types` | `RoutingIntent`, `ScoringWeights`, ... | Shared contracts |
