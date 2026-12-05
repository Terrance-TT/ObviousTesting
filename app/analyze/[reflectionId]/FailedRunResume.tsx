'use client'

/**
 * OD-15: the failed-run screen no longer strands the student. On mount this
 * component resumes automatic retries — no student interaction — using the
 * patient policy from autoRunRetry: long, growing backoff inside a generous
 * wall-clock budget that can outlast several per-call 90s provider timeouts.
 *
 * The screen is never silently identical while it runs: a polite aria-live
 * region announces the pending attempt, and every failed retry updates an
 * inline line with the attempt number and the new run's id (each retry is a
 * new immutable run superseding the failed one — retryRunOnceAction keeps the
 * old redirect-based semantics, minus the redirect). When the budget is spent
 * the loop stops honestly, and the manual button becomes "retry now": it
 * skips the current backoff wait while the loop runs, or makes one immediate
 * attempt (numbered after the loop's) once it has stopped — pending state
 * while in flight, disabled until the attempt returns, and an updated inline
 * failure line if it records another failure.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { retryRunOnceAction } from '../../loop/actions'
import {
  runWithRetry,
  patientPolicyFromConfig,
  type PatientPolicyConfig,
  type RetryHooks,
} from './autoRunRetry'

/** The patient policy's numbers, computed server-side (env-overridable) and passed as plain props. */
export type FailedRunRetryPolicy = PatientPolicyConfig

/** A retry that recorded another failed run — carries the new run's id so the failure line can name it. */
class RunAttemptError extends Error {
  constructor(
    readonly failedRunId: string,
    message: string,
  ) {
    super(message)
  }
}

export function FailedRunResume({
  reflectionId,
  failedRunId,
  policy,
}: {
  reflectionId: string
  failedRunId: string
  policy: FailedRunRetryPolicy
}) {
  const router = useRouter()
  const [attempt, setAttempt] = useState(0)
  const [inFlight, setInFlight] = useState(false)
  const [autoResuming, setAutoResuming] = useState(true)
  const [lastFailure, setLastFailure] = useState<{ attempt: number; runId: string; message: string } | null>(null)
  const skipWait = useRef<(() => void) | null>(null)
  const started = useRef(false)

  /** One patient attempt: a new run superseding the failed one. A failed run is
   * a recorded outcome (the action resolves, never throws) — lift it into a
   * rejection so the shared retry loop keeps retrying. */
  const tryOnce = useCallback(async (): Promise<string> => {
    const result = await retryRunOnceAction(reflectionId, failedRunId)
    if (result.status === 'failed') {
      throw new RunAttemptError(result.runId, result.error ?? 'UNKNOWN')
    }
    return result.runId
  }, [reflectionId, failedRunId])

  const runLoop = useCallback(
    (attemptOffset: number, singleAttempt: boolean) => {
      setAutoResuming(!singleAttempt)
      const phasePolicy = singleAttempt
        ? // "Retry now" makes exactly one attempt, numbered after the auto
          // loop's — no backoff schedule, no new automatic promises.
          { maxAttempts: 1, backoffMs: () => 0, budgetMs: null }
        : patientPolicyFromConfig(policy)
      const hooks: RetryHooks = {
        onAttemptStart: (n) => {
          setAttempt(attemptOffset + n)
          setInFlight(true)
        },
        onAttemptFailed: (n, error) => {
          setInFlight(false)
          setLastFailure({
            attempt: attemptOffset + n,
            runId: error instanceof RunAttemptError ? error.failedRunId : 'unknown',
            message: error instanceof Error ? error.message : String(error),
          })
        },
        onWaitStart: () => {
          const controller = new AbortController()
          skipWait.current = () => controller.abort()
          return controller.signal
        },
      }
      return runWithRetry(reflectionId, tryOnce, phasePolicy, hooks)
        .then((runId) => router.replace(`/analyze/${reflectionId}?run=${runId}`))
        .catch(() => {
          // Budget or attempts spent: the honest stopped state. A failed
          // manual attempt already reads as stopped (autoResuming stays false).
          if (!singleAttempt) {
            setAutoResuming(false)
          }
        })
        .finally(() => {
          setInFlight(false)
          skipWait.current = null
        })
    },
    [reflectionId, tryOnce, router, policy],
  )

  useEffect(() => {
    if (started.current) {
      return
    }
    started.current = true
    void runLoop(0, false)
  }, [runLoop])

  /** "Retry now": skip the current backoff wait while the auto loop runs, or
   * make one immediate attempt once it has stopped. Disabled while an attempt
   * is in flight — the pending state is the feedback. */
  const retryNow = useCallback(() => {
    if (inFlight) {
      return
    }
    if (autoResuming) {
      skipWait.current?.()
      return
    }
    void runLoop(attempt, true)
  }, [autoResuming, inFlight, runLoop, attempt])

  return (
    <div aria-live="polite">
      {inFlight || autoResuming ? (
        <p className="mt-4 rounded-md border border-stone-200 bg-stone-50 p-3 text-sm text-stone-700" data-testid="run-resume-pending">
          {autoResuming
            ? inFlight
              ? `Retrying automatically — attempt ${attempt} in progress…`
              : `Retrying automatically — attempt ${attempt + 1} coming up…`
            : `Retrying now — attempt ${attempt} in progress…`}
        </p>
      ) : (
        <p className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="run-resume-stopped">
          Automatic retries have stopped for now. You can press retry — a new attempt will be recorded alongside the
          failed ones.
        </p>
      )}
      {lastFailure && (
        <p className="mt-2 text-xs text-stone-600" data-testid="run-resume-failure">
          Attempt {lastFailure.attempt} did not finish (run {lastFailure.runId.slice(0, 8)}): {lastFailure.message}
        </p>
      )}
      <button
        type="button"
        onClick={retryNow}
        disabled={inFlight}
        data-testid="retry-now"
        className="mt-3 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {inFlight ? 'Retrying now…' : 'Retry now'}
      </button>
    </div>
  )
}
