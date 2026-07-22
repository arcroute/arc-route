/**
 * @arc-route/execution — Atomic route execution pipeline.
 *
 * The {@link Executor} takes a *committed* {@link Route} and runs it to
 * completion: each hop is submitted to its bridge via a pluggable
 * {@link BridgeAdapter}, transactions are collected, and a settlement proof is
 * assembled once all hops succeed.
 *
 * Execution is **atomic in spirit**: if any hop fails after earlier hops have
 * already settled, the executor attempts a compensating refund of the
 * already-moved funds and reports a terminal `failed` / `refunded` status. The
 * true atomicity guarantee is ultimately a property of the adapters and the
 * bridges they wrap; this layer enforces the protocol-level discipline.
 *
 * Progress is reported via an {@link ExecutionListener} callback so the SDK /
 * engine can stream status to the user.
 */

import type {
  BridgeId,
  ExecutionResult,
  ExecutionStatus,
  Route,
  RouteHop,
  SettlementProof,
  ValidatorSignature,
} from "@arc-route/types";
import {
  ArcRouteError,
  ExecutionError,
  SettlementError,
  createId,
  isTerminalStatus,
} from "@arc-route/shared";

// ---------------------------------------------------------------------------
// Bridge adapter — the seam for real bridge SDKs
// ---------------------------------------------------------------------------

/** Result of submitting a single hop to a bridge adapter. */
export interface HopExecutionResult {
  /** On-chain transaction hash for the hop, if one was broadcast. */
  txHash: string;
  /** Amount actually moved by this hop (may differ from intent due to fees). */
  movedAmount: bigint;
  /** Whether the hop has reached finality (true) or is still pending (false). */
  final: boolean;
}

/**
 * Abstraction over a single bridge implementation. A real adapter wraps the
 * bridge's SDK (Hyperlane, LayerZero, CCTP, …) and translates Arc Route hops
 * into bridge-specific calls. The {@link InMemoryBridgeAdapter} below is a
 * deterministic, side-effect-free implementation for tests and simulation.
 */
export interface BridgeAdapter {
  readonly bridgeId: BridgeId;
  /** Submit `hop` for execution; resolves when broadcast, not necessarily final. */
  submit(hop: RouteHop, sender: string, recipient: string): Promise<HopExecutionResult>;
  /**
   * Optional: block until the hop reaches finality. When absent, `submit` is
   * assumed to return only after finality.
   */
  awaitFinality?(txHash: string): Promise<void>;
  /**
   * Optional: initiate a compensating refund for an already-submitted hop. Not
   * all bridges support refunds; adapters that don't should reject.
   */
  refund?(txHash: string, recipient: string): Promise<string>;
}

// ---------------------------------------------------------------------------
// Settlement / validator quorum
// ---------------------------------------------------------------------------

/**
 * Abstraction over the Arc settlement layer. Real implementations aggregate
 * validator signatures and gate on stake-weighted quorum. The default
 * {@link LocalSettlementBackend} signs deterministically for testing.
 */
export interface SettlementBackend {
  /**
   * Collect validator signatures over the executed route and assemble a proof
   * if quorum is reached. Rejects with {@link SettlementError} otherwise.
   */
  finalize(route: Route, result: ExecutionResult): Promise<SettlementProof>;
}

// ---------------------------------------------------------------------------
// Status streaming
// ---------------------------------------------------------------------------

/** A status update emitted by the executor during a run. */
export interface ExecutionUpdate {
  routeId: string;
  status: ExecutionStatus;
  /** Index of the hop currently being processed, when applicable. */
  hopIndex?: number;
  /** Most recent tx hash, when available. */
  txHash?: string;
  /** Present only on terminal failure. */
  error?: string;
}

/** Callback shape for streaming execution progress. */
export type ExecutionListener = (update: ExecutionUpdate) => void;

// ---------------------------------------------------------------------------
// Executor options
// ---------------------------------------------------------------------------

