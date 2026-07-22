/**
 * @arc-route/shared — Cross-cutting utilities shared across the protocol.
 *
 * This package intentionally has zero dependencies (other than @arc-route/types)
 * so it can be depended on by every other package without pulling in weight.
 * It provides:
 *   - protocol constants
 *   - a structured {@link Logger} interface and a no-op/console default
 *   - a typed {@link Emitter} (minimal event emitter)
 *   - error hierarchy rooted at {@link ArcRouteError}
 *   - hex / big-endian byte encoding helpers used for hashes & signatures
 */

import type { ExecutionStatus } from "@arc-route/types";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Default per-operation timeout (ms) for network/bridge calls. */
export const DEFAULT_TIMEOUT_MS = 30_000;

/** Default upper bound on route hop count. Matches DEFAULT_CONFIG.maxHops. */
export const DEFAULT_MAX_HOPS = 3;

/** Hard ceiling on hops. Enforced to keep the search space finite. */
export const HARD_MAX_HOPS = 6;

/** Quorum fraction (of active stake) required to finalize settlement. */
export const SETTLEMENT_QUORUM = 2 / 3;

/** Default request timeout for SDK HTTP calls (ms). */
export const DEFAULT_HTTP_TIMEOUT_MS = 15_000;

/** User-agent sent by the SDK/clients. */
export const USER_AGENT = "@arc-route/sdk/0.1.0";

/** Ordered lifecycle of a route, excluding terminal states. */
export const ACTIVE_STATUSES: readonly ExecutionStatus[] = [
  "pending",
  "simulating",
  "scoring",
  "committed",
  "executing",
  "settling",
] as const;

/** Terminal statuses — once reached, a route never transitions again. */
export const TERMINAL_STATUSES: readonly ExecutionStatus[] = [
  "settled",
  "failed",
  "refunded",
] as const;

/** Returns true when the status is terminal (no further transitions). */
export function isTerminalStatus(status: ExecutionStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Returns true when the status is still active (non-terminal). */
export function isActiveStatus(status: ExecutionStatus): boolean {
  return ACTIVE_STATUSES.includes(status);
}

// ---------------------------------------------------------------------------
// Logger
// ---------------------------------------------------------------------------

/** Log severity, mirroring conventional levels. */
export type LogLevel = "trace" | "debug" | "info" | "warn" | "error";

/**
 * Structured logger interface used throughout the protocol. Implementations
 * are free to forward to pino, winston, console, etc. Context is an optional
 * bag of fields attached to every log line for a given scope.
 */
export interface Logger {
  trace(msg: string, context?: Record<string, unknown>): void;
  debug(msg: string, context?: Record<string, unknown>): void;
  info(msg: string, context?: Record<string, unknown>): void;
  warn(msg: string, context?: Record<string, unknown>): void;
  error(msg: string, context?: Record<string, unknown>): void;
  /** Create a child logger that prepends `scope` to every message. */
  child(scope: string): Logger;
}

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
};

/** A logger that writes to the global `console`. No-op when `level` is muted. */
export class ConsoleLogger implements Logger {
  private readonly scope: string;
  private readonly minPriority: number;

  constructor(scope = "arc-route", level: LogLevel = "info") {
    this.scope = scope;
    this.minPriority = LEVEL_PRIORITY[level];
  }

  private emit(level: LogLevel, msg: string, context?: Record<string, unknown>): void {
    if (LEVEL_PRIORITY[level] < this.minPriority) return;
    const prefix = `[${this.scope}]`;
    // eslint-disable-next-line no-console
    const sink = console[level === "trace" || level === "debug" ? "log" : level];
    if (context && Object.keys(context).length > 0) {
      sink(prefix, msg, context);
    } else {
      sink(prefix, msg);
    }
  }

  trace(msg: string, context?: Record<string, unknown>): void {
    this.emit("trace", msg, context);
  }
  debug(msg: string, context?: Record<string, unknown>): void {
    this.emit("debug", msg, context);
  }
  info(msg: string, context?: Record<string, unknown>): void {
    this.emit("info", msg, context);
  }
  warn(msg: string, context?: Record<string, unknown>): void {
    this.emit("warn", msg, context);
  }
  error(msg: string, context?: Record<string, unknown>): void {
    this.emit("error", msg, context);
  }

