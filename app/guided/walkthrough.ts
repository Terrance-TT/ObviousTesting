/**
 * GuidedWalkthrough — the U04 state machine (OD-13 S2). Pure TypeScript, DOM-
 * free, and unit-tested like runWithRetry (AutoRun.tsx:25-44): the React layer
 * renders this state and calls server actions; it owns no flow logic.
 *
 * Item content and the feedback provider are injected behind interfaces — the
 * machine never hardcodes item copy, an answer key, or a diagnosis (A14).
 * Every step is one reasoning move; the machine never auto-advances (a step
 * advances only on an explicit continue after its feedback or takeaway is
 * shown) and never marks the student wrong cumulatively (a retry is always
 * available; attempts never lock anything).
 *
 * The machine is synchronous and side-effect free: transitions return new
 * state, and generated feedback enters only through deliverFeedback, which
 * validates shape and evidence before anything becomes displayable (A08).
 * Persistence is the server layer's job (app/guided/records.ts, S1); restart
 * and revision create new events there — this machine never deletes history.
 */
import { GUIDED_STEP_IDS } from './types'
import type { GuidedFeedbackStepPayload, GuidedPosition, GuidedSelectionProvenance, GuidedStepId } from './types'
import { EvidenceRegistry, GuidedValidationError, validateStepPayload } from './validators'

/** Invalid transition — the caller surfaced a control the state does not allow. */
export class GuidedActionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GuidedActionError'
  }
}

/** Versioned item evidence (brief §2) — the stored source, never rewritten. */
export interface GuidedItemContent {
  itemId: string
  /** The brief's contract id, stamped alongside the stored item (D1). */
  itemAlias: string
  passage: string
  stem: string
  options: readonly { label: string; text: string }[]
  correctAnswer: string
}

/** One choice on a step screen — a step's own question, not the item's options. */
export interface GuidedStepChoice {
  label: string
  text: string
}

export interface GuidedStepDefinition {
  id: GuidedStepId
  title: string
  /** The one reasoning move asked on this screen. */
  prompt: string
  /** Concrete hint served on "Not sure"; null when the step offers no hint. */
  hint: string | null
  /** Copy revealed when the step is skipped; null when skip is not offered. */
  takeaway: string | null
  /** Choices offered; empty for steps with no choice (reflection, correction). */
  choices: readonly GuidedStepChoice[]
  /** Choice labels that complete the step. */
  acceptedAnswers: readonly string[]
  /** What remains sound plus one focused clue, shown on a wrong submit. */
  retryInstruction: string | null
  /** Inline instruction when the student submits with no choice made (A04). */
  emptySubmitInstruction: string
  /** Internal target for the brief's §8 wire field; null except the shift step. */
  correctTarget: string | null
}

/** Demo-mode reflection data, supplied at runtime from the walkthrough config (D3) — never seeded into attempts/reflections. */
export interface GuidedReflectionFixture {
  text: string
  selectedOption: string
  provenance: GuidedSelectionProvenance
}

export interface GuidedWalkthroughConfig {
  /** Stamped onto every guided record; 'U04-1.0' for this walkthrough (D4). */
  policyVersion: string
  item: GuidedItemContent
  steps: readonly GuidedStepDefinition[]
  reflection: GuidedReflectionFixture
  /** Scripted demo coaching per step — scoped to this config alone (A14). */
  demoFeedback: Readonly<Record<GuidedStepId, GuidedFeedbackStepPayload>>
  /** Completion copy: a transferable strategy, never a mastery claim. */
  completionMessage: string
  /** Confirmation copy for saving the revised answer (brief §6 Revision). */
  revisionConfirmationPrompt: string
  /** Confirmation copy for starting a new practice run (brief §6 Restart). */
  restartConfirmationPrompt: string
}

export type GuidedStepStatus = 'unvisited' | 'active' | 'answered' | 'skipped' | 'completed'

export interface GuidedStepProgress {
  status: GuidedStepStatus
  selectedOption: string | null
  hintServed: boolean
  /** Submission count — never a lock, never a failure state. */
  attempts: number
}

export interface GuidedWalkthroughState {
  position: GuidedPosition
  steps: Readonly<Record<GuidedStepId, GuidedStepProgress>>
  /** Every step ever reached, in first-visit order. */
  visited: readonly GuidedStepId[]
  /** Append-only skip history — revisiting clears current skip status, never history (brief §6). */
  skipped: readonly GuidedStepId[]
  /** Bumped when an earlier answer changes; dependent generated steps go stale (brief §6 Back/revisit). */
  contentVersion: number
  feedback: Readonly<Partial<Record<GuidedStepId, GuidedFeedbackStepPayload>>>
  /** Steps whose delivered feedback no longer matches the current answer path. */
  staleFeedback: readonly GuidedStepId[]
  /** Inline instruction from the last rejected submit; null otherwise. */
  instruction: string | null
  awaitingRevisionConfirmation: boolean
  revisionSaved: boolean
  /** Latest polite live-region message (brief §7); the UI announces it without moving focus. */
  announcement: string | null
}

