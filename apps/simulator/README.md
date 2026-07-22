# @arc-route/simulator

A CLI routing simulator. Given a source/destination chain pair (and optional
amount), it runs the routing engine against the repo's fixture liquidity and
prints the candidate evaluation trace — which routes were rejected and why,
and which route was selected.

This is the fastest way to develop an intuition for how the engine ranks
candidates without standing up a full node.

## Install & run

```bash
pnpm install
pnpm --filter @arc-route/simulator sim -- --from ethereum --to optimism --amount 1000000000
```

Or directly:

```bash
pnpm --filter @arc-route/simulator start -- --from ethereum --to optimism
```

## Options

| Flag | Default | Description |
| --- | --- | --- |
| `--from <chain>` | required | Source chain |
| `--to <chain>` | required | Destination chain |
| `--amount <atomic>` | `1000000000` (1k USDC) | Transfer amount in atomic units |
| `--max-hops N` | from `config/default.json` (`3`) | Maximum hops per route |
| `--top-n N` | from `config/default.json` (`5`) | Max candidates returned |

## Example output

```
Simulating route: ethereum -> optimism (amount=1000000000)

Route A (ethereum-[cctp]->optimism)                    REJECTED  insufficient liquidity
Route B (ethereum-[stargate]->polygon-[layerzero]->… ) REJECTED  exceeds max hops
Route C (ethereum-[arc-bridge]->arc-[arc-bridge]->optimism) SELECTED  score=0.9435

Final ranking:
  1. (ethereum-[arc-bridge]->arc-[arc-bridge]->optimism) 0.9435

status=success candidates=1 rejected=2
```

Rejected candidates appear first (lettered A, B, …), then surviving candidates
in ranked order with the selected route highlighted in green.

## Configuration

Defaults are sourced from `@arc-route/routing-engine/config`'s
`DefaultRouterConfig` (mirrors [`config/default.json`][cfg]). Override per-run
with the CLI flags above.

[cfg]: ../../config/default.json
