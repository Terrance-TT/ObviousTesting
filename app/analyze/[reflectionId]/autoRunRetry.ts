/**
 * The AutoRun retry policy, extracted as a pure async loop so it is testable
 * without a DOM: the component renders the states this produces.
 *
 * Two phases (OD-15):
 * - QUICK — the original short attempts (1 initial + 2 retries, 1.5s/3s
 *   backoff). Sized for connection hiccups: its whole budget of waits is far
 *   smaller than one 90s provider call, so it must never be the phase that
 *   faces a hung provider.
 * - PATIENT — resumes automatic retries when a failed run is already recorded
 *   (a provider hang, say). Long, growing backoff, capped at a generous
 *   wall-clock budget that spans several full 90s calls.
 *
 * Server-side dedupe in ensureRunAction makes quick-phase attempts safe — a
 * retry may return an already-created run id, never mint a second run. After
 * the budget is spent the raw error is reported instead of thrown blind, so
 * the caller can show the friendly still-working state rather than a stack
 * trace.
 */

// --- Quick phase (OD-11, unchanged) ---

/** Automatic attempts before the friendly state takes over: 1 initial + 2 retries. */
export const AUTORUN_MAX_ATTEMPTS = 3
/** Base delay between attempts in milliseconds; attempt n waits BASE * 2^(n-1). */
export const AUTORUN_BACKOFF_BASE_MS = 1500

/** Delay after attempt n, in milliseconds: 1.5s, then 3s. */
export function autorunBackoffMs(attempt: number): number {
  return AUTORUN_BACKOFF_BASE_MS * 2 ** (attempt - 1)
}

// --- Patient phase (OD-15) ---

/** Patient resumable attempts after a failed run is recorded. The budget binds
 * before the attempt count: five serialized 90s calls plus their backoffs fit
 * inside the default budget, so a slow-but-recovering provider gets real room. */
export const PATIENT_MAX_ATTEMPTS = 6
/** Base delay for the patient phase; attempt n waits min(BASE * 2^(n-1), CAP). */
export const PATIENT_BACKOFF_BASE_MS = 15_000
/** Ceiling on one patient wait — the backoff grows but never exceeds 2 minutes. */
export const PATIENT_BACKOFF_MAX_MS = 120_000
/** Total wall-clock budget of the patient phase (in-flight attempts included):
 * generous enough to outlast several per-call 90s provider timeouts. */
export const PATIENT_BUDGET_MS = 10 * 60_000

/** Delay after attempt n of the patient phase: 15s, 30s, 60s, then 120s. */
export function patientBackoffMs(attempt: number, baseMs: number = PATIENT_BACKOFF_BASE_MS): number {
  return Math.min(baseMs * 2 ** (attempt - 1), PATIENT_BACKOFF_MAX_MS)
}

/** One retry phase: how many attempts, how long to wait between them, and the
 * wall-clock budget (in-flight attempt time included) the phase may spend.
 * budgetMs null means unbounded (the quick phase keeps its OD-11 shape). */
export interface RetryPhasePolicy {
  maxAttempts: number
  backoffMs: (attempt: number) => number
  budgetMs: number | null
}

/** The original quick attempts — for transient errors before any run exists. */
export const QUICK_PHASE_POLICY: RetryPhasePolicy = {
  maxAttempts: AUTORUN_MAX_ATTEMPTS,
  backoffMs: autorunBackoffMs,
  budgetMs: null,
}

/** The patient resumable retries — for when a failed run already exists. */
export const PATIENT_PHASE_POLICY: RetryPhasePolicy = {
  maxAttempts: PATIENT_MAX_ATTEMPTS,
  backoffMs: patientBackoffMs,
  budgetMs: PATIENT_BUDGET_MS,
}

/** Env overrides for the patient phase, in milliseconds/attempts; each invalid
 * or absent value logs and falls back to the default (mirrors kimiTimeoutMsFromEnv).
 * Plain data — the shape a server component computes and hands to a client one. */
export interface PatientPolicyConfig {
  maxAttempts: number
  backoffBaseMs: number
  budgetMs: number
}

