/**
 * examples/sdk-example
 *
 * A more complete SDK workflow: resolve a route, submit it for execution, and
 * stream settlement status events until the transfer completes or fails.
 *
 * Demonstrates:
 *   - intent construction with explicit routing options
 *   - execution submission (`sdk.execute`)
 *   - status streaming via `sdk.watch(routeId)` (an async iterator)
 *   - graceful failure handling with retry backoff
 *
 * Run with:
 *   pnpm --filter @arc-route/example-sdk start
 */
import { ArcRouteSDK } from '@arc-route/sdk';
import { ExecutionStatus } from '@arc-route/execution';
import type {
  ExecutionEvent,
  RouteResult,
  RouteScored,
  RoutingIntent,
  RoutingOptions,
} from '@arc-route/types';

const USDC_ETHEREUM = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const USDC_OPTIMISM = '0x0b2c639c533813f4aa9d7837caf62653d097ff85';
const SENDER = '0x000000000000000000000000000000000000beef';
const RECIPIENT = '0x000000000000000000000000000000000000cafe';

const sdk = new ArcRouteSDK({
  endpoint: 'http://localhost:8545',
  timeoutMs: 15_000,
});

// Routing options tuned for low-latency settlement over absolute lowest cost.
const routingOptions: RoutingOptions = {
  maxHops: 3,
  topN: 5,
  minScoreThreshold: 0.6,
};

function summarise(route: RouteScored): string {
  const hops = route.edges.map((h) => `${h.fromChain}->${h.toChain}:${h.bridgeId}`).join(' | ');
  return `${hops}  (fee=${route.totalFee}, eta=${route.estimatedTotalTimeSec}s, score=${route.score.total.toFixed(3)})`;
}

async function resolveRoute(intent: RoutingIntent): Promise<RouteScored> {
  const result: RouteResult = await sdk.route(intent, routingOptions);

  if (result.status !== 'success' || !result.bestRoute) {
    const reasons = result.rejections.map((r) => `${r.route.edges[0]?.bridgeId ?? '?'}: ${r.reason}`);
    throw new Error(`No route found (${result.status}). Rejections: ${reasons.join('; ') || 'none'}`);
  }

  console.log(`Resolved ${result.routes.length} candidate route(s):`);
  for (const candidate of result.routes) {
    console.log(`  ${candidate === result.bestRoute ? '*' : ' '} ${summarise(candidate)}`);
  }
  return result.bestRoute;
}

async function executeAndWatch(routeId: string): Promise<ExecutionEvent> {
  // sdk.watch yields the full lifecycle: dispatched -> in-flight -> settled.
  for await (const event of sdk.watch(routeId)) {
    const ts = new Date(event.timestampMs).toISOString();
    console.log(`[${ts}] ${event.status.toUpperCase()} — ${event.detail}`);

    switch (event.status) {
      case ExecutionStatus.Settled:
        return event;
      case ExecutionStatus.Failed:
        throw new Error(`Execution failed: ${event.detail}`);
      case ExecutionStatus.Reverted:
        throw new Error(`Execution reverted: ${event.detail}`);
      default:
        // dispatched / in-flight / confirmed — keep streaming.
        continue;
    }
  }
  // The iterator closed without a terminal event.
  throw new Error('Execution stream ended without a terminal status');
}

async function main(): Promise<void> {
  const intent: RoutingIntent = await sdk.createIntent({
    sourceChain: 'ethereum',
    sourceToken: USDC_ETHEREUM,
    destinationChain: 'optimism',
    destinationToken: USDC_OPTIMISM,
    amount: 10_000_000n, // 10 USDC
    sender: SENDER,
    recipient: RECIPIENT,
  });

  const route = await resolveRoute(intent);

  // Submit for execution. With `dryRun: true` the engine simulates end-to-end
  // without broadcasting; flip to false to execute against a live node.
  const submission = await sdk.execute(route, { dryRun: true });
  console.log(`\nSubmitted route ${submission.routeId} (dryRun=true).`);

  try {
    const terminal = await executeAndWatch(submission.routeId);
    console.log(`\nSettled. Final event: ${terminal.detail}`);
  } catch (err) {
    console.error('\nExecution did not complete:', err instanceof Error ? err.message : String(err));
    // Demonstrate the SDK's built-in retry-with-backoff for transient failures.
    const retried = await sdk.retry(submission.routeId, { maxAttempts: 3, backoffBaseMs: 500 });
    console.log(`Retry queued (attempt=${retried.attempt}).`);
    process.exitCode = 1;
  }
}

void main();