/**
 * The provider contract (brief §10 FeedbackService): the fixture adapter or
 * live server API produces a step payload; validation, timeouts, and typed
 * errors live behind this interface, and the machine accepts a payload only
 * after it passes validation against stored evidence.
 */
export interface GuidedFeedbackProvider {
  generate(context: GuidedGenerationContext): Promise<GuidedFeedbackStepPayload>
}

export interface GuidedGenerationContext {
  stepId: GuidedStepId
  item: GuidedItemContent
  /** The runtime reflection text (demo fixture or the student's live reflection). */
  studentReflection: string
  policyVersion: string
}

/** The evidence sources a walkthrough's generated content may cite. */
export function evidenceSourcesFor(config: GuidedWalkthroughConfig): { id: string; text: string }[] {
  return [
    { id: 'passage', text: config.item.passage },
    { id: 'stem', text: config.item.stem },
    ...config.item.options.map((option) => ({ id: `option:${option.label}`, text: option.text })),
    { id: 'reflection', text: config.reflection.text },
  ]
}

function initialStepProgress(): GuidedStepProgress {
  return { status: 'unvisited', selectedOption: null, hintServed: false, attempts: 0 }
}

function initialWalkthroughState(): GuidedWalkthroughState {
  const steps = {} as Record<GuidedStepId, GuidedStepProgress>
  for (const id of GUIDED_STEP_IDS) {
    steps[id] = initialStepProgress()
  }
  return {
    position: 'passage',
    steps,
    visited: [],
    skipped: [],
    contentVersion: 1,
    feedback: {},
    staleFeedback: [],
    instruction: null,
    awaitingRevisionConfirmation: false,
    revisionSaved: false,
    announcement: null,
  }
}

export class GuidedWalkthrough {
  private state: GuidedWalkthroughState
  private readonly registry: EvidenceRegistry

  constructor(
    /** Item content and scripted copy are injected — nothing U04-specific lives in the machine. */
    private readonly config: GuidedWalkthroughConfig,
  ) {
    this.state = initialWalkthroughState()
    this.registry = new EvidenceRegistry(evidenceSourcesFor(config))
  }

  getState(): GuidedWalkthroughState {
    return this.state
  }

  getConfig(): GuidedWalkthroughConfig {
    return this.config
  }

  /** The five step definitions, in walkthrough order — the step map's spine. */
  getStepDefinitions(): readonly GuidedStepDefinition[] {
    return this.config.steps
  }

  /** The takeaway revealed for a skipped step (fixed interface copy from the config). */
  takeawayFor(stepId: GuidedStepId): string | null {
    return this.config.steps.find((step) => step.id === stepId)?.takeaway ?? null
  }

  /** Marks the entry step visited and active. Idempotent. */
  start(): void {
    const first = this.config.steps[0]
    if (!first) {
      throw new GuidedActionError('Walkthrough config has no steps')
    }
    const steps = { ...this.state.steps, [first.id]: { ...this.state.steps[first.id], status: 'active' } }
    this.state = {
      ...this.state,
      steps,
      visited: this.state.visited.includes(first.id) ? this.state.visited : [...this.state.visited, first.id],
      announcement: `Step 1: ${first.title}`,
    }
  }

  /** The student's demo-mode reflection and selection, for screens that display them (D3). */
  getReflectionFixture(): GuidedReflectionFixture {
    return this.config.reflection
  }

