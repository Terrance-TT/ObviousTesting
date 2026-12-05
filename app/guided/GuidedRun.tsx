'use client'

/**
 * The guided walkthrough screen (OD-13 S4). The React layer renders state and
 * calls server actions; it owns no flow logic — every render comes from the
 * persisted session view the actions return (A07 resume), and the state
 * machine's rules live in app/guided/walkthrough.ts.
 *
 * Brief §6/§7 contract points implemented here: one reasoning move per
 * screen, focus to the step heading on every transition, a polite live region
 * for async generation, programmatic error/hint association, no color-only
 * signaling, no auto-advance, retry without lockout, typed inline errors that
 * preserve work, and a revision that confirms before it saves.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { focusStepHeading, handleTrapTab } from './a11y'
import { OriginalQuestionDialog } from './components/OriginalQuestionDialog'
import { StepMap } from './components/StepMap'
import {
  answerGuidedStep,
  backGuidedStep,
  continueGuidedStep,
  generateGuidedFeedback,
  notSureGuidedStep,
  restartGuidedSession,
  saveGuidedRevision,
  skipGuidedStep,
  type GuidedMutationResult,
} from './loopActions'
import type { GuidedSessionView } from './actions'
import type { GuidedGenerationFailure } from './generation/provider'
import type { GuidedStepId } from './types'

export interface GuidedRunProps {
  initialView: GuidedSessionView
  itemProvenance: {
    itemVersion: string
    rightsStatus: string
    rightsStatusVerbatim: string
  }
}

/** Plain-language copy per typed generation failure — never raw model output (A08/A09). */
const FAILURE_COPY: Record<GuidedGenerationFailure['kind'], string> = {
  timeout: 'The feedback service took too long to answer. Your work is saved — try again.',
  service: 'The feedback service is unavailable right now. Your work is saved — try again.',
  validation: 'The feedback service returned something unusable. Nothing was shown or saved — try again.',
  rate_limited: 'Too many feedback requests in a short time. Wait a moment, then try again.',
  configuration: 'Feedback cannot be generated for this session as configured.',
}

/** Fixed-format UTC timestamp — deterministic across server render and client hydration (D6). */
function formatTimestamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

