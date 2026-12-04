'use client'

/**
 * Auto-runs the analysis on arrival at the analysis screen and swaps the URL
 * to the run's own view. A ref guard plus the server-side dedupe in
 * ensureRunAction mean a double effect or a double submit still yields one run.
 *
 * Transient failures (a dropped connection mid server-action, say) retry
 * automatically with short backoff — the retry policy lives in autoRunRetry,
 * where it is tested without a DOM. Once the retries are exhausted the raw
 * network error is replaced with a friendly still-working state and a Retry
 * button, so a raw 'Failed to fetch' never reaches the student.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ensureRunAction } from '../../loop/actions'
import { runWithRetry } from './autoRunRetry'

export function AutoRun({ reflectionId }: { reflectionId: string }) {
  const router = useRouter()
  const started = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [retrying, setRetrying] = useState(false)

  const runUntilSuccess = useCallback(async () => {
    setError(null)
    setRetrying(true)
    try {
      const runId = await runWithRetry(reflectionId, ensureRunAction)
      router.replace(`/analyze/${reflectionId}?run=${runId}`)
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRetrying(false)
    }
  }, [reflectionId, router])

  useEffect(() => {
    if (started.current) {
      return
    }
    started.current = true
    void runUntilSuccess()
  }, [runUntilSuccess])

  const manualRetry = useCallback(() => {
    void runUntilSuccess()
  }, [runUntilSuccess])

  if (error) {
    return (
      <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" data-testid="autorun-error">
        <p>The analysis is still working in the background — it may have already finished. Please try again.</p>
        <button
          type="button"
          className="mt-2 rounded-md bg-stone-800 px-3 py-1.5 text-sm font-medium text-white hover:bg-stone-700"
          onClick={manualRetry}
          data-testid="autorun-retry"
        >
          Retry
        </button>
      </div>
    )
  }
  return (
    <p className="mt-4 text-sm text-stone-600" data-testid="autorun-pending">
      Analyzing your reflection{retrying ? ' (retrying after a connection hiccup)…' : '…'}
    </p>
  )
}