  /**
   * Submits a choice on the current step. A wrong choice shows what remains
   * sound plus one focused clue and permits retry — never a failure state,
   * never an advance. Changing an already-answered step's selection bumps the
   * content version and stales dependent generated steps (brief §6).
   */
  answer(choiceLabel: string): void {
    const step = this.requireCurrentStep()
    if (step.choices.length === 0) {
      throw new GuidedActionError(`Step "${step.id}" does not take a choice`)
    }
    const progress = this.state.steps[step.id]
    // A completed step may be revisited and re-answered (brief §6 Back/revisit):
    // the re-answer re-activates it and stales dependent generated feedback.
    const choice = step.choices.find((entry) => entry.label === choiceLabel)
    if (!choice) {
      throw new GuidedValidationError(`"${choiceLabel}" is not a choice on step "${step.id}"`, 'choice')
    }
    const correct = step.acceptedAnswers.includes(choiceLabel)
    // A change means a prior selection existed and differs — covered from any
    // status (answered, completed by revisit, or a re-answered skip).
    const changedAnswer = progress.selectedOption !== null && progress.selectedOption !== choiceLabel
    const nextProgress: GuidedStepProgress = {
      ...progress,
      status: correct ? 'answered' : 'active',
      selectedOption: choiceLabel,
      attempts: progress.attempts + 1,
    }
    this.state = {
      ...this.state,
      contentVersion: changedAnswer ? this.state.contentVersion + 1 : this.state.contentVersion,
      staleFeedback: changedAnswer ? this.staleDependentFeedback(step.id) : this.state.staleFeedback,
      steps: { ...this.state.steps, [step.id]: nextProgress },
      instruction: correct ? null : step.retryInstruction,
      announcement: correct ? 'Answer saved.' : 'Not quite — one focused clue is below. Your work is preserved.',
    }
  }

  /**
   * "Not sure": reveals one concrete hint in place. Never marks the student
   * wrong, never auto-advances (A03).
   */
  notSure(): void {
    const step = this.requireCurrentStep()
    if (!step.hint) {
      throw new GuidedActionError(`Step "${step.id}" offers no hint`)
    }
    const progress = this.state.steps[step.id]
    this.state = {
      ...this.state,
      steps: { ...this.state.steps, [step.id]: { ...progress, hintServed: true } },
      announcement: 'A hint is available.',
    }
  }

  /**
   * Skip: reveals the takeaway and waits for Continue. Current status becomes
   * "skipped"; the skip history keeps the step even if the student later
   * returns and answers it (brief §6).
   */
  skip(): void {
    const step = this.requireCurrentStep()
    if (!step.takeaway) {
      throw new GuidedActionError(`Step "${step.id}" offers no skip`)
    }
    const progress = this.state.steps[step.id]
    this.state = {
      ...this.state,
      steps: { ...this.state.steps, [step.id]: { ...progress, status: 'skipped' } },
      skipped: this.state.skipped.includes(step.id) ? this.state.skipped : [...this.state.skipped, step.id],
      instruction: null,
      announcement: 'Takeaway revealed.',
    }
  }

  /**
   * A generated payload enters the walkthrough only through here: shape is
   * validated, the id must match the step being served, and every evidence
   * reference must resolve against stored evidence — a rejected payload is a
   * typed error the caller records, never displayable content (A08).
   */
  deliverFeedback(stepId: GuidedStepId, raw: unknown): GuidedFeedbackStepPayload {
    if (this.state.position !== stepId) {
      throw new GuidedValidationError(`Feedback for step "${stepId}" arrived while on "${this.state.position}"`, 'payload.id')
    }
    const payload = validateStepPayload(raw)
    if (payload.id !== stepId) {
      throw new GuidedValidationError(`Payload id "${payload.id}" does not match step "${stepId}"`, 'payload.id')
    }
    this.registry.validatePayloadReferences(payload)
    const feedback = { ...this.state.feedback, [stepId]: payload }
    this.state = {
      ...this.state,
      feedback,
      staleFeedback: this.state.staleFeedback.filter((id) => id !== stepId),
      announcement: 'Feedback is ready.',
    }
    return payload
  }

  /**
   * Continue: the only way a step advances — never fires on its own. A choice
   * step needs an answer with feedback delivered, or a skip with its takeaway;
   * a no-choice step (reflection) continues once its insight is kept; the
   * correction step never continues — it ends through the revision flow.
   */
  continue(): void {
    const step = this.requireCurrentStep()
    const progress = this.state.steps[step.id]
    if (step.id === 'correction') {
      throw new GuidedActionError('The correction step ends through the revision flow, not Continue')
    }
    const feedbackShown = this.state.feedback[step.id] !== undefined
    const ready =
      step.choices.length === 0 || // keep-the-insight-and-continue steps (reflection)
      (progress.status === 'answered' && feedbackShown) ||
      // skipped, or a revisited step already completed (a changed answer leaves it answered/active)
      progress.status === 'skipped' ||
      progress.status === 'completed'
    if (!ready) {
      const why = progress.status === 'answered' ? 'its feedback has not been delivered yet' : `it is ${progress.status}`
      throw new GuidedActionError(`Step "${step.id}" is not ready to continue — ${why}`)
    }
    const steps = { ...this.state.steps, [step.id]: { ...progress, status: 'completed' } }
    const nextIndex = this.config.steps.findIndex((entry) => entry.id === step.id) + 1
    const next = this.config.steps[nextIndex]
    if (!next) {
      throw new GuidedActionError('Continue past the final step — save the revision instead')
    }
    this.state = {
      ...this.state,
      steps: { ...steps, [next.id]: { ...steps[next.id], status: 'active' } },
      position: next.id,
      visited: this.state.visited.includes(next.id) ? this.state.visited : [...this.state.visited, next.id],
      instruction: null,
      announcement: `Step ${nextIndex + 1}: ${next.title}`,
    }
  }

