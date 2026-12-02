'use client'

/**
 * Auto-runs the analysis on arrival at the analysis screen and swaps the URL
 * to the run's own view. A ref guard plus the server-side dedupe in
 * ensureRunAction mean a double effect or a double submit still yields one run.
 */
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ensureRunAction } from '../../loop/actions'

export function AutoRun({ reflectionId }: { reflectionId: string }) {
  const router = useRouter()
  const started = useRef(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (started.current) {
      return
    }
    started.current = true
    ensureRunAction(reflectionId)
      .then((runId) => router.replace(`/analyze/${reflectionId}?run=${runId}`))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [reflectionId, router])

  if (error) {
    return (
      <p className="mt-4 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800" data-testid="autorun-error">
        The analysis could not start: {error}
      </p>
    )
  }
  return <p className="mt-4 text-sm text-stone-600" data-testid="autorun-pending">Analyzing your reflection…</p>
}
