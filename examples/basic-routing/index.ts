/**
 * examples/basic-routing
 *
 * Minimal end-to-end routing example using the high-level `@arc-route/sdk`.
 *
 * Flow:
 *   1. Configure the SDK against a local arc-route node.
 *   2. Build a routing intent (source -> destination transfer).
 *   3. Resolve a route for that intent.
 *   4. Print the chosen hops, fees and score.
 *
 * Run with:
 *   pnpm --filter @arc-route/example-basic-routing start
 */
import { ArcRouteSDK } from '@arc-route/sdk';
import type { RouteResult, RoutingIntent } from '@arc-route/types';

// Mainnet USDC addresses used for readability. Replace with your own
// sender/recipient before executing on a live network.
const USDC_ETHEREUM = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const ARC_USDC = 'arcUSDC';
const SENDER = '0x000000000000000000000000000000000000beef';
const RECIPIENT = '0x000000000000000000000000000000000000cafe';

const sdk = new ArcRouteSDK({
  endpoint: 'http://localhost:8545',
  // Offline-friendly default: the SDK still resolves routes from its local
  // liquidity cache when no RPC is reachable.
  timeoutMs: 10_000,
});

async function main(): Promise<void> {
  // 1. Construct the intent. `amount` is in atomic units (6 decimals for USDC),
  //    so 1_000_000n == 1 USDC.
  const intent: RoutingIntent = await sdk.createIntent({
    sourceChain: 'ethereum',
    sourceToken: USDC_ETHEREUM,
    destinationChain: 'arc',
    destinationToken: ARC_USDC,
    amount: 1_000_000n, // 1 USDC
    sender: SENDER,
    recipient: RECIPIENT,
  });

  console.log('Intent created:');
  console.log(`  ${intent.sourceChain} (${intent.sourceToken})`);
  console.log(`  -> ${intent.destinationChain} (${intent.destinationToken})`);
  console.log(`  amount=${intent.amount.toString()} sender=${intent.sender}`);

  try {
    // 2. Resolve a route. The SDK delegates to the routing-engine and returns
    //    a ranked list plus the best candidate.
    const result: RouteResult = await sdk.route(intent, {
      maxHops: 3,
      topN: 3,
    });

    if (result.status !== 'success' || !result.bestRoute) {
      console.error(`\nNo route available (status=${result.status}).`);
      console.error(`Rejections: ${result.rejections.map((r) => r.reason).join(', ') || 'none'}`);
      process.exitCode = 1;
      return;
    }

    // 3. Summarise the chosen route.
    const best = result.bestRoute;
    console.log('\nBest route selected:');
    for (const hop of best.edges) {
      console.log(
        `  [${hop.index}] ${hop.fromChain} -> ${hop.toChain} via ${hop.bridgeId} ` +
          `(fee=${hop.fee} bps, ~${hop.estimatedTimeSec}s, slip=${hop.priceImpactBps} bps)`,
      );
    }
    console.log(
      `\nTotal fee: ${best.totalFee} | ETA: ${best.estimatedTotalTimeSec}s | score=${best.score.total.toFixed(4)}`,
    );
    console.log(`\n${result.routes.length} candidate(s) considered.`);
  } catch (err) {
    console.error('Routing failed:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

void main();
