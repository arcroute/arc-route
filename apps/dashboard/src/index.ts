#!/usr/bin/env/node
/**
 * apps/dashboard
 *
 * A network metrics dashboard stub. Aggregates liquidity and route-quality
 * metrics across the configured chains and prints them as a compact table.
 *
 * Today the metrics are derived from the fixture liquidity/routes; the same
 * module is the integration point for a live indexer or metrics sink.
 *
 * Usage:
 *   arc-dashboard                 # print once and exit
 *   arc-dashboard --watch         # refresh every 5s (stub: re-prints fixture)
 *   arc-dashboard --json          # emit metrics as a single JSON object
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';

interface LiquidityEntry {
  bridgeId: string;
  chain: string;
  token: string;
  available: string;
}

interface LiquidityFixture {
  entries: LiquidityEntry[];
}

interface RouteScore {
  total: number;
  cost: number;
  speed: number;
  reliability: number;
  liquidity: number;
}

interface RouteFixture {
  routes: Array<{ id: string; edges: unknown[]; score: RouteScore; estimatedTotalTimeSec: number }>;
}

interface ChainMetrics {
  chain: string;
  bridges: number;
  totalAvailable: bigint;
  topBridge: string;
}

interface NetworkMetrics {
  asOf: string;
  chains: ChainMetrics[];
  totalLiquidity: bigint;
  bridgeCount: number;
  avgRouteScore: number;
  avgSettlementSec: number;
  routeCount: number;
}

function readJson<T>(relativePath: string): T {
  const abs = resolve(process.cwd(), relativePath);
  return JSON.parse(readFileSync(abs, 'utf8')) as T;
}

function aggregateLiquidity(entries: LiquidityEntry[]): {
  byChain: Map<string, ChainMetrics>;
  bridges: Set<string>;
} {
  const byChain = new Map<string, { bridges: Set<string>; total: bigint; top: { id: string; amt: bigint } }>();

  for (const e of entries) {
    let bucket = byChain.get(e.chain);
    if (!bucket) {
      bucket = { bridges: new Set(), total: 0n, top: { id: '', amt: 0n } };
      byChain.set(e.chain, bucket);
    }
    bucket.bridges.add(e.bridgeId);
    const amt = BigInt(e.available);
    bucket.total += amt;
    if (amt > bucket.top.amt) {
      bucket.top = { id: e.bridgeId, amt };
    }
  }

  const chains: Map<string, ChainMetrics> = new Map();
  for (const [chain, b] of byChain) {
    chains.set(chain, {
      chain,
      bridges: b.bridges.size,
      totalAvailable: b.total,
      topBridge: b.top.id,
    });
  }
  const bridges = new Set(entries.map((e) => e.bridgeId));
  return { byChain: chains, bridges };
}

function computeMetrics(): NetworkMetrics {
  const liquidity = readJson<LiquidityFixture>('fixtures/liquidity.json');
  const routes = readJson<RouteFixture>('fixtures/routes.json');

  const { byChain, bridges } = aggregateLiquidity(liquidity.entries);
  const chains = [...byChain.values()].sort((a, b) =>
    a.chain < b.chain ? -1 : a.chain > b.chain ? 1 : 0,
  );

  let totalLiquidity = 0n;
  for (const c of chains) totalLiquidity += c.totalAvailable;

  const scores = routes.routes.map((r) => r.score.total);
  const times = routes.routes.map((r) => r.estimatedTotalTimeSec);
  const avgRouteScore = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : 0;
  const avgSettlementSec = times.length ? times.reduce((a, b) => a + b, 0) / times.length : 0;

  return {
    asOf: new Date().toISOString(),
    chains,
    totalLiquidity,
    bridgeCount: bridges.size,
    avgRouteScore,
    avgSettlementSec,
    routeCount: routes.routes.length,
  };
}

function formatBigint(n: bigint): string {
  // Express large atomic amounts in millions of units for readability.
  const millions = Number(n) / 1_000_000;
  if (millions >= 1_000_000) return `${(millions / 1_000_000).toFixed(2)}T`;
  if (millions >= 1_000) return `${(millions / 1_000).toFixed(2)}B`;
  return `${millions.toFixed(0)}M`;
}

function renderTable(metrics: NetworkMetrics): void {
  const { chains } = metrics;
  console.log('\narc-route network dashboard');
  console.log(`${'chain'.padEnd(12)} ${'bridges'.padStart(7)} ${'liquidity'.padStart(12)} ${'top bridge'.padEnd(12)}`);
  console.log('-'.repeat(48));
  for (const c of chains) {
    console.log(
      `${c.chain.padEnd(12)} ${String(c.bridges).padStart(7)} ${formatBigint(c.totalAvailable).padStart(12)} ${c.topBridge.padEnd(12)}`,
    );
  }
  console.log('-'.repeat(48));
  console.log(
    `total liquidity: ${formatBigint(metrics.totalLiquidity).padStart(10)}   ` +
      `bridges: ${metrics.bridgeCount}   routes: ${metrics.routeCount}`,
  );
  console.log(
    `avg route score: ${metrics.avgRouteScore.toFixed(4)}   ` +
      `avg settlement: ${metrics.avgSettlementSec.toFixed(0)}s`,
  );
  console.log(`as of: ${metrics.asOf}\n`);
}

function main(): void {
  const argv = process.argv.slice(2);
  const wantJson = argv.includes('--json');
  const watch = argv.includes('--watch');

  const render = (): void => {
    const metrics = computeMetrics();
    if (wantJson) {
      // BigInt is not JSON-serialisable; coerce for the JSON view.
      const serialisable = {
        ...metrics,
        totalLiquidity: metrics.totalLiquidity.toString(),
        chains: metrics.chains.map((c) => ({ ...c, totalAvailable: c.totalAvailable.toString() })),
      };
      process.stdout.write(`${JSON.stringify(serialisable, null, 2)}\n`);
    } else {
      if (watch) console.clear();
      renderTable(metrics);
    }
  };

  render();
  if (watch) {
    // Stub refresh loop. A live dashboard would poll the indexer here.
    setInterval(render, 5_000);
  }
}

void main();
