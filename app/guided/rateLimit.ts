/**
 * In-process per-session rate limiter for the guided generation endpoint
 * (OD-13 S3). The repo had no rate limiting anywhere — this is the net-new
 * build the brief requires (§8), sized for a single-node SQLite deployment:
 * a sliding-window counter keyed by guided session id. Proportionate, not
 * distributed; the server action converts a rejection into a typed
 * rate_limited failure that preserves the student's work (A09).
 */

import { GuidedRateLimitError } from './errors'

/** Allowed generation starts per session per window. Defaults sized for the five-step flow plus safe retries. */
export const GENERATION_RATE_LIMIT = 10
export const GENERATION_RATE_WINDOW_MS = 60_000

const hits = new Map<string, number[]>()

export interface GuidedRateLimitOptions {
  limit?: number
  windowMs?: number
  /** Injectable clock for tests. */
  now?: number
}

/**
 * Counts one generation start for `key`. Throws GuidedRateLimitError — with
 * the time until the window frees up — once the session exceeds its allowance
 * within the sliding window.
 */
export function checkGenerationRate(key: string, options: GuidedRateLimitOptions = {}): void {
  const limit = options.limit ?? GENERATION_RATE_LIMIT
  const windowMs = options.windowMs ?? GENERATION_RATE_WINDOW_MS
  const now = options.now ?? Date.now()

  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs)
  if (recent.length >= limit) {
    const retryAfterMs = Math.max(1, windowMs - (now - (recent[0] ?? now)))
    throw new GuidedRateLimitError(retryAfterMs)
  }
  recent.push(now)
  hits.set(key, recent)
}

/** Test-only: forget every counter so suites start from a clean window. */
export function resetGenerationRate(): void {
  hits.clear()
}