export function GuidedRun({ initialView, itemProvenance }: GuidedRunProps) {
  const router = useRouter()
  const [view, setView] = useState(initialView)
  const [busy, setBusy] = useState(false)
  const [generation, setGeneration] = useState<'idle' | 'pending' | GuidedGenerationFailure>('idle')
  const [localInstruction, setLocalInstruction] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [sessionLost, setSessionLost] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [restartConfirmOpen, setRestartConfirmOpen] = useState(false)
  const [revisionConfirmOpen, setRevisionConfirmOpen] = useState(false)

  const headingRef = useRef<HTMLHeadingElement>(null)
  const prevPositionRef = useRef(view.position)
  const generatedRef = useRef<string | null>(null)
  // The revision confirmation is an inline alertdialog: focus enters it when
  // it opens and Tab cycles inside it — the same trap contract the
  // original-question dialog already honors (brief §6).
  const revisionConfirmRef = useRef<HTMLDivElement>(null)
  const revisionOpenerRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (revisionConfirmOpen) {
      revisionConfirmRef.current?.focus()
    }
  }, [revisionConfirmOpen])

  // Focus moves to the new step heading on every transition (brief §7); the
  // initial render does not steal focus from the page load.
  useEffect(() => {
    if (prevPositionRef.current !== view.position) {
      prevPositionRef.current = view.position
      focusStepHeading(headingRef.current)
    }
  }, [view.position])

  const currentStep = view.position === 'completion' ? undefined : view.steps.find((step) => step.id === view.position)
  const progress = currentStep ? view.state.steps[currentStep.id] : undefined
  const feedback = currentStep ? view.state.feedback[currentStep.id] : undefined
  const staleHere = currentStep ? view.state.staleFeedback.includes(currentStep.id) : false
  const instruction = localInstruction ?? view.state.instruction

  const announcement =
    notice ??
    (sessionLost
      ? 'This guided session is not available.'
      : generation === 'pending'
        ? 'Feedback is on its way…'
        : (view.state.announcement ?? ''))

  const runMutation = useCallback(async (fn: () => Promise<GuidedMutationResult>): Promise<void> => {
    setBusy(true)
    setLocalInstruction(null)
    setNotice(null)
    setSessionLost(false)
    try {
      const result = await fn()
      if (result.ok) {
        setView(result.view)
      } else if (result.reason === 'stale') {
        // The newer writer's state stands — render it, never discard (A10).
        setView(result.view)
        setNotice('A newer save arrived first — showing the latest version of this walkthrough.')
      } else if (result.reason === 'flow') {
        setNotice(result.message)
      } else {
        setSessionLost(true)
      }
    } finally {
      setBusy(false)
    }
  }, [])

  const runGeneration = useCallback(
    async (stepId: GuidedStepId) => {
      setGeneration('pending')
      setNotice(null)
      const result = await generateGuidedFeedback({ guidedSessionId: view.guidedSessionId, stepId })
      if (result.ok) {
        setView(result.view)
        setGeneration('idle')
        return
      }
      if (result.reason === 'generation') {
        setView(result.view)
        setGeneration(result.failure)
        return
      }
      setGeneration('idle')
      if (result.reason === 'stale' && result.view) {
        setView(result.view)
        setNotice('A newer save arrived first — showing the latest version of this walkthrough.')
      } else if (result.reason === 'flow') {
        setNotice(result.message ?? 'Feedback cannot be generated right now.')
      } else {
        setSessionLost(true)
      }
    },
    [view.guidedSessionId],
  )

  // Generation trigger: after a correct answer on a choice step, and on entry
  // to no-choice steps (demo reflection, correction) that carry no answer to
  // wait for. A visible failure waits for the student's Retry — never a
  // silent loop (A09), never a fixture substitution (A15).
  useEffect(() => {
    if (!currentStep || generation !== 'idle') {
      return
    }
    const stepProgress = view.state.steps[currentStep.id]
    const hasFeedback = view.state.feedback[currentStep.id] !== undefined
    const ready =
      currentStep.choices.length > 0
        ? stepProgress?.status === 'answered'
        : currentStep.id === 'correction' || (currentStep.id === 'reflection' && (view.mode === 'demo' || isRunKeyed))
    const key = `${currentStep.id}:${view.sessionVersion}`
    if (!ready || hasFeedback || generatedRef.current === key) {
      return
    }
    generatedRef.current = key
    void runGeneration(currentStep.id)
    // The trigger is the persisted state arriving at a new position/version;
    // generation is deliberately not a dependency — a failure must wait for
    // the student's Retry, never auto-retry.
  }, [view.sessionVersion, view.position])

  const describedBy =
    [
      instruction ? 'step-instruction-region' : null,
      progress?.hintServed ? 'hint-region' : null,
    ]
      .filter(Boolean)
      .join(' ') || undefined

  // OD-14: a run-keyed walkthrough's provenance is the analysis it derives
  // from — the student never picked a mode (Decision 3), so the label speaks
  // about the source, not about demo/live generation. The demo keeps its
  // scripted label exactly as before (W09).
  const isRunKeyed = view.runId !== null
  const modeLabel = isRunKeyed ? 'From your reflection analysis' : view.mode === 'demo' ? 'Demo (scripted)' : 'Live AI (Kimi)'
  const selectionProvenanceLabel =
    view.studentReflection.selectionProvenance === 'inferred_from_reflection'
      ? 'Inferred from your reflection'
      : view.studentReflection.selectionProvenance

  const backTo = currentStep
    ? [...view.state.visited].reverse().find((id) => {
        const currentIndex = view.steps.findIndex((step) => step.id === view.position)
        const targetIndex = view.steps.findIndex((step) => step.id === id)
        return targetIndex < currentIndex
      })
    : undefined

  const canContinue = currentStep
    ? currentStep.id !== 'correction' &&
      (currentStep.choices.length === 0
        ? currentStep.id !== 'reflection' || view.studentReflection.saved
        : (progress?.status === 'answered' && feedback !== undefined && !staleHere) ||
          progress?.status === 'skipped' ||
          progress?.status === 'completed')
    : false

  const restart = async () => {
    setBusy(true)
    try {
      const result = await restartGuidedSession({ guidedSessionId: view.guidedSessionId })
      if ('guidedSessionId' in result) {
        router.push(`/guided/${result.guidedSessionId}`)
        router.refresh()
      } else {
        setSessionLost(true)
      }
    } finally {
      setBusy(false)
    }
  }

  const saveRevision = async () => {
    await runMutation(async () =>
      saveGuidedRevision({
        guidedSessionId: view.guidedSessionId,
        revisedOption: view.item.correctAnswer,
        expectedVersion: view.sessionVersion,
      }),
    )
    setRevisionConfirmOpen(false)
  }

  return (
    <main className="mx-auto max-w-content p-4 sm:p-8" data-testid="guided-run">
      {/* Polite announcements without moving focus (brief §7). */}
      <p aria-live="polite" role="status" className="sr-only" data-testid="guided-live-region">
        {announcement}
      </p>

      <header className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-stone-600" data-testid="guided-mode-label">
          Guided walkthrough · Mode: <strong className="font-medium text-stone-700">{modeLabel}</strong>
        </p>
        <button
          type="button"
          onClick={() => setDialogOpen(true)}
          data-testid="original-question-button"
          className="min-h-[44px] rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
        >
          Review the original question
        </button>
      </header>

      <div className="mt-4 grid gap-6 lg:grid-cols-[14rem_1fr]">
        <aside className="min-w-0 lg:border-r lg:border-stone-200 lg:pr-4">
          <StepMap
            steps={view.steps}
            position={view.position}
            state={view.state}
            onBack={(to) =>
              void runMutation(() => backGuidedStep({ guidedSessionId: view.guidedSessionId, to, expectedVersion: view.sessionVersion }))
            }
            backDisabled={busy}
          />
        </aside>

        <section>
          {sessionLost && (
            <div
              role="alert"
              data-testid="guided-session-lost"
              className="mb-4 rounded-md border border-hint-border bg-hint-surface p-3 text-sm text-hint-ink"
            >
              <p>This guided session is not available for your account.</p>
              <a href="/guided" className="mt-2 inline-block font-medium underline">
                Return to the walkthrough entry
              </a>
            </div>
          )}

          {notice && (
            <p role="status" data-testid="guided-notice" className="mb-4 rounded-md border border-stone-300 bg-stone-50 p-3 text-sm text-stone-800">
              {notice}
            </p>
          )}

          {view.position === 'completion' ? (
            <CompletionPanel
              view={view}
              headingRef={headingRef}
              onReview={() => setDialogOpen(true)}
              onRestart={() => setRestartConfirmOpen(true)}
              restartDisabled={busy}
              restartConfirmOpen={restartConfirmOpen}
              onRestartConfirm={() => void restart()}
              onRestartCancel={() => setRestartConfirmOpen(false)}
            />
          ) : (
            currentStep && (
              <article className="rounded-lg border border-stone-200 bg-white p-6">
                <h1
                  ref={headingRef}
                  tabIndex={-1}
                  data-testid="step-heading"
                  className="text-xl font-medium text-pine focus:outline-none"
                >
                  {`Step ${view.steps.findIndex((step) => step.id === currentStep.id) + 1}: ${currentStep.title}`}
                </h1>

                {currentStep.id === 'passage' && (
                  <div className="mt-4 rounded-md border border-stone-200 bg-stone-50 p-4">
                    <p className="font-serif text-base leading-relaxed text-stone-900" data-testid="step-passage">
                      {view.item.passage}
                    </p>
                  </div>
                )}

                {currentStep.choices.length > 0 ? (
                  <fieldset className="mt-4" aria-describedby={describedBy} data-testid="step-choices">
                    <legend className="text-base font-medium text-stone-900">{currentStep.prompt}</legend>
                    <div className="mt-3 space-y-2">
                      {currentStep.choices.map((choice) => (
                        <label
                          key={choice.label}
                          className="flex min-h-[44px] cursor-pointer items-center gap-3 rounded-md border border-stone-200 p-3 text-base hover:bg-stone-50"
                        >
                          <input
                            type="radio"
                            name={`step-${currentStep.id}`}
                            value={choice.label}
                            disabled={busy}
                            data-testid={`option-${choice.label}`}
                            className="h-5 w-5 accent-[#0f766e]"
                          />
                          <span>{choice.text}</span>
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const checked = (document.querySelector(`input[name="step-${currentStep.id}"]:checked`) as HTMLInputElement | null)?.value
                        if (!checked) {
                          // Empty submit: inline instruction, no advance (A04).
                          setLocalInstruction(currentStep.emptySubmitInstruction)
                          return
                        }
                        void runMutation(() =>
                          answerGuidedStep({
                            guidedSessionId: view.guidedSessionId,
                            stepId: currentStep.id,
                            expectedVersion: view.sessionVersion,
                            choiceLabel: checked,
                          }),
                        )
                      }}
                      data-testid="submit-step"
                      className="mt-4 min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90 disabled:opacity-50"
                    >
                      Submit answer
                    </button>
                  </fieldset>
                ) : currentStep.id === 'reflection' ? (
                  // The demo's scripted fixture and a run-keyed session's REAL
                  // reflection both render read-only: there is nothing to type
                  // at this step. Only the demo/live generation flow (no run)
                  // captures fresh prose here.
                  isRunKeyed || view.mode === 'demo' ? (
                    <div className="mt-4 rounded-md border border-stone-200 bg-stone-50 p-4" data-testid={isRunKeyed ? 'run-reflection' : 'demo-reflection'}>
                      <p className="text-sm font-medium text-stone-700">{isRunKeyed ? 'Your reflection' : 'Demo reflection (scripted)'}</p>
                      <p className="mt-2 whitespace-pre-wrap font-serif text-base leading-relaxed text-stone-900">{view.studentReflection.text}</p>
                      <p className="mt-2 text-base text-stone-800">{currentStep.prompt}</p>
                    </div>
                  ) : (
                    <LiveReflection view={view} busy={busy} describedBy={describedBy} onSave={(text) =>
                      void runMutation(() =>
                        answerGuidedStep({
                          guidedSessionId: view.guidedSessionId,
                          stepId: 'reflection',
                          expectedVersion: view.sessionVersion,
                          answerText: text,
                        }),
                      )
                    } />
                  )
                ) : (
                  <p className="mt-4 text-base text-stone-800">{currentStep.prompt}</p>
                )}

                {progress?.hintServed && currentStep.hint && (
                  <div
                    id="hint-region"
                    data-testid="hint-region"
                    className="mt-4 rounded-md border border-hint-border bg-hint-surface p-3 text-sm text-hint-ink"
                  >
                    <p className="font-medium">Hint</p>
                    <p className="mt-1">{currentStep.hint}</p>
                  </div>
                )}

                {instruction && (
                  <p
                    id="step-instruction-region"
                    role="alert"
                    data-testid="step-instruction"
                    className="mt-4 rounded-md border border-stone-300 bg-stone-50 p-3 text-sm text-stone-800"
                  >
                    {instruction}
                  </p>
                )}

                {view.state.skipped.includes(currentStep.id) && currentStep.takeaway && (
                  <div className="mt-4 rounded-md border border-stone-200 bg-stone-50 p-3" data-testid="step-takeaway">
                    <p className="text-sm font-medium text-stone-700">Takeaway</p>
                    <p className="mt-1 font-serif text-base leading-relaxed text-stone-900">{currentStep.takeaway}</p>
                  </div>
                )}

                {feedback && !staleHere && (
                  <div className="mt-4 rounded-lg border border-stone-200 bg-white p-4" data-testid="step-feedback">
                    <p className="text-sm font-medium text-stone-700">{feedback.title}</p>
                    <p className="mt-2 font-serif text-base leading-relaxed text-stone-900">{feedback.body}</p>
                  </div>
                )}

                {staleHere && (
                  <div className="mt-4 rounded-md border border-hint-border bg-hint-surface p-3 text-sm text-hint-ink" data-testid="stale-feedback">
                    <p>Your answer changed, so this step&apos;s feedback may be out of date.</p>
                    {feedback !== undefined && (
                      <button
                        type="button"
                        onClick={() => void runGeneration(currentStep.id)}
                        data-testid="regenerate-feedback"
                        className="mt-2 min-h-[44px] rounded-md border border-stone-300 bg-white px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
                      >
                        Update feedback
                      </button>
                    )}
                  </div>
                )}

                {generation === 'pending' && (
                  <p className="mt-4 text-sm text-stone-600" data-testid="generation-pending">
                    Feedback is on its way…
                  </p>
                )}

                {generation !== 'idle' && generation !== 'pending' && (
                  <div
                    role="alert"
                    data-testid="generation-error"
                    className="mt-4 rounded-md border border-hint-border bg-hint-surface p-3 text-sm text-hint-ink"
                  >
                    <p>{FAILURE_COPY[generation.kind]}</p>
                    <button
                      type="button"
                      onClick={() => void runGeneration(currentStep.id)}
                      data-testid="generation-retry"
                      className="mt-2 min-h-[44px] rounded-md bg-stone-800 px-3 py-2 text-sm font-medium text-white hover:bg-stone-700"
                    >
                      Retry
                    </button>
                  </div>
                )}

                {/* OD-14 (W04): the composed feedback text, verbatim — the same
                    string feedback_shown stores, on the delivery step. */}
                {view.deliverySummary !== null && currentStep.id === 'correction' && (
                  <div className="mt-4 rounded-md border border-stone-200 bg-stone-50 p-3" data-testid="delivery-summary">
                    <p className="text-sm font-medium text-stone-700">Your feedback, in full</p>
                    <p className="mt-1 whitespace-pre-wrap font-serif text-base leading-relaxed text-stone-900" data-testid="delivery-summary-text">
                      {view.deliverySummary}
                    </p>
                  </div>
                )}

                <div className="mt-6 flex flex-wrap items-center gap-3">
                  {backTo && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runMutation(() =>
                          backGuidedStep({ guidedSessionId: view.guidedSessionId, to: backTo, expectedVersion: view.sessionVersion }),
                        )
                      }
                      data-testid="back-step"
                      className="min-h-[44px] rounded-md border border-stone-300 bg-white px-4 py-2 text-base font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                    >
                      Back
                    </button>
                  )}

                  {currentStep.takeaway && (progress?.status === 'unvisited' || progress?.status === 'active') && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runMutation(() =>
                          skipGuidedStep({ guidedSessionId: view.guidedSessionId, stepId: currentStep.id, expectedVersion: view.sessionVersion }),
                        )
                      }
                      data-testid="skip-step"
                      className="min-h-[44px] rounded-md border border-stone-300 bg-white px-4 py-2 text-base font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                    >
                      Skip
                    </button>
                  )}

                  {currentStep.hint && !progress?.hintServed && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runMutation(() =>
                          notSureGuidedStep({ guidedSessionId: view.guidedSessionId, stepId: currentStep.id, expectedVersion: view.sessionVersion }),
                        )
                      }
                      data-testid="not-sure"
                      className="min-h-[44px] rounded-md border border-hint-border bg-hint-surface px-4 py-2 text-base font-medium text-hint-ink hover:opacity-90 disabled:opacity-50"
                    >
                      Not sure
                    </button>
                  )}

                  {canContinue && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void runMutation(() => continueGuidedStep({ guidedSessionId: view.guidedSessionId, expectedVersion: view.sessionVersion }))
                      }
                      data-testid="continue-step"
                      className="min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90 disabled:opacity-50"
                    >
                      Continue
                    </button>
                  )}

                  {currentStep.id === 'correction' && feedback !== undefined && !staleHere && !view.state.revisionSaved && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        // The opener is the focused save button — remember it so
                        // cancel restores focus exactly where the student was.
                        revisionOpenerRef.current = (document.activeElement as HTMLButtonElement) ?? null
                        setRevisionConfirmOpen(true)
                      }}
                      data-testid="save-revision"
                      className="min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90 disabled:opacity-50"
                    >
                      Save my revised answer
                    </button>
                  )}
                </div>

                {revisionConfirmOpen && (
                  <div
                    ref={revisionConfirmRef}
                    tabIndex={-1}
                    onKeyDown={(event) => {
                      if (handleTrapTab(event, event.currentTarget)) event.preventDefault()
                    }}
                    className="mt-4 rounded-md border border-stone-300 bg-stone-50 p-4 outline-none"
                    data-testid="revision-confirm"
                    role="alertdialog"
                    aria-label="Confirm saving your revised answer"
                  >
                    <p className="text-sm text-stone-800">{view.revisionConfirmationPrompt}</p>
                    <div className="mt-3 flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void saveRevision()}
                        data-testid="confirm-revision"
                        className="min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90 disabled:opacity-50"
                      >
                        Save revision
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRevisionConfirmOpen(false)
                          revisionOpenerRef.current?.focus()
                        }}
                        data-testid="cancel-revision"
                        className="min-h-[44px] rounded-md border border-stone-300 bg-white px-4 py-2 text-base font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
                      >
                        Not yet
                      </button>
                    </div>
                  </div>
                )}
              </article>
            )
          )}
        </section>
      </div>

      <OriginalQuestionDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        item={view.item}
        selectedLetter={view.revision?.original.selectedOption ?? view.studentReflection.selectedOption}
        selectionProvenanceLabel={selectionProvenanceLabel}
        revisedLetter={view.revision?.revised.selectedOption}
        revisedNote="Saved revision — confirmed"
        provenance={itemProvenance}
      />
    </main>
  )
}

