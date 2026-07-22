/**
 * examples/custom-router
 *
 * Uses the routing engine and scorer directly (without the SDK) and overrides
 * the default scoring weights to favour a specific policy — here, a
 * "latency-first" configuration that prioritises fast settlement over
 * absolute lowest cost.
 *
 * This is the recommended entry point when you want full control over:
 *   - the liquidity source (own provider, fixture, or live indexer)
 *   - the scoring weights / normalisation
 *   - the candidate selection policy (maxHops, topN, thresholds)
 *
 * Run with:
 *   pnpm --filter @arc-route/example-custom-router start
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RoutingGraph } from '@arc-route/graph';
import { DefaultScorer, rankRoutes } from '@arc-route/scoring';
import { RoutingEngine } from '@arc-route/routing-engine';
import { FixtureLiquidityProvider } from '@arc-route/shared';
import type {
  RouteScored,
  RoutingIntent,
  RoutingOptions,
  ScoringConfig,
  ScoringWeights,
} from '@arc-route/types';

// ---------------------------------------------------------------------------
// 1. Custom scoring policy
// ---------------------------------------------------------------------------

// Latency-first: weight speed highest, but still respect reliability so we do
// not pick a fast-but-flaky bridge. Weights must sum to 1.
const latencyFirstWeights: ScoringWeights = {
  cost: 0.1,
  speed: 0.6,
  reliability: 0.2,
  liquidity: 0.1,
};

const scoringConfig: ScoringConfig = {
  weights: latencyFirstWeights,
  normalization: 'minmax',
  // Exponent > 1 punishes expensive outliers more aggressively.
  costScalingExponent: 1.2,
};

// ---------------------------------------------------------------------------
// 2. Liquidity source loaded from the repo fixture
// ---------------------------------------------------------------------------

function loadFixture(): FixtureLiquidityProvider {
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

// ---------------------------------------------------------------------------
// 3. Build the engine and run an intent
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const liquidity = loadFixture();

  // The engine accepts an injectable scorer so policy stays at the call site.
  const engine = new RoutingEngine({
    liquidity,
    scorer: new DefaultScorer(scoringConfig),
    graph: new RoutingGraph(),
  });

  const intent: RoutingIntent = {
    sourceChain: 'ethereum',
    sourceToken: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    destinationChain: 'optimism',
    destinationToken: '0x0b2c639c533813f4aa9d7837caf62653d097ff85',
    amount: 5_000_000_000n, // 5k USDC
    sender: '0x000000000000000000000000000000000000beef',
    recipient: '0x000000000000000000000000000000000000cafe',
  };

  const options: RoutingOptions = {
    maxHops: 3,
    topN: 5,
    minScoreThreshold: 0.4,
  };

  const result = engine.route(intent, options);

  if (result.status !== 'success') {
    console.error(`No route (${result.status}).`);
    for (const r of result.rejections) {
      console.error(`  rejected: ${r.reason}`);
    }
    process.exitCode = 1;
    return;
  }

  // Re-rank candidates under our custom policy for an explicit comparison with
  // the engine's built-in (same-config) ordering. With an injected scorer this
  // is a no-op, but it shows how to re-rank a candidate set ad-hoc.
  const ranked: RouteScored[] = rankRoutes(result.routes, scoringConfig);

  console.log('Latency-first ranking (speed weight = 0.6):');
  ranked.forEach((r, i) => {
    const hops = r.edges.map((h) => `${h.bridgeId}`).join(' -> ');
    console.log(
      `  ${i + 1}. ${hops.padEnd(28)} ` +
        `score=${r.score.total.toFixed(4)} ` +
        `(cost=${r.score.cost.toFixed(2)} speed=${r.score.speed.toFixed(2)} ` +
        `rel=${r.score.reliability.toFixed(2)} liq=${r.score.liquidity.toFixed(2)})`,
    );
  });
}

void main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
