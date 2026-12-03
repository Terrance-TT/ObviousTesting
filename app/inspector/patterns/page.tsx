/**
 * The researcher's per-student pattern view (OD-6 D4): candidate patterns
 * computed on read from the student's immutable runs — observed ERR types and
 * live CAUSE hypotheses as separate layers, the co-occurrence elevation
 * between them, probe evidence, per-instance context, and the per-student
 * probe rate. Read-only, like every inspector page: queries read, actions
 * write. Every inference renders provisional via the existing badge.
 */
import { listStudentsWithRuns, getRunsForUser, getChainForRun, getProbeTurns, getPairPartner } from '../../loop/queries'
import { aggregatePatterns, patternThresholdFromEnv, type PatternRunInput } from '../../analysis/patterns'
import { getRelease } from '../../db/items'
import { ProvisionalBadge } from '../../components/ProvisionalBadge'

export const dynamic = 'force-dynamic'

export default async function PatternInspector({
  searchParams,
}: {
  searchParams: Promise<{ userId?: string }>
}) {
  const { userId } = await searchParams
  const students = listStudentsWithRuns()

  if (!userId) {
    return (
      <main className="mx-auto max-w-content p-8">
        <h1 className="text-2xl font-semibold">Pattern inspector</h1>
        <p className="mt-2 text-sm text-stone-600">
          Per-student candidate patterns, computed on read from immutable runs — observed error types and live cause
          hypotheses as separate layers. Pick a student:
        </p>
        <div className="mt-6 space-y-3" data-testid="pattern-student-list">
          {students.map((student) => (
            <a
              key={student.id}
              href={`/inspector/patterns?userId=${student.id}`}
              data-testid={`pattern-student-link-${student.id.slice(0, 8)}`}
              className="block rounded-lg border border-stone-200 bg-white p-4 hover:border-accent"
            >
              <span className="font-medium">{student.alias ?? 'student'}</span>{' '}
              <span className="font-mono text-xs text-stone-500">{student.id.slice(0, 8)}</span>
              {student.deletedAt !== null && <span className="ml-2 text-xs text-stone-500">deleted</span>}
            </a>
          ))}
          {students.length === 0 && <p className="text-sm text-stone-500" data-testid="patterns-no-students">No students with analysis runs yet.</p>}
        </div>
      </main>
    )
  }

  const student = students.find((s) => s.id === userId)
  const runRows = getRunsForUser(userId)
  const inputs: PatternRunInput[] = runRows.map((run) => ({
    run,
    item: getChainForRun(run).item ?? null,
    probeTurns: getProbeTurns(run.id),
  }))
  const patterns = aggregatePatterns(inputs, patternThresholdFromEnv())
  const causeNames = new Map(getRelease().ontology.causes.map((c) => [c.id, c.name]))

  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">
        Patterns — {student?.alias ?? 'student'} <span className="font-mono text-sm text-stone-500">{userId.slice(0, 8)}</span>
      </h1>
      <p className="mt-2 text-sm text-stone-600">
        Computed on read from {runRows.length} run{runRows.length === 1 ? '' : 's'} at threshold{' '}
        {patterns.threshold}. A pattern is a research signal, never a validated diagnosis.
      </p>
      <p className="mt-2 text-xs text-stone-500" data-testid="pattern-probe-rate">
        Probe rate: {patterns.probeRate === null ? 'no complete analyses yet' : `${patterns.probesTriggered}/${patterns.completeAnalyses} complete analyses triggered a probe (${Math.round(patterns.probeRate * 100)}%)`}
      </p>

      {patterns.errPatterns.length === 0 && patterns.causePatterns.length === 0 && (
        <p className="mt-6 rounded-lg border border-stone-200 bg-white p-5 text-sm text-stone-500" data-testid="patterns-empty">
          No candidate patterns crossed the threshold for this student yet.
        </p>
      )}

      {patterns.errPatterns.length > 0 && (
        <section className="mt-6" data-testid="err-patterns">
          <h2 className="text-lg font-medium">Observed error types</h2>
          <p className="mt-1 text-xs text-stone-500">Observed facts about the chosen-vs-key mismatch — not inferences.</p>
          <div className="mt-3 space-y-4" data-testid="err-pattern-cards">
            {patterns.errPatterns.map((pattern, index) => (
              <article key={pattern.signalId} className="rounded-lg border border-stone-200 bg-white p-5" data-testid={`pattern-card-err-${index}`}>
                <header className="flex items-center justify-between">
                  <span className="font-mono text-sm" data-testid="pattern-signal">{pattern.signalId}</span>
                  <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-800" data-testid="pattern-count">
                    {pattern.count} {pattern.count === 1 ? 'recurrence' : 'recurrences'}
                  </span>
                </header>
                <PatternInstanceList instances={pattern.instances} />
                <ElevatedCauses causes={pattern.elevatedCauses} causeNames={causeNames} />
                <ProbeEvidenceTable evidence={pattern.probeEvidence} />
                <OpBreakdown breakdown={pattern.opBreakdown} />
              </article>
            ))}
          </div>
        </section>
      )}

      {patterns.causePatterns.length > 0 && (
        <section className="mt-8" data-testid="cause-patterns">
          <h2 className="text-lg font-medium">Live cause hypotheses</h2>
          <p className="mt-1 text-xs text-stone-500">
            Counted across all analyzed questions, correct or not; eliminated hypotheses never count. <ProvisionalBadge /> applies
            to every entry.
          </p>
          <div className="mt-3 space-y-4" data-testid="cause-pattern-cards">
            {patterns.causePatterns.map((pattern, index) => (
              <article key={pattern.signalId} className="rounded-lg border border-stone-200 bg-white p-5" data-testid={`pattern-card-cause-${index}`}>
                <header className="flex items-center justify-between">
                  <span className="font-mono text-sm" data-testid="pattern-signal">
                    {pattern.signalId} · <ProvisionalBadge />
                  </span>
                  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-800" data-testid="pattern-count">
                    {pattern.count} {pattern.count === 1 ? 'recurrence' : 'recurrences'}
                  </span>
                </header>
                <p className="mt-2 text-xs text-stone-500">
                  {causeNames.get(pattern.signalId) ?? pattern.signalId} — provisional inference, not an observed fact.
                </p>
                <PatternInstanceList instances={pattern.instances} />
                <section className="mt-3" data-testid="pattern-decisions">
                  <h3 className="text-xs font-medium text-stone-500">If supported, next actions (union)</h3>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                    {pattern.decisionsIfSupported.map((decision) => (
                      <li key={decision}>{decision}</li>
                    ))}
                  </ul>
                </section>
                <section className="mt-3" data-testid="pattern-practice">
                  <h3 className="text-xs font-medium text-stone-500">Practice recommendation</h3>
                  <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                    {pattern.practicePairIds.map((pairId) => {
                      const partner = partnerOfPair(inputs, pairId)
                      return (
                        <li key={pairId}>
                          Next matched pair {pairId}
                          {partner ? ` — fresh item ${partner.itemId}` : ''}
                          {' '}<span className="text-xs text-stone-500">(drawn from the pairs whose items produced this cause in this
                          student&apos;s runs — co-occurrence; release-backed cause→pair links would replace this heuristic in a
                          future release)</span>
                        </li>
                      )
                    })}
                    {pattern.practicePairIds.length === 0 && <li className="text-xs text-stone-500">No pairs in this student&apos;s runs produced this cause.</li>}
                  </ul>
                </section>
                <ProbeEvidenceTable evidence={pattern.probeEvidence} />
                <OpBreakdown breakdown={pattern.opBreakdown} />
              </article>
            ))}
          </div>
        </section>
      )}
    </main>
  )
}

