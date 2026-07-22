# @arc-route/explorer

A lightweight CLI route explorer. Look up a route by id and print its
definition, score breakdown, and execution status.

Useful for inspecting saved routes from `fixtures/routes.json`, or for
querying a live node once an execution endpoint is configured.

## Install & run

```bash
pnpm install

# list available fixture routes
pnpm --filter @arc-route/explorer explore -- --list

# inspect one
pnpm --filter @arc-route/explorer explore -- route_0002_two_hop_eth_arc_opt
```

## Usage

```
Usage: arc-explore <routeId>
       arc-explore --list
```

| Command | Description |
| --- | --- |
| `arc-explore <routeId>` | Print hops, fees, score breakdown, and status |
| `arc-explore --list` | List every route id in the fixture with a one-line summary |

## Example output

```
route route_0002_two_hop_eth_arc_opt
  ethereum -> optimism
  amount: 1000 (raw 1000000000)
  total fee: 6000 | ETA: 60s | slip: 2 bps
  hops:
    [0] ethereum -> arc via arc-bridge (fee=3000, ~30s, slip=1 bps)
    [1] arc -> optimism via arc-bridge (fee=3000, ~30s, slip=1 bps)
  score:
    total=0.9435  cost=0.890 speed=0.990 rel=0.990 liq=0.900
  status: settled
```

> Execution status is currently simulated from the route id. Point the explorer
> at a live node to surface real settlement state.
