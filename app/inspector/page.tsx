/**
 * The researcher run inspector's index: every immutable analysis run, newest
 * first, with its versions and supersede pointer — the "challenge a
 * conclusion" surface.
 */
import { listRuns, getChainForRun } from '../loop/queries'
import { getDb } from '../db/client'
import { probeTurns } from '../db/schema'

export const dynamic = 'force-dynamic'

export default async function Inspector() {
  const runs = listRuns()
  const probeCount = getDb().select().from(probeTurns).all().length

  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">Run inspector</h1>
      <p className="mt-2 text-sm text-stone-600">
        Every analysis run is an immutable record: model id, prompt version, taxonomy release, evidence spans, probe
        turns, and the exact feedback shown. To challenge a conclusion, rerun it and compare — the supersede pointer
        keeps the lineage.
      </p>
      <p className="mt-2 text-xs text-stone-500" data-testid="inspector-counts">
        {runs.length} run{runs.length === 1 ? '' : 's'} · {probeCount} probe turn{probeCount === 1 ? '' : 's'}
      </p>
      <p className="mt-2 text-xs">
        <a href="/inspector/validation" className="text-stone-600 underline hover:text-accent" data-testid="validation-dashboard-link">
          Validation dashboard →
        </a>{' '}
        <span className="text-stone-500">per-student evidence accumulation, time-to-recurrence, and the cohort rollup</span>
      </p>

      <div className="mt-6 space-y-3" data-testid="run-list">
        {runs.map((run) => {
          const chain = getChainForRun(run)
          return (
            <a
              key={run.id}
              href={`/inspector/${run.id}`}
              data-testid={`run-link-${run.id.slice(0, 8)}`}
              className="block rounded-lg border border-stone-200 bg-white p-4 hover:border-accent"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-sm">{run.id.slice(0, 8)}</span>
                <span
                  className={
                    run.status === 'complete'
                      ? 'rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-800'
                      : run.status === 'failed'
                        ? 'rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-800'
                        : 'rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-700'
                  }
                  data-testid={`run-status-${run.id.slice(0, 8)}`}
                >
                  {run.status}
                </span>
              </div>
              <p className="mt-2 text-xs text-stone-500">
                model {run.modelId} · prompt {run.promptVersion} · release {run.taxonomyRelease} ·{' '}
                {chain.item ? `item ${chain.item.itemId} (${chain.item.pairId})` : 'item missing'}
                {run.supersedesRunId ? ` · supersedes ${run.supersedesRunId.slice(0, 8)}` : ''}
              </p>
            </a>
          )
        })}
        {runs.length === 0 && <p className="text-sm text-stone-500">No runs yet — complete a loop first.</p>}
      </div>
    </main>
  )
}
