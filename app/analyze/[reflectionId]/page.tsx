/**
 * The analysis screen. With no run yet, AutoRun starts one (once per
 * reflection). A failed run shows an honest error and resumes automatic
 * retries on its own (OD-15) — each retry a new run superseding the failed
 * one, which stays in the record. A complete run shows what the analysis
 * held and hands off to feedback delivery.
 */
import { notFound } from 'next/navigation'
import { deliverFeedbackAction } from '../../loop/actions'
import { requireOwnedReflection, requireOwnedRun, requireSession } from '../../loop/guards'
import { getLatestRunForReflection, getRunById, runDraftFromRow } from '../../loop/queries'
import { getRelease } from '../../db/items'
import { ProvisionalBadge } from '../../components/ProvisionalBadge'
import SessionBadge from '../../components/SessionBadge'
import { AutoRun } from './AutoRun'
import { FailedRunResume } from './FailedRunResume'
import { patientPolicyFromEnv } from './autoRunRetry'

export const dynamic = 'force-dynamic'

export default async function Analyze({
  params,
  searchParams,
}: {
  params: Promise<{ reflectionId: string }>
  searchParams: Promise<{ run?: string }>
}) {
  const session = await requireSession()
  const { reflectionId } = await params
  const { run: runParam } = await searchParams
  // A foreign reflection id is a mistyped URL: 404, never a peek (D3).
  requireOwnedReflection(reflectionId, session.userId)

  // A run id in the URL addresses one run (a retry's replacement, say);
  // otherwise the reflection's latest run, or AutoRun to mint the first.
  // Either way the run must belong to this student (D3).
  const runRow = runParam ? getRunById(runParam) : (getLatestRunForReflection(reflectionId) ?? undefined)
  if (!runRow) {
    if (runParam) {
      notFound()
    }
    return (
      <main className="mx-auto max-w-content p-8">
        <SessionBadge />
        <h1 className="text-2xl font-semibold">Analyzing</h1>
        <AutoRun reflectionId={reflectionId} />
      </main>
    )
  }
  requireOwnedRun(runRow.id, session.userId)

  const run = runDraftFromRow(runRow)
  const releaseVersion = getRelease().release

  if (run.status === 'failed') {
    // OD-15: the page resumes automatic retries on its own — the student
    // presses nothing. The failed run stays an immutable record; every retry
    // is a new run superseding it.
    return (
      <main className="mx-auto max-w-content p-8">
        <SessionBadge />
        <h1 className="text-2xl font-semibold">The analysis did not finish</h1>
        <p className="mt-3 text-sm text-stone-700" data-testid="run-failure">
          Something went wrong while interpreting your reflection. Nothing was overwritten — the failed attempt is kept
          in the research record. We are retrying automatically; each new attempt is recorded alongside the old one.
        </p>
        <p className="mt-2 rounded-md border border-stone-200 bg-stone-50 p-3 text-xs text-stone-600">
          Error: {run.error ?? 'UNKNOWN'}
        </p>
        <FailedRunResume
          reflectionId={reflectionId}
          failedRunId={runRow.id}
          policy={patientPolicyFromEnv()}
        />
      </main>
    )
  }

  const liveCount = run.hypotheses.filter((h) => h.status === 'live').length
  return (
    <main className="mx-auto max-w-content p-8">
      <SessionBadge />
      <h1 className="text-2xl font-semibold">Analysis ready</h1>
      <div className="mt-6 rounded-lg border border-stone-200 bg-white p-6 text-sm text-stone-700" data-testid="analysis-summary">
        <div className="flex items-center gap-2">
          <ProvisionalBadge />
          <span className="text-xs text-stone-500" data-testid="analysis-versions">
            run {runRow.id.slice(0, 8)} · model {run.modelId} · prompt {run.promptVersion} · release {releaseVersion}
          </span>
        </div>
        <p className="mt-3">
          The analysis read your reflection and is holding {liveCount} explanation{liveCount === 1 ? '' : 's'} open.
          {run.scopeLimit ? ` Note: ${run.scopeLimit}` : ''}
        </p>
      </div>
      <form action={deliverFeedbackAction} className="mt-4">
        <input type="hidden" name="runId" value={runRow.id} />
        <button
          type="submit"
          data-testid="show-feedback"
          className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
        >
          Show me the feedback
        </button>
      </form>
    </main>
  )
}
