/**
 * @arc-route/types — Core type definitions for the Arc Route protocol.
 *
 * These types describe the full lifecycle of a cross-chain transfer routed to
 * the Arc chain: from an expressed {@link TransferIntent}, through graph
 * discovery, simulation, scoring, atomic execution, and validator settlement.
 *
 * Everything here is pure data — no behavior. Other packages (@arc-route/graph,
 * @arc-route/scoring, @arc-route/execution, @arc-route/routing-engine) operate
 * on these types.
 */

// ---------------------------------------------------------------------------
// Chains & bridges
// ---------------------------------------------------------------------------

/**
 * A canonical, lowercase identifier for every chain the protocol can touch.
 * The Arc settlement chain is always the terminal destination of a route.
 *
 * `robinhood` (Robinhood Chain, EVM L2, chainId 4663) is the launch chain for
 * the $ROUTE token via the Pons launchpad.
 */
export type ChainId =
  | "ethereum"
  | "base"
  | "robinhood"
  | "arbitrum"
  | "optimism"
  | "polygon"
  | "avalanche"
  | "bnb"
  | "hyperevm"
  | "arc";

/**
 * Identifier for a bridge implementation backing a {@link RouteHop}.
 * `circle-cctp` is the canonical burn/mint path for USDC.
 */
export type BridgeId =
  | "hyperlane"
  | "layerzero"
  | "debridge"
  | "wormhole"
  | "circle-cctp";

// ---------------------------------------------------------------------------
// Transfer intent
// ---------------------------------------------------------------------------

/**
 * The user's expressed desire to move value into Arc. This is the input to the
 * routing engine. The `id` is assigned by the ingress layer (SDK or API) and
 * must be globally unique; downstream stages key off of it.
 *
 * `amount` is in the smallest unit of `sourceToken` (wei / lamports / etc.).
 */
export interface TransferIntent {
  id: string;
  sourceChain: ChainId;
  /** Token address/mint, or a canonical symbol resolved upstream. */
  sourceToken: string;
  /** Terminal destination. Always "arc" for v1 of the protocol. */
  destinationChain: ChainId;
  destinationToken: string;
  amount: bigint;
  sender: string;
  recipient: string;
  /** Optional unix-second deadline after which the intent is invalid. */
  deadline?: number;
}

// ---------------------------------------------------------------------------
// Routing graph & routes
// ---------------------------------------------------------------------------

/**
 * A node in the routing graph: a (chain, token) pair. Two nodes are connected
 * by an edge when a bridge can move value between them.
 */
export interface GraphNode {
  chainId: ChainId;
  token: string;
}

/**
 * A single bridge's reported liquidity at a (chain, token) position.
 * `depth` is a normalized 0..1 score reflecting order-book / pool depth.
 */
export interface LiquidityInfo {
  bridgeId: BridgeId;
  chain: ChainId;
  token: string;
  available: bigint;
  depth: number;
}

/**
 * A directed edge in the routing graph representing one bridge linking two
 * (chain, token) nodes, annotated with the liquidity currently available.
 */
export interface GraphEdge {
  bridgeId: BridgeId;
  from: GraphNode;
  to: GraphNode;
  liquidity: LiquidityInfo;
}

/**
 * One leg of a {@link Route}. Costs and latency are the bridge's own estimates;
 * `reliabilityScore` is derived from historical success rates.
 */
export interface RouteHop {
  bridgeId: BridgeId;
  fromChain: ChainId;
  toChain: ChainId;
  estimatedGasCost: bigint;
  estimatedBridgeFee: bigint;
  estimatedLatencyMs: number;
  reliabilityScore: number;
}

/**
 * A complete, ordered path from a source chain to Arc, with rolled-up totals
 * and scoring signals. The `confidence` field reflects how much of the route's
 * data was simulated vs. estimated.
 */
export interface Route {
  id: string;
  hops: RouteHop[];
  totalCost: bigint;
  totalLatencyMs: number;
  reliabilityScore: number;
  liquidityScore: number;
  confidence: number;
}

// ---------------------------------------------------------------------------
// Execution lifecycle
// ---------------------------------------------------------------------------

/**
 * The state machine a route moves through during execution. The non-terminal
 * states are `pending`, `simulating`, `scoring`, `committed`, `executing`,
 * `settling`. Terminal states are `settled`, `failed`, `refunded`.
 */
