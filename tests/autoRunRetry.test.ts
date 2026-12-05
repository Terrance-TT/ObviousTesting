/** Tests for the AutoRun retry policy (OD-11): automatic retries with backoff,
 * final failure surfaces the raw error for the friendly state to replace.
 * OD-15 adds the patient resumable phase: budget, growing backoff, its
 * interaction with the per-call 90s provider timeout, and skippable waits. */
import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest'
import {
  runWithRetry,
  autorunBackoffMs,
  AUTORUN_MAX_ATTEMPTS,
  AUTORUN_BACKOFF_BASE_MS,
  patientBackoffMs,
  patientPolicyFromConfig,
  patientPolicyFromEnv,
  PATIENT_BACKOFF_BASE_MS,
  PATIENT_BACKOFF_MAX_MS,
  PATIENT_BUDGET_MS,
  PATIENT_MAX_ATTEMPTS,
  PATIENT_PHASE_POLICY,
  QUICK_PHASE_POLICY,
} from '../app/analyze/[reflectionId]/autoRunRetry'
import { KIMI_DEFAULT_TIMEOUT_MS } from '../app/analysis/kimi'

describe('runWithRetry — AutoRun retry policy (OD-11)', () => {
  it('returns the run id on the first successful attempt', async () => {
    const ensureRun = vi.fn().mockResolvedValue('run-1')
    await expect(runWithRetry('ref-1', ensureRun)).resolves.toBe('run-1')
    expect(ensureRun).toHaveBeenCalledTimes(1)
    expect(ensureRun).toHaveBeenCalledWith('ref-1')
  })

  it('retries transient failures and succeeds — server-side dedupe makes this safe', async () => {
    const ensureRun = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue('run-already-created')
    await expect(runWithRetry('ref-1', ensureRun)).resolves.toBe('run-already-created')
    expect(ensureRun).toHaveBeenCalledTimes(3)
  })

  it('backs off exponentially between attempts', async () => {
    expect(autorunBackoffMs(1)).toBe(AUTORUN_BACKOFF_BASE_MS)
    expect(autorunBackoffMs(2)).toBe(AUTORUN_BACKOFF_BASE_MS * 2)
    const start = Date.now()
    const ensureRun = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    await runWithRetry('ref-1', ensureRun).catch(() => {})
    // Two backoff waits: 1.5s + 3s = 4.5s total.
    expect(Date.now() - start).toBeGreaterThanOrEqual(AUTORUN_BACKOFF_BASE_MS * 3 - 100)
  }, 10_000)

  it('stops after exactly AUTORUN_MAX_ATTEMPTS attempts and rethrows the last error', async () => {
    const ensureRun = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(runWithRetry('ref-1', ensureRun)).rejects.toThrow('Failed to fetch')
    expect(ensureRun).toHaveBeenCalledTimes(AUTORUN_MAX_ATTEMPTS)
  })

  it('passes the same reflectionId to every attempt', async () => {
    const ensureRun = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue('run-2')
    await runWithRetry('ref-9', ensureRun)
    for (const call of ensureRun.mock.calls) {
      expect(call[0]).toBe('ref-9')
    }
  })
})

