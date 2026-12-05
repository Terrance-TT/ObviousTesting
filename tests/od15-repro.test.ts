/**
 * OD-15 reproduction, written against the PRE-FIX head.
 *
 * The bug report: a provider call hung until the 90s ceiling aborted it, the
 * quick auto-attempts (1.5s/3s backoff) were sized for connection hiccups and
 * spent long before that first call returned, and once a failed run was
 * recorded nothing retried automatically — the student was stranded on a
 * dead-button screen.
 *
 * These tests pin the pre-fix behavior as the baseline the fix moves away from:
 * the quick budget cannot cover even ONE hung provider call, and when the loop
 * exhausts it, it never attempts again.
 */
import { describe, expect, it, vi } from 'vitest'
import { runWithRetry, autorunBackoffMs, AUTORUN_MAX_ATTEMPTS } from '../app/analyze/[reflectionId]/autoRunRetry'
import { KIMI_DEFAULT_TIMEOUT_MS } from '../app/analysis/kimi'

const TIMEOUT_MESSAGE = 'The operation was aborted due to timeout'

describe('OD-15 reproduction — quick retry budget vs a hung provider (pre-fix)', () => {
  it('the entire quick budget of backoff waits is smaller than ONE 90s provider call', () => {
    const quickBackoffWaits = [1, 2, 3, 4].map(autorunBackoffMs)
    const totalQuickBackoff = quickBackoffWaits.reduce((a, b) => a + b, 0)
    expect(KIMI_DEFAULT_TIMEOUT_MS).toBe(90_000)
    expect(totalQuickBackoff).toBeLessThan(KIMI_DEFAULT_TIMEOUT_MS)
  })

  it('a hung provider call exhausts the 3-attempt budget, and the loop never attempts again', async () => {
    vi.useFakeTimers()
    try {
      // Simulated hung provider: the call never resolves on its own; it only
      // rejects when the per-call 90s ceiling aborts it.
      const hungUntilAborted = () =>
        new Promise<string>((_, reject) => {
          setTimeout(() => reject(new Error(TIMEOUT_MESSAGE)), KIMI_DEFAULT_TIMEOUT_MS)
        })
      const ensureRun = vi.fn(hungUntilAborted)

      const settled = runWithRetry('ref-od15', ensureRun).catch((error) => error)

      // Enough fake time for three serialized 90s hangs plus both quick backoffs.
      await vi.advanceTimersByTimeAsync(3 * KIMI_DEFAULT_TIMEOUT_MS + 4_500)
      const error = (await settled) as Error
      expect(error.message).toBe(TIMEOUT_MESSAGE)
      expect(ensureRun).toHaveBeenCalledTimes(AUTORUN_MAX_ATTEMPTS)

      // The heart of the bug: after the budget is spent the loop is over —
      // no patient phase, no resumption. Any further waiting changes nothing.
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(ensureRun).toHaveBeenCalledTimes(AUTORUN_MAX_ATTEMPTS)
    } finally {
      vi.useRealTimers()
    }
  })
})