/** The reflection step in live mode: the student's own prose, saved to the session's history. */
function LiveReflection({
  view,
  busy,
  describedBy,
  onSave,
}: {
  view: GuidedSessionView
  busy: boolean
  describedBy: string | undefined
  onSave: (text: string) => void
}) {
  const [text, setText] = useState(view.studentReflection.text)
  const savedTextRef = useRef(view.studentReflection.text)

  // Resume and post-save syncs flow through the persisted view; the student's
  // own typing never overwrites stored text with anything newer.
  useEffect(() => {
    if (view.studentReflection.saved && view.studentReflection.text !== savedTextRef.current) {
      savedTextRef.current = view.studentReflection.text
      setText(view.studentReflection.text)
    }
  }, [view.studentReflection.saved, view.studentReflection.text])

  const step = view.steps.find((entry) => entry.id === 'reflection')
  return (
    <fieldset className="mt-4" aria-describedby={describedBy} data-testid="reflection-fieldset">
      <legend className="text-base font-medium text-stone-900">{step?.prompt ?? 'Your reflection'}</legend>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={6}
        data-testid="reflection-textarea"
        className="mt-3 w-full rounded-md border border-stone-300 p-3 font-serif text-base leading-relaxed text-stone-900 focus:border-accent focus:outline-none"
        aria-label="Your reflection"
      />
      <button
        type="button"
        disabled={busy || text.trim().length === 0}
        onClick={() => {
          savedTextRef.current = text
          onSave(text)
        }}
        data-testid="save-reflection"
        className="mt-3 min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90 disabled:opacity-50"
      >
        Save reflection
      </button>
      {view.studentReflection.saved && (
        <p className="mt-2 text-sm text-stone-600" data-testid="reflection-saved">
          Reflection saved.
        </p>
      )}
    </fieldset>
  )
}

