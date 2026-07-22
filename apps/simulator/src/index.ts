#!/usr/bin/env node
/**
 * apps/simulator
 *
 * CLI routing simulator. Given a source/destination chain pair (and optional
 * amount), it runs the routing engine against the fixture liquidity and prints
 * the candidate evaluation trace, showing which routes were rejected and which
 * was selected.
 *
 * Usage:
 *   arc-sim --from ethereum --to optimism --amount 1000000000
 *   arc-sim --from ethereum --to optimism --amount 1000000000 --max-hops 2
 *
 * Example output:
 *
 *   Route A (ethereum -[cctp]-> optimism)              REJECTED  insufficient liquidity
 *   Route B (ethereum -[stargate]-> polygon -> ...)    REJECTED  exceeds max hops
 *   Route C (ethereum -[arc-bridge]-> arc -> optimism) SELECTED  score=0.943
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { RoutingGraph } from '@arc-route/graph';
import { DefaultScorer, rankRoutes } from '@arc-route/scoring';
import { RoutingEngine } from '@arc-route/routing-engine';
import { FixtureLiquidityProvider } from '@arc-route/shared';
import { DefaultRouterConfig } from '@arc-route/routing-engine/config';
import type { RouteEdge, RouteResult, RoutingIntent, RoutingOptions } from '@arc-route/types';

interface CliArgs {
  from: string;
  to: string;
  amount: bigint;
  maxHops: number;
  topN: number;
}

const KNOWN_CHAINS = new Set(['ethereum', 'optimism', 'arbitrum', 'polygon', 'base', 'arc']);

function parseArgs(argv: string[]): CliArgs {
  const args: Record<string, string> = {};
  for (let i = 2; i < argv.length; i += 2) {
    const key = argv[i]?.replace(/^--/, '');
    if (!key) continue;
    const value = argv[i + 1];
    if (typeof value === 'string') args[key] = value;
  }

  const from = args['from'] ?? '';
  const to = args['to'] ?? '';
  if (!from || !to) {
    console.error('Usage: arc-sim --from <chain> --to <chain> [--amount <atomic>] [--max-hops N]');
    process.exit(2);
  }
  if (!KNOWN_CHAINS.has(from) || !KNOWN_CHAINS.has(to)) {
    console.error(`Unknown chain. Supported: ${[...KNOWN_CHAINS].join(', ')}`);
    process.exit(2);
  }
  if (from === to) {
    console.error('Source and destination chains must differ.');
    process.exit(2);
  }

  return {
    from,
    to,
    amount: BigInt(args['amount'] ?? '1000000000'),
    maxHops: Number(args['max-hops'] ?? DefaultRouterConfig.maxHops),
    topN: Number(args['top-n'] ?? DefaultRouterConfig.topN),
  };
}

function loadLiquidity(): FixtureLiquidityProvider {
  const fixturePath = resolve(process.cwd(), 'fixtures/liquidity.json');
  const raw = JSON.parse(readFileSync(fixturePath, 'utf8')) as {
    entries: Array<{ bridgeId: string; chain: string; token: string; available: string }>;
  };
  const provider = new FixtureLiquidityProvider();
  for (const e of raw.entries) {
    provider.set(e.bridgeId, e.chain, e.token, BigInt(e.available));
  }
  return provider;
}

function labelRoute(route: { edges: Array<{ fromChain: string; toChain: string; bridgeId: string }> }): string {
  const hops = route.edges.map((h) => `${h.fromChain}-[${h.bridgeId}]->${h.toChain}`).join(' ');
  return `(${hops})`;
}

function printEvaluationTrace(result: RouteResult): void {
  // Letters make it easy to follow the narrative: A, B, C...
  // result.routes is already ranked (best first); only the best is SELECTED,
  // the rest are alternate candidates.
  const bestId = result.bestRoute?.edges[0]?.id;
  const all: Array<{ route: { edges: RouteEdge[] }; status: string; selected: boolean }> = [
    ...result.rejections.map((r) => ({
      route: r.route,
      status: `REJECTED  ${r.reason}`,
      selected: false,
    })),
    ...result.routes.map((r) => ({
      route: r,
      status: `candidate  score=${r.score.total.toFixed(4)}`,
      selected: r.edges[0]?.id === bestId,
    })),
  ];

  if (all.length === 0) {
    console.log('No candidate routes discovered for this intent.');
    return;
  }

  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (let i = 0; i < all.length; i++) {
    const letter = letters[i] ?? '?';
    const { route, status, selected } = all[i]!;
    const tag = selected ? 'SELECTED ' : status;
    const line = `Route ${letter} ${labelRoute(route).padEnd(52)} ${tag}`;
    console.log(selected ? `\x1b[32m${line}\x1b[0m` : line);
  }
}

function main(): void {
  const opts = parseArgs(process.argv);

  const liquidity = loadLiquidity();
  const engine = new RoutingEngine({
    liquidity,
    graph: new RoutingGraph(),
    scorer: new DefaultScorer({
      weights: DefaultRouterConfig.scoring.weights,
      normalization: DefaultRouterConfig.scoring.normalization,
      costScalingExponent: DefaultRouterConfig.scoring.costScalingExponent,
    }),
  });

  const intent: RoutingIntent = {
    sourceChain: opts.from,
    sourceToken: 'T0',
    destinationChain: opts.to,
    destinationToken: 'T0',
    amount: opts.amount,
    sender: '0x000000000000000000000000000000000000beef',
    recipient: '0x000000000000000000000000000000000000cafe',
  };

  const routingOptions: RoutingOptions = {
    maxHops: opts.maxHops,
    topN: opts.topN,
    minScoreThreshold: DefaultRouterConfig.minScoreThreshold,
  };

  console.log(`\nSimulating route: ${opts.from} -> ${opts.to} (amount=${opts.amount.toString()})\n`);

  const result = engine.route(intent, routingOptions);
  printEvaluationTrace(result);

  // Re-rank the surviving candidates for an explicit ordering comparison.
  if (result.routes.length > 1) {
    const ranked = rankRoutes(result.routes, {
      weights: DefaultRouterConfig.scoring.weights,
      normalization: DefaultRouterConfig.scoring.normalization,
      costScalingExponent: DefaultRouterConfig.scoring.costScalingExponent,
    });
    console.log('\nFinal ranking:');
    ranked.forEach((r, i) => {
      console.log(`  ${i + 1}. ${labelRoute(r).padEnd(50)} ${r.score.total.toFixed(4)}`);
    });
  }

  console.log(
    `\nstatus=${result.status} candidates=${result.routes.length} rejected=${result.rejections.length}`,
  );
  process.exitCode = result.status === 'success' ? 0 : 1;
}

void main();
