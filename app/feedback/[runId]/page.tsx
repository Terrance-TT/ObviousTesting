/**
 * Feedback, exactly as stored in feedback_shown, with the persistent
 * Provisional badge — then the loop's only branch: the decision-first probe
 * gate. When the run holds two or more live hypotheses whose next actions
 * differ, one skippable probe (templated, slot-filled deterministically) is
 * shown; otherwise the loop moves on silently.
 */
import { notFound } from 'next/navigation'
import { shouldProbe } from '../../analysis/shouldProbe'
import { probeRespondAction, startFreshAction } from '../../loop/actions'
import { requireOwnedRun, requireSession } from '../../loop/guards'
import { getFeedbackShown, getRunById, getItem, itemOptions, runDraftFromRow, getRunBaselineAttempt } from '../../loop/queries'
import { getRelease } from '../../db/items'
import { selectProbeTemplate, renderProbeQuestion, fillSlots } from '../../loop/probeRender'
import { FeedbackCard } from '../../components/FeedbackCard'
import { ProbeCard } from '../../components/ProbeCard'
import { QuestionCard } from '../../components/QuestionCard'
import SessionBadge from '../../components/SessionBadge'
import type { ItemRow } from '../../db/schema'

export const dynamic = 'force-dynamic'

export default async function Feedback({ params }: { params: Promise<{ runId: string }> }) {
  const session = await requireSession()
  const { runId } = await params
  // A foreign run id is a mistyped URL: 404, never a peek (D3).
  const runRow = requireOwnedRun(runId, session.userId)

  const shown = getFeedbackShown(runId)
  if (!shown) {
    // The student has not been shown this feedback yet — there is nothing to render.
    notFound()
  }

  const run = runDraftFromRow(runRow)
  const gate = shouldProbe(run)
  // OD-12: passage, choices, and the student's selection for the collapsible reference.
  const baseline = getRunBaselineAttempt(runId)
  const item = getItem(baseline.itemId)
  const options = itemOptions(item)

  if (!gate) {
    return (
      <main className="mx-auto max-w-content p-8">
        <SessionBadge />
        <FeedbackCard text={shown.text} />
        <ItemContext item={item} options={options} selectedLetter={baseline.selected ?? ''} />
        <form action={startFreshAction} className="mt-4">
          <input type="hidden" name="runId" value={runId} />
          <button
            type="submit"
            data-testid="continue-to-fresh"
            className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
          >
            Try a fresh question on the same skill
          </button>
        </form>
      </main>
    )
  }

  const probe = selectProbeForRun(runId)
  if (!probe) {
    // The gate fired but no template is available: refuse loudly rather than
    // inventing probe text the release never carried.
    throw new Error(`Probe gate fired for run ${runId} but no probe template is available`)
  }

  return (
    <main className="mx-auto max-w-content p-8">
      <SessionBadge />
      <FeedbackCard text={shown.text} />
      <ItemContext item={item} options={options} selectedLetter={baseline.selected ?? ''} />
      <form action={probeRespondAction} className="mt-6">
        <input type="hidden" name="runId" value={runId} />
        <input type="hidden" name="probeId" value={probe.template.probeId} />
        <input type="hidden" name="exactQuestion" value={probe.exactQuestion} />
        {/* OD-7: no targeted-set field and no support choice — both are
            derived server-side from the run's live hypotheses. */}
        <ProbeCard
          question={probe.exactQuestion}
          optionalPrompt={probe.optionalFilled}
          cueingGuard={probe.template.cueingGuard}
        />
      </form>
    </main>
  )
}

/** OD-12: the question as a collapsed reference — native details, no JS, matching the
 * server-component style. Renders outside the feedback-text element, so the inspector's
 * verbatim-equality assertion on that text keeps holding by construction. */
function ItemContext({ item, options, selectedLetter }: { item: ItemRow; options: string[]; selectedLetter: string }) {
  return (
    <details className="mt-6" data-testid="item-context">
      <summary className="cursor-pointer text-sm font-medium text-stone-700">Review the question and your answer.</summary>
      <div className="mt-3">
        <QuestionCard
          stem={item.stem}
          stimulus={item.stimulus}
          options={options}
          selectedLetter={selectedLetter || undefined}
          testIdPrefix="item-context-"
          provenance={{
            itemVersion: item.itemVersion,
            rightsStatus: item.rightsStatus,
            rightsStatusVerbatim: item.rightsStatusVerbatim,
          }}
        />
      </div>
    </details>
  )
}

/** The chosen template with its slots filled from already-captured data. */
function selectProbeForRun(runId: string) {
  const runRow = getRunById(runId)
  const run = runRow ? runDraftFromRow(runRow) : null
  if (!run) {
    return null
  }
  const template = selectProbeTemplate(run as never, getRelease().probeTemplates)
  if (!template) {
    return null
  }
  const baseline = getRunBaselineAttempt(runId)
  const item = getItem(baseline.itemId)
  const options = itemOptions(item)
  const selectedLetter = baseline.selected ?? ''
  const selectedOptionText = options[options.findIndex((_, i) => String.fromCharCode(65 + i) === selectedLetter)] ?? ''

  return {
    template,
    exactQuestion: renderProbeQuestion(template, {
      itemStimulus: item.stimulus,
      selectedOptionText,
      evidenceQuotes: run.evidenceSpans.map((span) => span.quote),
    }),
    optionalFilled: template.optionalTemplate
      ? fillSlots(template.optionalTemplate, {
          itemStimulus: item.stimulus,
          selectedOptionText,
          evidenceQuotes: run.evidenceSpans.map((span) => span.quote),
        })
      : null,
  }
}