  child(scope: string): Logger {
    return new ConsoleLogger(`${this.scope}:${scope}`);
  }
}

/** A logger that discards everything. Useful for tests / hot paths. */
export const noopLogger: Logger = {
  trace() {},
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return noopLogger;
  },
};

// ---------------------------------------------------------------------------
// Typed event emitter
// ---------------------------------------------------------------------------

/**
 * Minimal, strongly-typed event emitter. The `Events` map describes the event
 * name → payload relationship. Listeners are invoked synchronously on emit.
 */
export interface Emitter<Events extends Record<string, unknown>> {
  on<K extends keyof Events & string>(event: K, listener: (payload: Events[K]) => void): () => void;
  off<K extends keyof Events & string>(event: K, listener: (payload: Events[K]) => void): void;
  emit<K extends keyof Events & string>(event: K, payload: Events[K]): void;
  /** Remove every listener for `event`, or all listeners if omitted. */
  clear(event?: keyof Events & string): void;
}

/** Generic emitter implementation. The returned `on` handle unsubscribes. */
export class TypedEmitter<Events extends Record<string, unknown>> implements Emitter<Events> {
  private readonly listeners = new Map<keyof Events & string, Set<(payload: unknown) => void>>();

  on<K extends keyof Events & string>(
    event: K,
    listener: (payload: Events[K]) => void,
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    const wrapped = listener as (payload: unknown) => void;
    set.add(wrapped);
    return () => this.off(event, listener);
  }

  off<K extends keyof Events & string>(event: K, listener: (payload: Events[K]) => void): void {
    const set = this.listeners.get(event);
    if (!set) return;
    set.delete(listener as (payload: unknown) => void);
  }