describe('patient retry policy (OD-15)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const TIMEOUT_MESSAGE = 'The operation was aborted due to timeout'
  /** A provider call that never resolves on its own — it only rejects when
   * the per-call ceiling (the AbortSignal timeout) kills it. */
  const hungUntilAborted = () =>
    new Promise<string>((_, reject) => {
      setTimeout(() => reject(new Error(TIMEOUT_MESSAGE)), KIMI_DEFAULT_TIMEOUT_MS)
    })

  it('grows the patient backoff 15s → 30s → 60s and caps it at 2 minutes', () => {
    expect(patientBackoffMs(1)).toBe(15_000)
    expect(patientBackoffMs(2)).toBe(30_000)
    expect(patientBackoffMs(3)).toBe(60_000)
    expect(patientBackoffMs(4)).toBe(PATIENT_BACKOFF_MAX_MS)
    expect(patientBackoffMs(9)).toBe(PATIENT_BACKOFF_MAX_MS)
    // A caller-supplied base (e2e speed-up) grows on the same schedule.
    expect(patientBackoffMs(3, 500)).toBe(2_000)
  })

  it('the patient budget spans several full 90s provider calls plus their waits', () => {
    // The interaction the bug report turned on: one hung call eats a whole
    // 90s ceiling, so the patient budget must cover many of them — the quick
    // phase's entire budget of waits fits inside ONE call.
    const quickWaitsTotal = (1 + 2) * AUTORUN_BACKOFF_BASE_MS
    expect(quickWaitsTotal).toBeLessThan(KIMI_DEFAULT_TIMEOUT_MS)
    expect(PATIENT_BUDGET_MS).toBeGreaterThan(3 * KIMI_DEFAULT_TIMEOUT_MS + 3 * patientBackoffMs(1))
  })

  it('keeps retrying a hung provider long after the quick budget would have given up', async () => {
    const ensureRun = vi.fn(hungUntilAborted)
    const settled = runWithRetry('ref-od15', ensureRun, PATIENT_PHASE_POLICY).catch((error) => error)

    // 274.5s of fake time is where the pre-fix quick policy is already dead
    // (see tests/od15-repro.test.ts). The patient phase is mid-flight here:
    // attempt 1 done, attempt 2 done, attempt 3 in progress.
    await vi.advanceTimersByTimeAsync(300_000)
    expect(ensureRun).toHaveBeenCalledTimes(3)

    // Keep going: with every call hanging the full 90s, the budget still
    // carries a 4th and 5th attempt before giving up with the last error.
    await vi.advanceTimersByTimeAsync(600_000)
    const error = (await settled) as Error
    expect(error.message).toBe(TIMEOUT_MESSAGE)
    expect(ensureRun).toHaveBeenCalledTimes(5)
  })

  it('stops at the budget even when attempts are left, rethrowing the last error', async () => {
    const ensureRun = vi.fn().mockRejectedValue(new Error('still down'))
    const policy = { maxAttempts: 5, backoffMs: () => 600, budgetMs: 1_000 }
    const settled = runWithRetry('ref-od15', ensureRun, policy).catch((error) => error)
    await vi.advanceTimersByTimeAsync(60_000)
    const error = (await settled) as Error
    expect(error.message).toBe('still down')
    // Attempt 1 (t=0) and attempt 2 (t=600) ran; the second backoff would not
    // have left the budget room for a third, so it failed at t≈1.2s, not t=5.
    expect(ensureRun).toHaveBeenCalledTimes(2)
  })

  it('an aborted wait skips the backoff and starts the next attempt immediately (retry now)', async () => {
    const ensureRun = vi
      .fn()
      .mockRejectedValueOnce(new Error('e1'))
      .mockRejectedValueOnce(new Error('e2'))
      .mockResolvedValue('run-ok')
    // Every wait is aborted the moment it starts — the "retry now" path.
    const hooks = {
      onWaitStart: () => {
        const controller = new AbortController()
        queueMicrotask(() => controller.abort())
        return controller.signal
      },
    }
    const loop = runWithRetry('ref-od15', ensureRun, QUICK_PHASE_POLICY, hooks)
    // No timer advance at all: the aborted waits resolved instantly.
    await expect(loop).resolves.toBe('run-ok')
    expect(ensureRun).toHaveBeenCalledTimes(3)
  })

  it('reports attempt starts and failures through the hooks', async () => {
    const events: string[] = []
    const ensureRun = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom-1'))
      .mockResolvedValue('run-ok')
    const hooks = {
      onAttemptStart: (n: number) => events.push(`start-${n}`),
      onAttemptFailed: (n: number, error: unknown) => events.push(`fail-${n}-${(error as Error).message}`),
      onWaitStart: () => undefined,
    }
    const loop = runWithRetry('ref-od15', ensureRun, { maxAttempts: 2, backoffMs: () => 10, budgetMs: null }, hooks)
    await vi.advanceTimersByTimeAsync(1_000) // the two 10ms backoff waits
    await loop
    expect(events).toEqual(['start-1', 'fail-1-boom-1', 'start-2'])
  })

  it('patientPolicyFromEnv reads the overrides and falls back on invalid values', () => {
    expect(patientPolicyFromEnv({})).toEqual({
      maxAttempts: PATIENT_MAX_ATTEMPTS,
      backoffBaseMs: PATIENT_BACKOFF_BASE_MS,
      budgetMs: PATIENT_BUDGET_MS,
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const config = patientPolicyFromEnv({
      ORBIT_PATIENT_MAX_ATTEMPTS: '2',
      ORBIT_PATIENT_BACKOFF_BASE_MS: '4000',
      ORBIT_PATIENT_BUDGET_MS: '60000',
    })
    expect(config).toEqual({ maxAttempts: 2, backoffBaseMs: 4_000, budgetMs: 60_000 })
    // The config builds the executable schedule.
    expect(patientPolicyFromConfig(config).backoffMs(3)).toBe(16_000)
    // Invalid entries warn and keep the default instead of poisoning the policy.
    const fallback = patientPolicyFromEnv({ ORBIT_PATIENT_MAX_ATTEMPTS: 'zero', ORBIT_PATIENT_BUDGET_MS: '-5' })
    expect(fallback.maxAttempts).toBe(PATIENT_MAX_ATTEMPTS)
    expect(fallback.budgetMs).toBe(PATIENT_BUDGET_MS)
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('the budget admits 5 attempts when every call hangs the full 90s, not 6', () => {
    // Documents the budget binding before the attempt count. With every call
    // hanging the full 90s, attempt n starts at the sum of the previous calls
    // and waits; the pre-attempt check is "elapsed < budget", so the 5th
    // attempt starts inside the budget (and ends past it), a 6th never starts.
    const waits = [patientBackoffMs(1), patientBackoffMs(2), patientBackoffMs(3), patientBackoffMs(4)]
    const attemptStart = (n: number) => (n - 1) * KIMI_DEFAULT_TIMEOUT_MS + waits.slice(0, n - 1).reduce((a, b) => a + b, 0)
    expect(attemptStart(5)).toBeLessThan(PATIENT_BUDGET_MS)
    expect(attemptStart(6)).toBeGreaterThanOrEqual(PATIENT_BUDGET_MS)
  })
})
