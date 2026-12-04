/** Tests for the AutoRun retry policy (OD-11): automatic retries with backoff,
 * final failure surfaces the raw error for the friendly state to replace. */
import { describe, expect, it, vi } from 'vitest'
import { runWithRetry, autorunBackoffMs, AUTORUN_MAX_ATTEMPTS, AUTORUN_BACKOFF_BASE_MS } from '../app/analyze/[reflectionId]/autoRunRetry'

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