  emit<K extends keyof Events & string>(event: K, payload: Events[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    // Iterate over a snapshot so listeners may unsubscribe during emit.
    for (const fn of [...set]) {
      try {
        fn(payload);
      } catch {
        // A throwing listener must not break sibling listeners or the emitter.
      }
    }
  }

  clear(event?: keyof Events & string): void {
    if (event) {
      this.listeners.delete(event);
    } else {
      this.listeners.clear();
    }
  }
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/** Optional structured fields attached to protocol errors. */
export interface ArcRouteErrorContext {
  [key: string]: unknown;
}

/** Root of the protocol error hierarchy. Carries a code + optional context. */
export class ArcRouteError extends Error {
  readonly code: string;
  readonly context?: ArcRouteErrorContext;

  constructor(message: string, code = "ARC_ROUTE_ERROR", context?: ArcRouteErrorContext) {
    super(message);
    this.name = "ArcRouteError";
    this.code = code;
    if (context) this.context = context;
    // Restore prototype chain for ES5 targets / cross-realm instanceof.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Thrown when no viable route can be discovered or scored above threshold. */
export class RoutingError extends ArcRouteError {
  constructor(message: string, context?: ArcRouteErrorContext) {
    super(message, "ROUTING_ERROR", context);
    this.name = "RoutingError";
  }
}

/** Thrown when a route execution fails or cannot be committed. */
export class ExecutionError extends ArcRouteError {
  constructor(message: string, context?: ArcRouteErrorContext) {
    super(message, "EXECUTION_ERROR", context);
    this.name = "ExecutionError";
  }
}

/** Thrown when validator settlement fails to reach quorum. */
export class SettlementError extends ArcRouteError {
  constructor(message: string, context?: ArcRouteErrorContext) {
    super(message, "SETTLEMENT_ERROR", context);
    this.name = "SettlementError";
  }
}

/** Thrown when a simulation reports an infeasible route. */
export class SimulationError extends ArcRouteError {
  constructor(message: string, context?: ArcRouteErrorContext) {
    super(message, "SIMULATION_ERROR", context);
    this.name = "SimulationError";
  }
}

/** Returns true if `err` is part of the ArcRoute error hierarchy. */
export function isArcRouteError(err: unknown): err is ArcRouteError {
  return err instanceof ArcRouteError;
}

// ---------------------------------------------------------------------------
// Hex / encoding utilities
// ---------------------------------------------------------------------------

const HEX_LOWER = "0123456789abcdef";

/**
 * Validates and normalizes a hex string. Accepts both `0x`-prefixed and bare
 * hex; returns the lowercase `0x`-prefixed form. Throws on non-hex input.
 */
export function normalizeHex(value: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new ArcRouteError("empty hex value", "INVALID_HEX");
  }
  const stripped = value.startsWith("0x") || value.startsWith("0X") ? value.slice(2) : value;
  if (stripped.length % 2 !== 0) {
    throw new ArcRouteError(`hex value has odd length: ${value}`, "INVALID_HEX");
  }
  if (!/^[0-9a-fA-F]*$/.test(stripped)) {
    throw new ArcRouteError(`non-hex characters in value: ${value}`, "INVALID_HEX");
  }
  return `0x${stripped.toLowerCase()}`;
}

/** True when `value` is a valid (possibly un-prefixed) hex string. */
export function isHex(value: string): boolean {
  try {
    normalizeHex(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Converts a byte array to a lowercase `0x`-prefixed hex string.
 * Operates on `Uint8Array` to avoid pulling in Node's Buffer type.
 */
export function bytesToHex(bytes: Uint8Array): string {
  let out = "0x";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i] ?? 0;
    out += HEX_LOWER[b >> 4]! + HEX_LOWER[b & 0xf]!;
  }
  return out;
}

/**
 * Converts a `0x`-prefixed or bare hex string to a byte array. Throws on
 * invalid input (odd length / non-hex chars).
 */
export function hexToBytes(hex: string): Uint8Array {
  const normalized = normalizeHex(hex).slice(2);
  const out = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < out.length; i++) {
    const hi = Number.parseInt(normalized[i * 2] ?? "", 16);
    const lo = Number.parseInt(normalized[i * 2 + 1] ?? "", 16);
    if (Number.isNaN(hi) || Number.isNaN(lo)) {
      throw new ArcRouteError(`invalid hex byte at offset ${i * 2}`, "INVALID_HEX");
    }
    out[i] = (hi << 4) | lo;
  }
  return out;
}

/**
 * Concatenates multiple byte arrays into one. Used to assemble signing payloads
 * from several fields without allocations beyond the final buffer.
 */
export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

/**
 * A small, synchronous, dependency-free SHA-256 built on the Web Crypto
 * `SubtleCrypto` digest primitive. Resolves to a `Uint8Array` digest.
 *
 * Note: this is async because the underlying primitive is async in all runtimes
 * that implement it.
 */
export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const crypto = globalThis.crypto;
  if (!crypto?.subtle) {
    throw new ArcRouteError("Web Crypto subtle digest unavailable", "NO_CRYPTO");
  }
  const digest = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(digest);
}

// ---------------------------------------------------------------------------
// Misc utilities
// ---------------------------------------------------------------------------

/**
 * Generates a reasonably unique id. Uses `crypto.randomUUID` when available
 * (Node 19+/browsers), falling back to a timestamp+random concatenation.
 */
export function createId(prefix = ""): string {
  const uuid =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}_${uuid}` : uuid;
}

/** Clamps `n` into the inclusive `[min, max]` range. */
export function clamp(n: number, min: number, max: number): number {
  if (Number.isNaN(n)) return min;
  return n < min ? min : n > max ? max : n;
}

/**
 * Defensive sleep helper. Always resolves after `ms` (or rejects if aborted).
 * The returned promise is rejectable on `AbortSignal` for cooperative cancel.
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new ArcRouteError("aborted", "ABORTED"));
      return;
    }
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new ArcRouteError("aborted", "ABORTED"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Wraps a promise so it rejects with an {@link ArcRouteError} if it does not
 * settle within `ms`. Useful for hardening network/bridge calls.
 */
export async function withTimeout<T>(task: Promise<T> | (() => Promise<T>), ms: number): Promise<T> {
  const promise = typeof task === "function" ? task() : task;
  const timer = new Promise<never>((_, reject) => {
    setTimeout(
      () => reject(new ArcRouteError(`operation timed out after ${ms}ms`, "TIMEOUT")),
      ms,
    );
  });
  return Promise.race([promise, timer]);
}