/** Completion (brief §5 Figure 6): the saved revision, a transferable strategy, restart after confirmation. */
function CompletionPanel({
  view,
  headingRef,
  onReview,
  onRestart,
  restartDisabled,
  restartConfirmOpen,
  onRestartConfirm,
  onRestartCancel,
}: {
  view: GuidedSessionView
  headingRef: React.RefObject<HTMLHeadingElement | null>
  onReview: () => void
  onRestart: () => void
  restartDisabled: boolean
  restartConfirmOpen: boolean
  onRestartConfirm: () => void
  onRestartCancel: () => void
}) {
  // OD-14: a run-keyed walkthrough's loop path forward is the probe/continue
  // gate on the run's feedback screen; the demo keeps its standalone restart
  // (W09) and a run-keyed restart simply redoes THIS run's walkthrough.
  const isRunKeyed = view.runId !== null
  const restartConfirmRef = useRef<HTMLDivElement>(null)
  const restartOpenerRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (restartConfirmOpen) {
      restartConfirmRef.current?.focus()
    }
  }, [restartConfirmOpen])

  return (
    <article className="rounded-lg border border-stone-200 bg-white p-6" data-testid="completion-panel">
      <h1 ref={headingRef} tabIndex={-1} data-testid="completion-heading" className="text-xl font-medium text-pine focus:outline-none">
        Walkthrough complete
      </h1>
      <p className="mt-3 text-base text-stone-800">{view.completionMessage}</p>

      {view.revision && (
        <div className="mt-4 rounded-md border border-stone-200 bg-stone-50 p-4" data-testid="revision-summary">
          <p className="text-sm font-medium text-stone-700">Your answers, both kept</p>
          <dl className="mt-2 space-y-1 text-sm text-stone-800">
            <div>
              <dt className="inline font-medium">Original: </dt>
              <dd className="inline">
                {view.revision.original.selectedOption} — {view.revision.original.provenance.replace(/_/g, ' ')} · {formatTimestamp(view.revision.original.recordedAt)}
              </dd>
            </div>
            <div>
              <dt className="inline font-medium">Revised: </dt>
              <dd className="inline">
                {view.revision.revised.selectedOption} — {view.revision.revised.provenance} · {formatTimestamp(view.revision.revised.recordedAt)}
              </dd>
            </div>
          </dl>
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onReview}
          data-testid="review-revision-button"
          className="min-h-[44px] rounded-md border border-stone-300 bg-white px-4 py-2 text-base font-medium text-stone-700 hover:bg-stone-50"
        >
          Review original question with revised answer
        </button>
        {isRunKeyed && (
          <a
            href={`/feedback/${view.runId}`}
            data-testid="continue-to-feedback"
            className="min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium leading-6 text-white hover:opacity-90"
          >
            Continue to feedback
          </a>
        )}
        <button
          type="button"
          disabled={restartDisabled}
          onClick={(event) => {
            restartOpenerRef.current = event.currentTarget
            onRestart()
          }}
          data-testid="restart-button"
          className="min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90 disabled:opacity-50"
        >
          {isRunKeyed ? 'Redo this walkthrough' : 'Start a new practice run'}
        </button>
      </div>

      {restartConfirmOpen && (
        <div
          ref={restartConfirmRef}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (handleTrapTab(event, event.currentTarget)) event.preventDefault()
          }}
          className="mt-4 rounded-md border border-stone-300 bg-stone-50 p-4 outline-none"
          data-testid="restart-confirm"
          role="alertdialog"
          aria-label="Confirm starting a new practice run"
        >
          <p className="text-sm text-stone-800">{view.restartConfirmationPrompt}</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              disabled={restartDisabled}
              onClick={onRestartConfirm}
              data-testid="restart-confirm-button"
              className="min-h-[44px] rounded-md bg-accent px-4 py-2 text-base font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              Start new run
            </button>
            <button
              type="button"
              disabled={restartDisabled}
              onClick={() => {
                onRestartCancel()
                restartOpenerRef.current?.focus()
              }}
              data-testid="restart-cancel-button"
              className="min-h-[44px] rounded-md border border-stone-300 bg-white px-4 py-2 text-base font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-50"
            >
              Stay here
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