/** The pair partner of one of the student's items, resolved read-only for the practice recommendation. */
function partnerOfPair(inputs: PatternRunInput[], pairId: string) {
  const input = inputs.find((candidate) => candidate.item?.pairId === pairId && candidate.item !== null)
  return input?.item ? getPairPartner(input.item.itemId) : undefined
}

function PatternInstanceList({ instances }: { instances: Array<{ runId: string; opIds: string[]; evidenceBases: string[]; scopeLimit: string | null }> }) {
  return (
    <ul className="mt-3 space-y-2 text-sm" data-testid="pattern-instances">
      {instances.map((instance) => (
        <li key={instance.runId}>
          <a href={`/inspector/${instance.runId}`} className="font-mono text-xs text-stone-600 underline hover:text-accent" data-testid="pattern-run-link">
            run {instance.runId.slice(0, 8)}
          </a>{' '}
          <span className="text-xs text-stone-500">
            {instance.opIds.length > 0 ? `· ${instance.opIds.join(' / ')}` : '· no OP context parsed'}
          </span>
          {instance.evidenceBases.map((basis) => (
            <p key={basis} className="text-xs text-stone-500">basis: {basis}</p>
          ))}
          {instance.scopeLimit && <p className="text-xs italic text-stone-400">scope: {instance.scopeLimit}</p>}
        </li>
      ))}
    </ul>
  )
}

function ElevatedCauses({ causes, causeNames }: { causes: Array<{ causeId: string; liveCount: number; label: string; releaseVersion: string }>; causeNames: Map<string, string> }) {
  if (causes.length === 0) {
    return null
  }
  return (
    <section className="mt-3" data-testid="pattern-elevated-causes">
      <h3 className="text-xs font-medium text-stone-500">Elevates these live cause hypotheses</h3>
      <ul className="mt-1 space-y-1 text-sm">
        {causes.map((cause) => (
          <li key={cause.causeId}>
            <span className="font-mono text-xs">{cause.causeId}</span> — {causeNames.get(cause.causeId) ?? cause.causeId}{' '}
            <span className="text-xs text-stone-500">
              · {cause.label} (live in {cause.liveCount} of these runs, release {cause.releaseVersion}) · <ProvisionalBadge />
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function ProbeEvidenceTable({ evidence }: { evidence: { supported: number; eliminated: number; unresolved: number } }) {
  return (
    <p className="mt-3 text-xs text-stone-600" data-testid="pattern-probe-evidence">
      Probe evidence — supported: {evidence.supported} · eliminated: {evidence.eliminated} · unresolved: {evidence.unresolved}
    </p>
  )
}

function OpBreakdown({ breakdown }: { breakdown: Record<string, number> }) {
  const entries = Object.entries(breakdown)
  return (
    <p className="mt-1 text-xs text-stone-600" data-testid="pattern-op-breakdown">
      OP breakdown: {entries.length === 0 ? 'none parsed' : entries.map(([opId, count]) => `${opId} ×${count}`).join(' · ')}
    </p>
  )
}