export type ExecutionStatus =
  | "pending"
  | "simulating"
  | "scoring"
  | "committed"
  | "executing"
  | "settling"
  | "settled"
  | "failed"
  | "refunded";

/**
 * The outcome of an executed route. `txHashes` is the ordered list of on-chain
 * transactions across all hops. `error` is present only when `status` is
 * `failed` or `refunded`.
 */
export interface ExecutionResult {
  routeId: string;
  status: ExecutionStatus;
  txHashes: string[];
  settledAmount: bigint;
  settledAt?: number;
  error?: string;
}

// ---------------------------------------------------------------------------
// Simulation & scoring
// ---------------------------------------------------------------------------

/**
 * The output of a dry-run simulation of a candidate route. `feasible` is false
 * when any hop cannot be satisfied (e.g. insufficient liquidity). When
 * infeasible, the numeric estimates are best-effort and should not be trusted.
 */
export interface SimulationResult {
  routeId: string;
  feasible: boolean;
  estimatedOutput: bigint;
  estimatedGas: bigint;
  estimatedSlippage: number;
  failureProbability: number;
}

/**
 * Weights for the {@link RouteScorer}. They need not sum to 1 (they are
 * normalized internally), but sensible defaults are provided in
 * {@link DEFAULT_SCORING_WEIGHTS}.
 */
export interface ScoringWeights {
  /** Default 0.25 */
  cost: number;
  /** Default 0.20 */
  speed: number;
  /** Default 0.35 */
  reliability: number;
  /** Default 0.20 */
  liquidity: number;
}

// ---------------------------------------------------------------------------
// Validators & settlement
// ---------------------------------------------------------------------------

/** A registered protocol validator. `active` gates signature eligibility. */
export interface Validator {
  id: string;
  address: string;
  stake: bigint;
  active: boolean;
}

/** A single validator's signature over a route's settlement payload. */
export interface ValidatorSignature {
  validatorId: string;
  signature: string;
}

/**
 * Cryptographic proof that a route settled on Arc, signed by a quorum of
 * validators. This is what a relayer submits back to the source chain to
 * release / finalize funds.
 */
export interface SettlementProof {
  routeId: string;
  validatorSignatures: ValidatorSignature[];
  finalizedAt: number;
  blockHeight: number;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

/**
 * Tunable knobs for the routing engine. The defaults in {@link DEFAULT_CONFIG}
 * are conservative and suitable for production.
 */
export interface RouterConfig {
  /** Maximum number of hops permitted in a discovered route. */
  maxHops: number;
  scoringWeights: ScoringWeights;
  /** Minimum reliability for a route to be considered. */
  minReliability: number;
  /** Maximum acceptable slippage (0..1) before a route is rejected. */
  maxSlippage: number;
  /** Soft wall-clock budget for the full routing decision, in ms. */
  deadlineMs: number;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

/** Sensible default scoring weights. They sum to 1.0. */
export const DEFAULT_SCORING_WEIGHTS: Readonly<ScoringWeights> = Object.freeze({
  cost: 0.25,
  speed: 0.2,
  reliability: 0.35,
  liquidity: 0.2,
});

/** Default scoring weights, mutable copy for callers that want to tweak. */
export function defaultScoringWeights(): ScoringWeights {
  return { ...DEFAULT_SCORING_WEIGHTS };
}

/** Conservative production defaults for the routing engine. */
export const DEFAULT_CONFIG: Readonly<RouterConfig> = Object.freeze({
  maxHops: 3,
  scoringWeights: DEFAULT_SCORING_WEIGHTS,
  minReliability: 0.9,
  maxSlippage: 0.01,
  deadlineMs: 5_000,
});

/** Mutable copy of {@link DEFAULT_CONFIG} for callers that want to tweak. */
export function defaultConfig(): RouterConfig {
  return {
    maxHops: DEFAULT_CONFIG.maxHops,
    scoringWeights: defaultScoringWeights(),
    minReliability: DEFAULT_CONFIG.minReliability,
    maxSlippage: DEFAULT_CONFIG.maxSlippage,
    deadlineMs: DEFAULT_CONFIG.deadlineMs,
  };
}