  /**
   * Back / revisit: answers and generated feedback are retained — the step
   * keeps its answered/skipped status, so an unchanged answer can continue
   * straight away, and a skipped step the student now answers clears its
   * current skip status while the skip history keeps the entry (brief §6).
   */
  back(to: GuidedStepId): void {
    const targetProgress = this.state.steps[to]
    if (!targetProgress || !this.state.visited.includes(to)) {
      throw new GuidedActionError(`Cannot revisit "${to}" — it has not been visited`)
    }
    if (this.state.revisionSaved) {
      throw new GuidedActionError('The revision is saved; start a new practice run instead')
    }
    const currentIndex = this.config.steps.findIndex((entry) => entry.id === this.state.position)
    const targetIndex = this.config.steps.findIndex((entry) => entry.id === to)
    if (targetIndex >= currentIndex) {
      throw new GuidedActionError(`Cannot go back to "${to}" — it is not behind the current step`)
    }
    const target = this.config.steps[targetIndex]
    if (!target) {
      throw new GuidedActionError(`No step definition for "${to}"`)
    }
    this.state = {
      ...this.state,
      position: to,
      instruction: null,
      announcement: `Revisiting step ${targetIndex + 1}: ${target.title}`,
    }
  }

  /** Empty submit on the current step: inline instruction, no advance (A04). */
  submitEmpty(): void {
    const step = this.requireCurrentStep()
    this.state = {
      ...this.state,
      instruction: step.emptySubmitInstruction,
      announcement: 'Choose an answer to continue.',
    }
  }

  /** Step 5: asks to save the revised answer — the confirmation the brief requires. */
  requestRevision(): void {
    if (this.state.revisionSaved) {
      throw new GuidedActionError('The revision is already saved')
    }
    this.requireCurrentStep('correction')
    this.state = {
      ...this.state,
      awaitingRevisionConfirmation: true,
      announcement: 'Confirm to save your revised answer.',
    }
  }

  /**
   * The confirmed revision: position moves to completion. The caller records
   * the original/revised event pair (app/guided/records.ts) — success in the
   * UI appears only after that commit succeeds (brief §6).
   */
  confirmRevision(): void {
    if (!this.state.awaitingRevisionConfirmation) {
      throw new GuidedActionError('Revision must be requested before it is confirmed')
    }
    this.state = {
      ...this.state,
      position: 'completion',
      awaitingRevisionConfirmation: false,
      revisionSaved: true,
      announcement: 'Your revised answer has been saved.',
    }
  }

  cancelRevision(): void {
    if (!this.state.awaitingRevisionConfirmation) {
      return
    }
    this.state = { ...this.state, awaitingRevisionConfirmation: false, announcement: null }
  }

  /** Restart confirmation copy (brief §6 Restart) — the UI asks before starting fresh. */
  restartConfirmationPrompt(): string {
    return this.config.restartConfirmationPrompt
  }

  /**
   * A confirmed restart yields a fresh state for a NEW run; the caller
   * persists it as a new guided session — prior responses and evidence are
   * never deleted (brief §6; A07).
   */
  confirmedRestart(): GuidedWalkthroughState {
    const fresh = initialWalkthroughState()
    this.state = fresh
    this.start()
    return this.state
  }

  private staleDependentFeedback(answeredStepId: GuidedStepId): GuidedStepId[] {
    const answeredIndex = this.config.steps.findIndex((step) => step.id === answeredStepId)
    // The answered step's own feedback describes the old answer too.
    const dependent = [answeredStepId, ...this.config.steps.slice(answeredIndex + 1).map((step) => step.id)]
    return Object.keys(this.state.feedback)
      .filter((id) => dependent.includes(id as GuidedStepId))
      .map((id) => id as GuidedStepId)
  }

  private requireCurrentStep(expected?: GuidedStepId): GuidedStepDefinition {
    const position = this.state.position
    if (position === 'completion') {
      throw new GuidedActionError('The walkthrough is complete')
    }
    const step = this.config.steps.find((entry) => entry.id === position)
    if (!step) {
      throw new GuidedActionError(`No step definition for "${position}"`)
    }
    if (expected && step.id !== expected) {
      throw new GuidedActionError(`This action belongs to step "${expected}", not "${step.id}"`)
    }
    return step
  }
}
