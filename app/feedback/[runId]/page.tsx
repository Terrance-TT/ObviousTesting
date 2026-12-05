/**
 * The post-walkthrough gate (OD-14): feedback delivery happens inside the
 * run-keyed walkthrough, so this screen no longer re-presents the breakdown —
 * it is the loop's only branch. When the run holds two or more live
 * hypotheses whose next actions differ, one skippable probe (templated,
 * slot-filled deterministically) is shown; otherwise the loop moves on
 * silently toward the fresh question.
 */
import { notFound } from 'next/navigation'
import { shouldProbe } from '../../analysis/shouldProbe'
import { probeRespondAction, startFreshAction } from '../../loop/actions'
import { requireOwnedRun, requireOwnedRunChain, requireSession } from '../../loop/guards'
import { getFeedbackShown, getRunById, getItem, itemOptions, runDraftFromRow, getRunBaselineAttempt } from '../../loop/queries'
import { getRelease } from '../../db/items'
import { selectProbeTemplate, renderProbeQuestion, fillSlots } from '../../loop/probeRender'
import { ProbeCard } from '../../components/ProbeCard'
import SessionBadge from '../../components/SessionBadge'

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

  // OD-16 D5: a run on an uploaded question ends the loop at feedback — no
  // probe (release-taxonomy templates would judge evidence against the wrong
  // frame) and no matched-fresh (uploaded items are unpaired). The screens
  // render no dead links; the actions refuse server-side too.
  const chain = requireOwnedRunChain(runId, session.userId)
  if (chain.item.uploadId !== null) {
    return (
      <main className="mx-auto max-w-content p-8">
        <SessionBadge />
        <h1 className="text-2xl font-semibold">Feedback</h1>
        <p className="mt-2 text-sm text-stone-600">
          This question came from your uploaded test, so the loop ends here — no fresh follow-up question is available for it.
        </p>
      </main>
    )
  }

  const run = runDraftFromRow(runRow)
  const gate = shouldProbe(run)

  if (!gate) {
    return (
      <main className="mx-auto max-w-content p-8">
        <SessionBadge />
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