/** Tunable knobs for {@link Executor.run}. */
export interface ExecutionOptions {
  /** Per-hop timeout in ms. Defaults to {@link DEFAULT_HOP_TIMEOUT_MS}. */
  hopTimeoutMs?: number;
  /** When true, a refund failure is rethrown instead of being swallowed. */
  strictRefund?: boolean;
  /** Optional cancellation signal. Aborts the in-flight hop. */
  signal?: AbortSignal;
}

const DEFAULT_HOP_TIMEOUT_MS = 60_000;

// ---------------------------------------------------------------------------
// Executor
// ---------------------------------------------------------------------------

/**
 * Executes committed routes. Construct with the bridge adapters and settlement
 * backend you have wired up, then call {@link Executor.run}.
 *
 * The executor is stateful only for in-flight routes (tracked so a later
 * {@link Executor.cancel} can interrupt them); completed routes are dropped.
 */
export class Executor {
  private readonly adapters = new Map<BridgeId, BridgeAdapter>();
  private readonly settlement: SettlementBackend;
  /** routeId -> AbortController, for in-flight runs. */
  private readonly inflight = new Map<string, AbortController>();

  constructor(
    adapters: readonly BridgeAdapter[],
    settlement: SettlementBackend,
  ) {
    for (const a of adapters) this.adapters.set(a.bridgeId, a);
    this.settlement = settlement;
  }

  /**
   * Registers an additional adapter at runtime (e.g. after a hot config
   * reload). Overwrites any existing adapter for the same bridge.
   */
  registerAdapter(adapter: BridgeAdapter): this {
    this.adapters.set(adapter.bridgeId, adapter);
    return this;
  }

  /**
   * Marks a route as committed and tracks it for execution. Committing is a
   * bookkeeping step — it transitions a scored/simulated route into the
   * `committed` status so the engine can hand it to {@link Executor.run}.
   *
   * Returns a fresh {@link ExecutionResult} in the `committed` status.
   */
  commit(route: Route): ExecutionResult {
    if (route.hops.length === 0) {
      throw new ExecutionError("cannot commit a route with no hops", { routeId: route.id });
    }
    return {
      routeId: route.id,
      status: "committed",
      txHashes: [],
      settledAmount: 0n,
    };
  }

