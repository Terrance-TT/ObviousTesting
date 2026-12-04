/**
 * The AutoRun retry policy, extracted as a pure async loop so it is testable
 * without a DOM: the component renders the states this produces.
 *
 * Server-side dedupe in ensureRunAction makes every attempt safe — a retry may
 * return an already-created run id, never mint a second run. After the attempt
 * budget is spent the raw error is reported instead of thrown, so the caller
 * can show the friendly still-working state rather than a stack trace.
 */

/** Automatic attempts before the friendly state takes over: 1 initial + 2 retries. */
export const AUTORUN_MAX_ATTEMPTS = 3
/** Base delay between attempts in milliseconds; attempt n waits BASE * 2^(n-1). */
export const AUTORUN_BACKOFF_BASE_MS = 1500

/** Delay after attempt n, in milliseconds: 1.5s, then 3s. */
export function autorunBackoffMs(attempt: number): number {
  return AUTORUN_BACKOFF_BASE_MS * 2 ** (attempt - 1)
}

export type EnsureRun = (reflectionId: string) => Promise<string>

/**
 * Calls `ensureRun` up to AUTORUN_MAX_ATTEMPTS times with exponential backoff
 * between failures. Resolves with the run id on the first success; on final
 * failure it rejects with the last error — the component catches and renders
 * the friendly state.
 */
export async function runWithRetry(reflectionId: string, ensureRun: EnsureRun): Promise<string> {
  for (let attempt = 1; attempt <= AUTORUN_MAX_ATTEMPTS; attempt++) {
    try {
      return await ensureRun(reflectionId)
    } catch (error) {
      if (attempt === AUTORUN_MAX_ATTEMPTS) {
        throw error
      }
      await new Promise((resolve) => setTimeout(resolve, autorunBackoffMs(attempt)))
    }
  }
  // Unreachable: the loop either returns or throws on its last attempt.
  throw new Error('unreachable')
}
