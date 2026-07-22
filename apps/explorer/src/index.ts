#!/usr/bin/env/node
/**
 * apps/explorer
 *
 * A lightweight route explorer CLI. Given a route id, it looks the route up
 * (in the fixture store, or against a live node when configured) and prints
 * its definition, score breakdown, and (when available) execution status.
 *
 * Usage:
 *   arc-explore <routeId>
 *   arc-explore route_0002_two_hop_eth_arc_opt
 *   arc-explore --list
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { ExecutionStatus } from '@arc-route/execution';
import type { RouteScored } from '@arc-route/types';

interface FixtureShape {
  routes: RouteScored[];
}

function loadRoutes(): RouteScored[] {
  const fixturePath = resolve(process.cwd(), 'fixtures/routes.json');
  const raw = JSON.parse(readFileSync(fixturePath, 'utf8')) as FixtureShape;
  return raw.routes;
}

function formatAmount(raw: string | bigint): string {
  const n = typeof raw === 'bigint' ? raw : BigInt(raw);
  const decimals = 6; // USDC
  const whole = n / 10n ** BigInt(decimals);
  const frac = n % 10n ** BigInt(decimals);
  const fracStr = frac.toString().padStart(decimals, '0').replace(/0+$/, '');
  return fracStr ? `${whole}.${fracStr}` : whole.toString();
}

function printRoute(route: RouteScored): void {
  console.log(`\nroute ${route.id}`);
  console.log(`  ${route.sourceChain} -> ${route.destinationChain}`);
  console.log(`  amount: ${formatAmount(route.amount)} (raw ${route.amount.toString()})`);
  console.log(`  total fee: ${route.totalFee} | ETA: ${route.estimatedTotalTimeSec}s | slip: ${route.aggregatedPriceImpactBps} bps`);
  console.log('  hops:');
  for (const hop of route.edges) {
    console.log(
      `    [${hop.index}] ${hop.fromChain} -> ${hop.toChain} via ${hop.bridgeId} ` +
        `(fee=${hop.fee}, ~${hop.estimatedTimeSec}s, slip=${hop.priceImpactBps} bps)`,
    );
  }
  console.log('  score:');
  const s = route.score;
  console.log(
    `    total=${s.total.toFixed(4)}  cost=${s.cost.toFixed(3)} speed=${s.speed.toFixed(3)} ` +
      `rel=${s.reliability.toFixed(3)} liq=${s.liquidity.toFixed(3)}`,
  );
}

function printStatus(routeId: string): void {
  // In a real deployment this would query the execution layer / indexer.
  // For the fixture-backed explorer we surface a deterministic mock derived
  // from the route id so the output is stable and self-documenting.
  const settled = routeId.includes('single_hop') || routeId.includes('two_hop');
  const status = settled ? ExecutionStatus.Settled : ExecutionStatus.InFlight;
  console.log(`  status: ${status}`);
  console.log(`  (fixture-backed explorer: execution status is simulated)`);
}

function main(): void {
  const argv = process.argv.slice(2);

  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: arc-explore <routeId>');
    console.log('       arc-explore --list');
    process.exit(argv.length === 0 ? 2 : 0);
  }

  const routes = loadRoutes();

  if (argv[0] === '--list') {
    console.log(`\n${routes.length} route(s) in fixture:`);
    for (const r of routes) {
      console.log(`  ${r.id.padEnd(34)} hops=${r.edges.length}  score=${r.score.total.toFixed(4)}`);
    }
    return;
  }

  const id = argv[0]!;
  const route = routes.find((r) => r.id === id);
  if (!route) {
    console.error(`Route "${id}" not found. Run "arc-explore --list" to see available ids.`);
    process.exit(1);
  }

  printRoute(route);
  printStatus(route.id);
}

void main();
