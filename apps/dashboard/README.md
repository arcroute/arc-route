# @arc-route/dashboard

A network metrics dashboard stub. Aggregates liquidity and route-quality
metrics across the configured chains and prints them as a compact table (or
emits a single JSON object).

Today the metrics are derived from the repo fixtures; the same module is the
integration point for a live indexer or metrics sink.

## Install & run

```bash
pnpm install
pnpm --filter @arc-route/dashboard dashboard
```

## Usage

```
arc-dashboard              # print metrics once and exit
arc-dashboard --watch      # refresh every 5s (stub: re-prints fixtures)
arc-dashboard --json       # emit metrics as a single JSON object
```

## Example output

```
arc-route network dashboard
chain         bridges    liquidity  top bridge
------------------------------------------------
arbitrum           2         400M  stargate
arc                1         920M  arc-bridge
base               1         220M  hop
ethereum           3        2.21B  arc-bridge
optimism           2         960M  cctp
polygon            1         180M  stargate
------------------------------------------------
total liquidity:      4.89B   bridges: 6   routes: 3
avg route score: 0.8686   avg settlement: 200s
as of: 2026-07-22T00:00:00.000Z
```

## Metrics surfaced

| Metric | Source | Description |
| --- | --- | --- |
| `chains[].totalAvailable` | `fixtures/liquidity.json` | Sum of all bridge liquidity per chain |
| `chains[].topBridge` | `fixtures/liquidity.json` | Bridge with the most liquidity on the chain |
| `totalLiquidity` | derived | Sum across all chains |
| `bridgeCount` | `fixtures/liquidity.json` | Distinct bridge ids |
| `avgRouteScore` | `fixtures/routes.json` | Mean `score.total` across sample routes |
| `avgSettlementSec` | `fixtures/routes.json` | Mean `estimatedTotalTimeSec` |

The `--json` view stringifies `bigint` fields for portability.