/** The executable policy for a plain-data config. */
export function patientPolicyFromConfig(config: PatientPolicyConfig): RetryPhasePolicy {
  return {
    maxAttempts: config.maxAttempts,
    backoffMs: (attempt: number) => patientBackoffMs(attempt, config.backoffBaseMs),
    budgetMs: config.budgetMs,
  }
}

export function patientPolicyFromEnv(env: Record<string, string | undefined> = process.env): PatientPolicyConfig {
  const overrides: { maxAttempts?: number; backoffBaseMs?: number; budgetMs?: number } = {}
  const rawAttempts = env.ORBIT_PATIENT_MAX_ATTEMPTS
  if (rawAttempts !== undefined && rawAttempts.trim() !== '') {
    const parsed = Number(rawAttempts)
    if (Number.isInteger(parsed) && parsed >= 1) {
      overrides.maxAttempts = parsed
    } else {
      console.warn(`[autorun] ignoring invalid ORBIT_PATIENT_MAX_ATTEMPTS "${rawAttempts}" — using the default`)
    }
  }
  for (const [name, key] of [
    ['backoffBaseMs', 'ORBIT_PATIENT_BACKOFF_BASE_MS'],
    ['budgetMs', 'ORBIT_PATIENT_BUDGET_MS'],
  ] as const) {
    const raw = env[key]
    if (raw === undefined || raw.trim() === '') continue
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed > 0) {
      overrides[name] = parsed
    } else {
      console.warn(`[autorun] ignoring invalid ${key} "${raw}" — using the default`)
    }
  }
  return {
    maxAttempts: overrides.maxAttempts ?? PATIENT_MAX_ATTEMPTS,
    backoffBaseMs: overrides.backoffBaseMs ?? PATIENT_BACKOFF_BASE_MS,
    budgetMs: overrides.budgetMs ?? PATIENT_BUDGET_MS,
  }
}

export type EnsureRun = (reflectionId: string) => Promise<string>

/** Observability hooks for the caller's UI. All optional; never thrown from. */
export interface RetryHooks {
  /** An attempt is starting (1-based within the phase). */
  onAttemptStart?: (attempt: number) => void
  /** An attempt failed; the loop may still continue. */
  onAttemptFailed?: (attempt: number, error: unknown) => void
  /** The loop is about to wait before the next attempt. Return an AbortSignal
   * to let the caller skip the wait ("retry now"): once aborted, the wait ends
   * immediately and the next attempt starts right away. */
  onWaitStart?: (attempt: number) => AbortSignal | undefined
}

/** A wait that ends early when `signal` aborts (or after `ms`). */
function waitFor(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      return resolve()
    }
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

/**
 * Calls `ensureRun` up to `policy.maxAttempts` times, waiting
 * `policy.backoffMs(attempt)` between failures and giving up once
 * `policy.budgetMs` of wall-clock time (in-flight attempts included) is
 * spent. Resolves with the run id on the first success; on final failure it
 * rejects with the last error — the component catches and renders the honest
 * state. Between attempts, a budget-bounded loop never waits past its budget:
 * if the next backoff would not leave room for another attempt, it fails now.
 */
export async function runWithRetry(
  reflectionId: string,
  ensureRun: EnsureRun,
  policy: RetryPhasePolicy = QUICK_PHASE_POLICY,
  hooks: RetryHooks = {},
): Promise<string> {
  const startedAt = Date.now()
  let lastError: unknown
  for (let attempt = 1; attempt <= policy.maxAttempts; attempt++) {
    if (policy.budgetMs !== null && Date.now() - startedAt >= policy.budgetMs) {
      throw lastError ?? new Error('Retry budget exhausted')
    }
    hooks.onAttemptStart?.(attempt)
    try {
      return await ensureRun(reflectionId)
    } catch (error) {
      lastError = error
      hooks.onAttemptFailed?.(attempt, error)
      if (attempt === policy.maxAttempts) {
        throw error
      }
      const delay = policy.backoffMs(attempt)
      if (policy.budgetMs !== null && Date.now() - startedAt + delay >= policy.budgetMs) {
        throw error
      }
      await waitFor(delay, hooks.onWaitStart?.(attempt))
    }
  }
  // Unreachable: the loop either returns or throws on its last attempt.
  throw lastError ?? new Error('unreachable')
}
