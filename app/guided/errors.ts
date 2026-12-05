/**
 * Typed failures for the guided flow (OD-13 S3). Every error a caller can act
 * on has its own class — none of them leaks internal vocabulary or raw model
 * output into a student-facing message (A08/A09). The loop layer (app/guided
 * routes, S4) maps GuidedAuthorizationError to a 404 exactly like
 * app/loop/guards.ts does for foreign ids; the other classes map to their
 * own response shapes.
 */

/** A foreign or unknown guided session id — indistinguishable from a mistyped URL (404). */
export class GuidedAuthorizationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GuidedAuthorizationError'
  }
}

/**
 * A writer arrived with a session_version that is no longer current (A10).
 * The rejection never discards newer state — the stored row is left exactly
 * as the newer writer left it; the stale client re-reads and reapplies.
 */
export class GuidedStaleWriteError extends Error {
  constructor(
    public readonly currentVersion: number,
    public readonly expectedVersion: number,
  ) {
    super(`Stale write rejected: session is at version ${currentVersion}, the writer expected ${expectedVersion}`)
    this.name = 'GuidedStaleWriteError'
  }
}

/** An action the walkthrough's current state does not allow. */
export class GuidedFlowError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GuidedFlowError'
  }
}

/**
 * The flow cannot be served as configured — a live session without a Kimi
 * key, an unseeded item. Never a reason to switch providers silently (A15).
 */
export class GuidedConfigurationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GuidedConfigurationError'
  }
}

/** The per-session generation rate limit is exhausted; retry after the window. */
export class GuidedRateLimitError extends Error {
  constructor(
    public readonly retryAfterMs: number,
  ) {
    super(`Generation rate limit reached; retry in ${retryAfterMs}ms`)
    this.name = 'GuidedRateLimitError'
  }
}