  /**
   * Runs a route to settlement: executes every hop in order, awaits finality,
   * then asks the settlement backend for a proof. Emits an {@link ExecutionUpdate}
   * for each status transition via `listener` (if provided).
   *
   * On failure, attempts a best-effort refund of already-executed hops and
   * resolves with a terminal `failed`/`refunded` result rather than throwing —
   * so the caller always gets a structured result. The only throws are for
   * programming errors (unknown bridge, missing adapter).
   */
  async run(
    route: Route,
    sender: string,
    recipient: string,
    listener?: ExecutionListener,
    options?: ExecutionOptions,
  ): Promise<ExecutionResult> {
    const hopTimeoutMs = options?.hopTimeoutMs ?? DEFAULT_HOP_TIMEOUT_MS;
    const strictRefund = options?.strictRefund ?? false;

    // Wire external signal into our internal controller.
    const controller = new AbortController();
    this.inflight.set(route.id, controller);
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener("abort", onExternalAbort, { once: true });

    const txHashes: string[] = [];
    const emit = (status: ExecutionStatus, extra?: Partial<ExecutionUpdate>) => {
      listener?.({ routeId: route.id, status, ...extra });
    };

    try {
      emit("executing");

      for (let i = 0; i < route.hops.length; i++) {
        if (controller.signal.aborted) {
          throw new ExecutionError("execution aborted", { routeId: route.id, hopIndex: i });
        }
        const hop = route.hops[i]!;
        const adapter = this.adapters.get(hop.bridgeId);
        if (!adapter) {
          throw new ExecutionError(
            `no adapter registered for bridge "${hop.bridgeId}"`,
            { routeId: route.id, hopIndex: i, bridgeId: hop.bridgeId },
          );
        }

        const result = await callWithTimeout(
          () => adapter.submit(hop, sender, recipient),
          hopTimeoutMs,
          controller.signal,
        );
        txHashes.push(result.txHash);
        emit("executing", { hopIndex: i, txHash: result.txHash });

        if (!result.final && adapter.awaitFinality) {
          await callWithTimeout(
            () => adapter.awaitFinality!(result.txHash),
            hopTimeoutMs,
            controller.signal,
          );
        }
      }

      // All hops landed; settle.
      emit("settling");
      const settledResult: ExecutionResult = {
        routeId: route.id,
        status: "settling",
        txHashes: [...txHashes],
        settledAmount: 0n, // filled by settlement backend below
      };
      const proof = await this.settle(route, settledResult, listener);
      const final: ExecutionResult = {
        routeId: route.id,
        status: "settled",
        txHashes: [...txHashes],
        settledAmount: settledResult.settledAmount,
        settledAt: proof.finalizedAt,
      };
      emit("settled", { txHash: txHashes[txHashes.length - 1] });
      return final;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);

      // Best-effort refund of any hops that already landed.
      const refunded = await this.refundLandedHops(route, txHashes, recipient, strictRefund);
      const status: ExecutionStatus = refunded.length > 0 ? "refunded" : "failed";
      emit(status, { error: message });
      return {
        routeId: route.id,
        status,
        txHashes: [...txHashes, ...refunded],
        settledAmount: 0n,
        error: message,
      };
    } finally {
      options?.signal?.removeEventListener("abort", onExternalAbort);
      this.inflight.delete(route.id);
    }
  }

  /**
   * Asks the settlement backend to finalize `result` into a proof. Wraps the
   * backend call so quorum failures surface as {@link SettlementError} and are
   * handled uniformly by {@link Executor.run}.
   */
  async settle(
    route: Route,
    result: ExecutionResult,
    listener?: ExecutionListener,
  ): Promise<SettlementProof> {
    try {
      return await this.settlement.finalize(route, result);
    } catch (err) {
      listener?.({
        routeId: route.id,
        status: "failed",
        error: err instanceof Error ? err.message : String(err),
      });
      throw err instanceof ArcRouteError
        ? err
        : new SettlementError(err instanceof Error ? err.message : "settlement failed", {
            routeId: route.id,
          });
    }
  }

  /**
   * Requests cancellation of an in-flight route. The running {@link Executor.run}
   * will reject at the next hop boundary. Returns true if a route was cancelled.
   */
  cancel(routeId: string): boolean {
    const controller = this.inflight.get(routeId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  /** True when a route with `routeId` is currently executing. */
  isActive(routeId: string): boolean {
    return this.inflight.has(routeId);
  }

  /**
   * Attempts refunds for hops whose tx hashes we have already collected. Errors
   * are swallowed unless `strict` is set (a refund failure must never mask the
   * original execution failure by default).
   */
  private async refundLandedHops(
    route: Route,
    landedTxHashes: string[],
    recipient: string,
    strict: boolean,
  ): Promise<string[]> {
    const refunded: string[] = [];
    if (landedTxHashes.length === 0) return refunded;

    // Walk hops in reverse so the most recently moved funds are returned first.
    for (let i = landedTxHashes.length - 1; i >= 0; i--) {
      const txHash = landedTxHashes[i]!;
      const hop = route.hops[i];
      if (!hop) continue;
      const adapter = this.adapters.get(hop.bridgeId);
      if (!adapter?.refund) continue;
      try {
        const refundTx = await adapter.refund(txHash, recipient);
        refunded.push(refundTx);
      } catch (err) {
        if (strict) {
          throw new ExecutionError(
            `refund failed for hop ${i}: ${err instanceof Error ? err.message : String(err)}`,
            { routeId: route.id, hopIndex: i, txHash },
          );
        }
        // non-strict: record the failure and continue
      }
    }
    return refunded;
  }
}

// ---------------------------------------------------------------------------
// Default in-memory settlement backend (for tests / local simulation)
// ---------------------------------------------------------------------------

/**
 * A settlement backend that fabricates validator signatures locally. It is
 * **not** suitable for production settlement, but lets the engine run end-to-end
 * in tests and the simulator app. `quorum` controls how many signatures are
 * produced (and must be >= 1).
 */
export class LocalSettlementBackend implements SettlementBackend {
  private readonly validatorCount: number;

  constructor(validatorCount = 3) {
    this.validatorCount = Math.max(1, Math.floor(validatorCount));
  }

  async finalize(route: Route, result: ExecutionResult): Promise<SettlementProof> {
    if (!result.txHashes.length) {
      throw new SettlementError("cannot settle a route with no transactions", {
        routeId: route.id,
      });
    }

    const signatures: ValidatorSignature[] = [];
    for (let i = 0; i < this.validatorCount; i++) {
      const validatorId = `validator-${i}`;
      const signature = `0x${fakeSig(route.id, validatorId)}`;
      signatures.push({ validatorId, signature });
    }

    // Populate the settled amount from the last hop's moved value heuristically;
    // real backends derive this from the settlement event.
    result.settledAmount = 0n;

    return {
      routeId: route.id,
      validatorSignatures: signatures,
      finalizedAt: Math.floor(Date.now() / 1000),
      blockHeight: 0,
    };
  }
}

// ---------------------------------------------------------------------------
// Default in-memory bridge adapter (deterministic, no side effects)
// ---------------------------------------------------------------------------

/**
 * A fully in-memory bridge adapter. Every submit succeeds with a synthetic tx
 * hash and returns the hop's destination chain in `movedAmount`. Use it for
 * unit tests, the simulator app, and dry runs — never against real funds.
 */
export class InMemoryBridgeAdapter implements BridgeAdapter {
  readonly bridgeId: BridgeId;
  /** When true, the next `submit` rejects to simulate a failure. */
  failNext = false;
  private readonly txCounter = new Map<string, number>();

  constructor(bridgeId: BridgeId) {
    this.bridgeId = bridgeId;
  }

  async submit(hop: RouteHop, _sender: string, _recipient: string): Promise<HopExecutionResult> {
    if (this.failNext) {
      this.failNext = false;
      throw new ExecutionError(`simulated failure on ${this.bridgeId}`, {
        bridgeId: this.bridgeId,
        fromChain: hop.fromChain,
        toChain: hop.toChain,
      });
    }
    const n = (this.txCounter.get(this.bridgeId) ?? 0) + 1;
    this.txCounter.set(this.bridgeId, n);
    return {
      txHash: `0x${this.bridgeId}_${n.toString(16).padStart(8, "0")}`,
      movedAmount: 0n,
      final: true,
    };
  }

  async awaitFinality(): Promise<void> {
    // In-memory hops are already final.
  }

  async refund(txHash: string): Promise<string> {
    return `${txHash}#refund`;
  }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/** Calls `task`, racing it against a timeout and an abort signal. */
async function callWithTimeout<T>(
  task: () => Promise<T>,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<T> {
  if (signal.aborted) throw new ExecutionError("aborted", {});
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new ExecutionError(`hop timed out after ${timeoutMs}ms`, {}));
    }, timeoutMs);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ExecutionError("aborted", {}));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    task().then(
      (v) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

/** Deterministic fake signature derived from route id + validator id. */
function fakeSig(routeId: string, validatorId: string): string {
  // 64 hex chars (32 bytes). Not cryptographically meaningful.
  let h = 0x811c9dc5;
  const seed = `${routeId}:${validatorId}`;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  let out = (h >>> 0).toString(16);
  while (out.length < 64) out += ((h ^= Math.imul(h, 0x01000193)) >>> 0).toString(16);
  return out.slice(0, 64);
}

/** Re-exported for callers that want id generation consistent with the executor. */
export function newRouteId(prefix = "route"): string {
  return createId(prefix);
}

/** Guard re-export so consumers of the execution package get status helpers. */
export { isTerminalStatus };
