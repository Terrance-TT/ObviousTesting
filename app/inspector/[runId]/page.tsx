/**
 * One run, in full: the versions that produced it, the evidence spans it
 * quoted, its steps and hypotheses, any probe turn with the verbatim question
 * and response, and the exact feedback text the student saw. A researcher
 * comparing this page against the student's screen should find no difference.
 */
import { notFound } from 'next/navigation'
import { getRunById, runDraftFromRow, getChainForRun, getProbeTurns, getFeedbackShown, getGuidedSessionsForRun } from '../../loop/queries'
import { ProvisionalBadge } from '../../components/ProvisionalBadge'

export const dynamic = 'force-dynamic'

export default async function RunDetail({ params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params
  const runRow = getRunById(runId)
  if (!runRow) {
    notFound()
  }
  const run = runDraftFromRow(runRow)
  const { reflection, attempt, item } = getChainForRun(runRow)
  const turns = getProbeTurns(runId)
  const feedback = getFeedbackShown(runId)
  const guidedSessions = getGuidedSessionsForRun(runId)

  return (
    <main className="mx-auto max-w-content p-8">
      <h1 className="text-2xl font-semibold">
        Run <span className="font-mono">{runRow.id.slice(0, 8)}</span>
      </h1>
      <p className="mt-1 text-xs text-stone-500">
        created {runRow.createdAt} · status {run.status}
        {runRow.supersedesRunId ? ` · supersedes ${runRow.supersedesRunId.slice(0, 8)}` : ''}
      </p>

      <Section title="Versions" testId="inspector-versions">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <dt className="text-stone-500">Model</dt>
          <dd data-testid="inspector-model">{run.modelId}</dd>
          <dt className="text-stone-500">Prompt version</dt>
          <dd data-testid="inspector-prompt">{run.promptVersion}</dd>
          <dt className="text-stone-500">Taxonomy release</dt>
          <dd data-testid="inspector-release">{runRow.taxonomyRelease}</dd>
          {run.scopeLimit && (
            <>
              <dt className="text-stone-500">Scope limit</dt>
              <dd>{run.scopeLimit}</dd>
            </>
          )}
          {run.error && (
            <>
              <dt className="text-stone-500">Error</dt>
              <dd className="text-red-700">{run.error}</dd>
            </>
          )}
        </dl>
      </Section>

      {item && attempt && reflection && (
        <Section title="Input" testId="inspector-input">
          <p className="text-xs text-stone-500">
            item {item.itemId} ({item.pairId}, v{item.itemVersion}) · selected {attempt.selected ?? '—'} · answered{' '}
            {attempt.answeredAt ?? '—'}
          </p>
          <blockquote className="mt-2 border-l-2 border-stone-300 pl-3 text-sm" data-testid="inspector-reflection">
            {reflection.text ?? '(text removed by account deletion)'}
          </blockquote>
          <p className="mt-2 text-xs text-stone-500">
            exposure at reflection: answer {reflection.answerExposure} · feedback {reflection.feedbackExposure} ·
            instruction {reflection.instructionExposure} · elicited {reflection.elicitedAt}
          </p>
        </Section>
      )}

      <Section title="Evidence spans" testId="inspector-evidence">
        <ul className="space-y-2 text-sm">
          {run.evidenceSpans.map((span) => (
            <li key={span.id}>
              <span className="font-mono text-xs text-stone-500">{span.id}</span> — “{span.quote}”{' '}
              <span className="text-xs text-stone-500">({span.basis})</span>
            </li>
          ))}
          {run.evidenceSpans.length === 0 && <li className="text-xs text-stone-500">None recorded.</li>}
        </ul>
      </Section>

      <Section title="Steps" testId="inspector-steps">
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          {run.steps.map((step) => (
            <li key={step.stepId}>
              {step.description} <span className="text-xs text-stone-500">[{step.evidenceSpanIds.join(', ')}]</span>
            </li>
          ))}
          {run.steps.length === 0 && <li className="text-xs text-stone-500">None recorded.</li>}
        </ol>
      </Section>

      <Section title="Hypotheses" testId="inspector-hypotheses">
        <ul className="space-y-2 text-sm">
          {run.hypotheses.map((h) => (
            <li key={h.causeId}>
              <span
                className={
                  h.status === 'live'
                    ? 'mr-2 rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-800'
                    : 'mr-2 rounded-full bg-stone-100 px-2 py-0.5 text-xs text-stone-600'
                }
              >
                {h.status}
              </span>
              <span className="font-mono text-xs">{h.causeId}</span> — {h.decisionIfSupported}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Guided walkthrough" testId="inspector-guided">
        {/* OD-14 (W07): the run link and its policy version — no new views. */}
        {guidedSessions.length === 0 && <p className="text-xs text-stone-500" data-testid="no-guided-sessions">No walkthrough for this run.</p>}
        <ul className="space-y-1 text-sm">
          {guidedSessions.map((session) => (
            <li key={session.id} data-testid="inspector-guided-session">
              session <span className="font-mono text-xs">{session.id.slice(0, 8)}</span> · policy {session.policyVersion} · mode {session.mode}
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Probe turns" testId="inspector-probes">
        {turns.length === 0 && <p className="text-xs text-stone-500" data-testid="no-probe-turns">No probe shown for this run.</p>}
        <ul className="space-y-3 text-sm">
          {turns.map((turn) => (
            <li key={turn.id} data-testid="probe-turn">
              <p className="text-xs text-stone-500">
                {turn.probeId} · template {turn.templateUsed} · {turn.responseState} · exposure {turn.exposure} · asked{' '}
                {turn.askedAt}
                {turn.respondedAt ? ` · responded ${turn.respondedAt}` : ''}
              </p>
              <p className="mt-1">
                <span className="font-medium">Q:</span> {turn.exactQuestion}
              </p>
              <p data-testid="probe-turn-response">
                <span className="font-medium">A:</span> {turn.exactResponse ?? `(${turn.responseState})`}
              </p>
              <p className="text-xs text-stone-500" data-testid="probe-turn-support">
                Recorded support:{' '}
                {turn.supportsHypothesis ? (
                  <span className="font-mono">{turn.supportsHypothesis}</span>
                ) : (
                  'none — unresolved'
                )}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Feedback shown" testId="inspector-feedback-section">
        {feedback ? (
          <>
            <p className="text-xs text-stone-500">
              delivered {feedback.deliveredAt} · provisional flag {feedback.provisional === 1 ? 'true' : 'false'}
            </p>
            <pre
              className="mt-2 whitespace-pre-wrap border-l-2 border-stone-300 pl-3 font-sans text-sm"
              data-testid="inspector-feedback-text"
            >
              {feedback.text}
            </pre>
            <p className="mt-2 text-xs">
              <ProvisionalBadge /> <span className="text-stone-500">— always shown with the feedback, exactly as here.</span>
            </p>
          </>
        ) : (
          <p className="text-xs text-stone-500">Feedback not yet delivered for this run.</p>
        )}
      </Section>
    </main>
  )
}

function Section({ title, testId, children }: { title: string; testId: string; children: React.ReactNode }) {
  return (
    <section className="mt-6 rounded-lg border border-stone-200 bg-white p-5" data-testid={testId}>
      <h2 className="text-sm font-medium">{title}</h2>
      <div className="mt-3">{children}</div>
    </section>
  )
}
