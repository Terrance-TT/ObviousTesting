'use server'

/**
 * Guided-flow server actions (OD-13 S3) — the U04 loop layer. Convention
 * follows app/loop/actions.ts: these actions resolve the acting student
 * explicitly (the S4 route/loop wrappers resolve the cookie session and map
 * GuidedAuthorizationError to a 404, exactly as app/loop/guards.ts does),
 * verify ownership before anything else, and call the record layer
 * (sessionStore/records) which owns the writes and the server clock.
 *
 * Failure surfaces, deliberately split:
 *  - Thrown typed errors: authorization (→ 404), stale write (→ re-read and
 *    reapply, A10), flow violations, configuration.
 *  - Returned results: generation failures are VALUES, not throws (A09) —
 *    timeout, service, validation, rate-limit and configuration failures
 *    return { ok: false, failure } with the student's work untouched and
 *    retry safe. There is no fixture fallback on any of these paths (A15).
 *
 * Every mutation is CAS-guarded by the session_version the client last saw,
 * and timestamps come only from the server clock (D6) — client `*At` keys are
 * rejected at the door.
 */
import { ActionError, expectEnum, expectString, forbidClientTimestamps } from '../actions/validate'
import { GUIDED_POLICY_VERSION, U04_ITEM_ALIAS, U04_ITEM_ID, U04_WALKTHROUGH_CONFIG } from './config'
import { GuidedConfigurationError, GuidedFlowError } from './errors'
import { buildGenerationRequest } from './generation/provider'
import { resolveGuidedStepProvider } from './generation/resolve'
import { checkGenerationRate } from './rateLimit'
import { getGuidedFeedback, getGuidedFeedbackRowsForSession, getGuidedRevisionRowsForSession, recordGuidedFeedback } from './records'
import { exposureForStep, replayGuidedWalkthrough, registryFor, type GuidedExposure } from './replay'
import {
  applyGuidedSessionUpdate,
  completeGuidedRevision,
  createGuidedSession,
  getGuidedStepEvents,
  getOwnedGuidedSession,
  insertStepEvent,
} from './sessionStore'
import { GUIDED_MODES, GUIDED_STEP_IDS } from './types'
import type { GuidedFeedbackStepPayload, GuidedMode, GuidedPosition, GuidedStepId } from './types'
import type { GuidedGenerationFailure } from './generation/provider'
import type { GuidedReflectionProvenance } from './validators'
import type { GuidedItemContent, GuidedStepDefinition, GuidedWalkthrough, GuidedWalkthroughState } from './walkthrough'

export interface GuidedRevisionView {
  revisionId: string
  original: { selectedOption: string; provenance: string; recordedAt: string }
  revised: { selectedOption: string; provenance: string; recordedAt: string }
}

/**
 * The reflection text the walkthrough screen renders, restored on resume
 * (A07). Demo serves the config's fixture (D3, labeled as such); live serves
 * the student's own prose captured at the reflection step, or nothing before
 * they write it — never the fixture text (A15).
 */
export interface GuidedReflectionView {
  text: string
  saved: boolean
  source: 'demo-fixture' | 'student'
  /** The stored selection provenance, for the dialog's provenance line (D3). */
  selectionProvenance: string
  /** The original selection the walkthrough discusses (demo fixture or the item's recorded answer path). */
  selectedOption: string
}

/** What the walkthrough screen renders, derived entirely from persisted state. */
export interface GuidedSessionView {
  guidedSessionId: string
  mode: GuidedMode
  policyVersion: string
  sessionVersion: number
  position: GuidedPosition
  state: GuidedWalkthroughState
  steps: readonly GuidedStepDefinition[]
  item: GuidedItemContent
  /** D6: server-side exposure per step — known at first display, unknown before. */
  exposure: Record<GuidedStepId, GuidedExposure>
  studentReflection: GuidedReflectionView
  /** Fixed interface copy for the two confirmations the UI must ask (brief §6). */
  revisionConfirmationPrompt: string
  restartConfirmationPrompt: string
  revision: GuidedRevisionView | null
  completionMessage: string | null
}

export interface GuidedGenerationOutcome {
  ok: boolean
  payload?: GuidedFeedbackStepPayload
  failure?: GuidedGenerationFailure
  /** True when a retry hit the dedupe index and the stored payload was returned (A10). */
  deduped?: boolean
  modelId?: string
  promptVersion?: string
}

/** Entry (D2/D3): an explicit mode choice starts a new walkthrough run. */
export async function startGuidedSessionAction(input: {
  userId: string
  sessionId: string
  mode: GuidedMode
}): Promise<{ guidedSessionId: string; sessionVersion: number }> {
  forbidClientTimestamps(input, 'startGuidedSessionAction')
  const userId = expectString(input.userId, 'userId')
  const sessionId = expectString(input.sessionId, 'sessionId')
  const mode = expectEnum(input.mode, GUIDED_MODES, 'mode') as GuidedMode

  // Refuse an unservable mode at entry (live without a key) — never mid-flow,
  // never by quietly serving demo content instead (A15).
  resolveGuidedStepProvider(mode, U04_WALKTHROUGH_CONFIG)
  const row = createGuidedSession({
    userId,
    sessionId,
    mode,
    policyVersion: GUIDED_POLICY_VERSION,
    item: { itemId: U04_ITEM_ID, itemAlias: U04_ITEM_ALIAS },
  })
  return { guidedSessionId: row.id, sessionVersion: row.sessionVersion }
}

/** The walkthrough screen's render input, replayed from persisted state (A07 resume). */
export async function getGuidedSessionViewAction(input: {
  guidedSessionId: string
  userId: string
}): Promise<GuidedSessionView> {
  forbidClientTimestamps(input, 'getGuidedSessionViewAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')
  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const config = configForSession(row)
  const machine = replayFor(row, config)
  const stepEvents = getGuidedStepEvents(guidedSessionId)

  const exposure = {} as Record<GuidedStepId, GuidedExposure>
  for (const stepId of GUIDED_STEP_IDS) {
    exposure[stepId] = exposureForStep(stepId, stepEvents)
  }
  const revisionRows = getGuidedRevisionRowsForSession(guidedSessionId)
  const original = revisionRows.find((entry) => entry.role === 'original')
  const revised = revisionRows.find((entry) => entry.role === 'revised')

  return {
    guidedSessionId,
    mode: expectEnum(row.mode, GUIDED_MODES, 'mode') as GuidedMode,
    policyVersion: row.policyVersion,
    sessionVersion: row.sessionVersion,
    position: machine.getState().position,
    state: machine.getState(),
    steps: config.steps,
    item: config.item,
    exposure,
    studentReflection: reflectionViewFor(row, config, stepEvents),
    revisionConfirmationPrompt: config.revisionConfirmationPrompt,
    restartConfirmationPrompt: config.restartConfirmationPrompt,
    revision:
      original && revised
        ? {
            revisionId: original.revisionId,
            original: {
              selectedOption: original.selectedOption,
              provenance: original.provenance,
              recordedAt: original.recordedAt,
            },
            revised: {
              selectedOption: revised.selectedOption,
              provenance: revised.provenance,
              recordedAt: revised.recordedAt,
            },
          }
        : null,
    completionMessage: machine.getState().position === 'completion' ? config.completionMessage : null,
  }
}

/** A step answer: a choice (retried on a miss, never locked), or the student's own prose. */
export async function answerGuidedStepAction(input: {
  guidedSessionId: string
  userId: string
  stepId: GuidedStepId
  expectedVersion: number
  choiceLabel?: string
  answerText?: string
}): Promise<{ sessionVersion: number; instruction: string | null; announcement: string | null }> {
  forbidClientTimestamps(input, 'answerGuidedStepAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')
  const stepId = expectEnum(input.stepId, GUIDED_STEP_IDS, 'stepId') as GuidedStepId
  const hasChoice = input.choiceLabel !== undefined
  const hasText = input.answerText !== undefined
  if (hasChoice === hasText) {
    throw new GuidedFlowError('Submit exactly one of a choice label or answer text')
  }

  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const config = configForSession(row)
  const machine = replayFor(row, config)
  requirePosition(machine, stepId)

  const step = config.steps.find((entry) => entry.id === stepId)
  if (!step) {
    throw new GuidedFlowError(`No step definition for "${stepId}"`)
  }
  let selectedOption: string | null = null
  let answerText: string | null = null
  if (hasChoice) {
    const choiceLabel = expectString(input.choiceLabel, 'choiceLabel')
    machine.answer(choiceLabel) // wrong answers keep the step open with its retry instruction
    selectedOption = choiceLabel
  } else {
    if (step.choices.length > 0) {
      throw new GuidedFlowError(`Step "${stepId}" takes a choice, not free text`)
    }
    answerText = expectString(input.answerText, 'answerText')
  }

  const updated = applyGuidedSessionUpdate({
    guidedSessionId,
    expectedVersion: input.expectedVersion,
    write: (tx) => {
      insertStepEvent(tx, { guidedSessionId, stepId, eventKind: 'answered', selectedOption, answerText })
    },
  })
  const state = machine.getState()
  return { sessionVersion: updated.sessionVersion, instruction: state.instruction, announcement: state.announcement }
}

/** "Not sure": one concrete hint, served in place; never marks wrong, never advances (A03). */
export async function notSureGuidedStepAction(input: {
  guidedSessionId: string
  userId: string
  stepId: GuidedStepId
  expectedVersion: number
}): Promise<{ sessionVersion: number; hint: string }> {
  forbidClientTimestamps(input, 'notSureGuidedStepAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')
  const stepId = expectEnum(input.stepId, GUIDED_STEP_IDS, 'stepId') as GuidedStepId

  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const config = configForSession(row)
  const machine = replayFor(row, config)
  const step = requirePosition(machine, stepId)
  if (!step.hint) {
    throw new GuidedFlowError(`Step "${stepId}" offers no hint`)
  }
  machine.notSure()

  const updated = applyGuidedSessionUpdate({
    guidedSessionId,
    expectedVersion: input.expectedVersion,
    write: (tx) => {
      insertStepEvent(tx, { guidedSessionId, stepId, eventKind: 'hint_served', hintText: step.hint })
    },
  })
  return { sessionVersion: updated.sessionVersion, hint: step.hint }
}

/** Skip: the takeaway is revealed and the step joins the skip history (A05). */
export async function skipGuidedStepAction(input: {
  guidedSessionId: string
  userId: string
  stepId: GuidedStepId
  expectedVersion: number
}): Promise<{ sessionVersion: number; takeaway: string }> {
  forbidClientTimestamps(input, 'skipGuidedStepAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')
  const stepId = expectEnum(input.stepId, GUIDED_STEP_IDS, 'stepId') as GuidedStepId

  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const config = configForSession(row)
  const machine = replayFor(row, config)
  const step = requirePosition(machine, stepId)
  if (!step.takeaway) {
    throw new GuidedFlowError(`Step "${stepId}" offers no skip`)
  }
  machine.skip()

  const skipped = machine.getState().skipped
  const updated = applyGuidedSessionUpdate({
    guidedSessionId,
    expectedVersion: input.expectedVersion,
    next: { skippedSteps: [...skipped] },
    write: (tx) => {
      insertStepEvent(tx, { guidedSessionId, stepId, eventKind: 'skipped', takeawayText: step.takeaway })
    },
  })
  return { sessionVersion: updated.sessionVersion, takeaway: step.takeaway }
}

/** Continue: the only advance, gated by the machine's readiness rules. */
export async function continueGuidedStepAction(input: {
  guidedSessionId: string
  userId: string
  expectedVersion: number
}): Promise<{ sessionVersion: number; position: GuidedPosition }> {
  forbidClientTimestamps(input, 'continueGuidedStepAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')

  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const config = configForSession(row)
  const machine = replayFor(row, config)
  const from = machine.getState().position
  if (from === 'completion') {
    throw new GuidedFlowError('The walkthrough is complete')
  }
  machine.continue()
  const nextStepId = machine.getState().position
  if (nextStepId === 'completion') {
    throw new GuidedFlowError('Continue past the final step — save the revision instead')
  }
  const visited = [...machine.getState().visited]

  const updated = applyGuidedSessionUpdate({
    guidedSessionId,
    expectedVersion: input.expectedVersion,
    next: { currentStep: nextStepId, visitedSteps: visited },
    write: (tx) => {
      insertStepEvent(tx, { guidedSessionId, stepId: nextStepId, eventKind: 'visited' })
    },
  })
  return { sessionVersion: updated.sessionVersion, position: nextStepId }
}

/** Back / revisit: answers and feedback are retained; the skip history never shrinks (A05). */
export async function backGuidedStepAction(input: {
  guidedSessionId: string
  userId: string
  to: GuidedStepId
  expectedVersion: number
}): Promise<{ sessionVersion: number; position: GuidedPosition }> {
  forbidClientTimestamps(input, 'backGuidedStepAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')
  const to = expectEnum(input.to, GUIDED_STEP_IDS, 'to') as GuidedStepId

  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const config = configForSession(row)
  const machine = replayFor(row, config)
  machine.back(to)

  const updated = applyGuidedSessionUpdate({
    guidedSessionId,
    expectedVersion: input.expectedVersion,
    next: { currentStep: to },
    write: (tx) => {
      insertStepEvent(tx, { guidedSessionId, stepId: to, eventKind: 'revisited' })
    },
  })
  return { sessionVersion: updated.sessionVersion, position: to }
}

/**
 * Step coaching (A09/A15): dedupe first (a retry returns the payload the
 * student already saw), then rate-limit, then generate. Every failure mode —
 * timeout, service, validation, rate-limit, configuration — comes back as a
 * typed failure value with nothing written and nothing lost; there is no path
 * here that substitutes fixture content for a failed live call.
 */
export async function generateGuidedFeedbackAction(input: {
  guidedSessionId: string
  userId: string
  stepId: GuidedStepId
}): Promise<GuidedGenerationOutcome> {
  forbidClientTimestamps(input, 'generateGuidedFeedbackAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')
  const stepId = expectEnum(input.stepId, GUIDED_STEP_IDS, 'stepId') as GuidedStepId

  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const config = configForSession(row)

  // Idempotent retry: the stored payload IS the student's feedback — re-show
  // it rather than minting a second event (A10; the unique index backs this).
  const existing = getGuidedFeedback(guidedSessionId, stepId)
  if (existing) {
    return {
      ok: true,
      payload: JSON.parse(existing.payload) as GuidedFeedbackStepPayload,
      deduped: true,
      modelId: existing.modelId,
      promptVersion: existing.promptVersion,
    }
  }

  try {
    checkGenerationRate(`guided-generation:${guidedSessionId}`)
  } catch (error) {
    if (error instanceof Error && error.name === 'GuidedRateLimitError') {
      const retryAfterMs = (error as { retryAfterMs?: number }).retryAfterMs ?? 60_000
      return { ok: false, failure: { kind: 'rate_limited', message: 'Too many generation attempts; retry shortly', retryAfterMs, modelId: '', promptVersion: '' } }
    }
    throw error
  }

  const machine = replayFor(row, config)
  requirePosition(machine, stepId)

  const provider = resolveGuidedStepProvider(row.mode as GuidedMode, config)
  const request = buildGenerationRequest({
    item: config.item,
    // The walkthrough's premise selection (the answer under discussion) —
    // runtime demo data per D3, never seeded into attempts/reflections.
    selectedAnswer: config.reflection.selectedOption,
    selectionProvenance: config.reflection.provenance,
    // Demo serves the config's fixture reflection; live serves the student's
    // own prose captured at the reflection step — or, before it is written,
    // an explicit retrospective placeholder. Never the fixture text (A15).
    studentReflection: studentReflectionFor(row, config),
    reflectionProvenance: reflectionProvenanceFor(row),
    attemptId: guidedSessionId,
    policyVersion: config.policyVersion,
  })

  const result = await provider.generate(request, stepId)
  if (!result.ok) {
    return { ok: false, failure: result.failure }
  }

  // Server-side validation before display (A08): evidence ids resolve, quoted
  // prose verifies against stored evidence, and the machine accepts the
  // payload for the step it is on. A rejection is a typed failure — the raw
  // payload is never shown, never stored.
  const registry = registryFor(config)
  try {
    registry.validatePayloadReferences(result.payload)
    registry.verifyPayloadQuotes(result.payload.body)
    machine.deliverFeedback(stepId, result.payload)
  } catch (error) {
    if (error instanceof ActionError) {
      throw error
    }
    return {
      ok: false,
      failure: {
        kind: 'validation',
        message: error instanceof Error ? error.message : 'Generated feedback failed validation',
        modelId: provider.modelId,
        promptVersion: provider.promptVersion,
      },
    }
  }

  const recorded = recordGuidedFeedback({
    guidedSessionId,
    stepId,
    modelId: provider.modelId,
    promptVersion: provider.promptVersion,
    payload: result.payload,
  })
  return { ok: true, payload: result.payload, deduped: recorded.deduped, modelId: provider.modelId, promptVersion: provider.promptVersion }
}

/**
 * The confirmed revision (A06/A10): original and revised answers committed as
 * separate rows with provenance, in the same transaction that moves the
 * walkthrough to completion. The confirmation prompt belongs to the UI; this
 * action IS the confirmed save.
 */
export async function saveGuidedRevisionAction(input: {
  guidedSessionId: string
  userId: string
  revisedOption: string
  expectedVersion: number
}): Promise<{ revisionId: string; ids: [string, string]; deduped: boolean; sessionVersion: number }> {
  forbidClientTimestamps(input, 'saveGuidedRevisionAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')
  const revisedOption = expectString(input.revisedOption, 'revisedOption')

  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const config = configForSession(row)
  const machine = replayFor(row, config)

  if (!config.item.options.some((option) => option.label === revisedOption)) {
    throw new GuidedFlowError(`"${revisedOption}" is not an answer choice on this item`)
  }
  machine.requestRevision()
  machine.confirmRevision()

  const commit = completeGuidedRevision({
    guidedSessionId,
    expectedVersion: input.expectedVersion,
    original: { selectedOption: config.reflection.selectedOption, provenance: config.reflection.provenance },
    revised: { selectedOption: revisedOption, provenance: 'confirmed' },
  })
  return { revisionId: commit.revisionId, ids: commit.ids, deduped: commit.deduped, sessionVersion: commit.session.sessionVersion }
}

/** Restart (A07): a NEW session row; the prior run's history is never touched. */
export async function restartGuidedSessionAction(input: {
  guidedSessionId: string
  userId: string
}): Promise<{ guidedSessionId: string; sessionVersion: number }> {
  forbidClientTimestamps(input, 'restartGuidedSessionAction')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const userId = expectString(input.userId, 'userId')

  const row = getOwnedGuidedSession(guidedSessionId, userId)
  const mode = expectEnum(row.mode, GUIDED_MODES, 'mode') as GuidedMode
  resolveGuidedStepProvider(mode, U04_WALKTHROUGH_CONFIG)
  const fresh = createGuidedSession({
    userId,
    sessionId: row.sessionId,
    mode,
    policyVersion: row.policyVersion,
    item: { itemId: row.itemId, itemAlias: row.itemAlias },
  })
  return { guidedSessionId: fresh.id, sessionVersion: fresh.sessionVersion }
}

/** The walkthrough config a session is served from — one item, one config (A14). */
function configForSession(row: { itemId: string }) {
  if (row.itemId !== U04_ITEM_ID) {
    throw new GuidedConfigurationError(`No walkthrough config for item "${row.itemId}"`)
  }
  return U04_WALKTHROUGH_CONFIG
}

function reflectionViewFor(
  row: { mode: string },
  config: typeof U04_WALKTHROUGH_CONFIG,
  stepEvents: ReturnType<typeof getGuidedStepEvents>,
): GuidedReflectionView {
  if (row.mode === 'demo') {
    return { text: config.reflection.text, saved: true, source: 'demo-fixture', selectionProvenance: config.reflection.provenance, selectedOption: config.reflection.selectedOption }
  }
  const captured = stepEvents
    .filter((event) => event.stepId === 'reflection' && event.eventKind === 'answered' && event.answerText !== null)
    .at(-1)
  return {
    text: captured?.answerText ?? '',
    saved: captured !== undefined,
    source: 'student',
    selectionProvenance: config.reflection.provenance,
    selectedOption: config.reflection.selectedOption,
  }
}

/** Replays the session's persisted history into the state machine. */
function replayFor(row: { id: string; currentStep: string }, config: Parameters<typeof replayGuidedWalkthrough>[0]) {
  const machine = replayGuidedWalkthrough(
    config,
    getGuidedStepEvents(row.id),
    getGuidedFeedbackRowsForSession(row.id).map((entry) => ({
      stepId: entry.stepId,
      payload: entry.payload,
      createdAt: entry.createdAt,
      id: entry.id,
    })),
    getGuidedRevisionRowsForSession(row.id).map((entry) => ({
      revisionId: entry.revisionId,
      role: entry.role,
      recordedAt: entry.recordedAt,
      id: entry.id,
    })),
  )
  const position = machine.getState().position
  if (position !== row.currentStep) {
    throw new GuidedFlowError(`Guided history replays to "${position}" but the session row says "${row.currentStep}"`)
  }
  return machine
}

function requirePosition(machine: GuidedWalkthrough, stepId: GuidedStepId): GuidedStepDefinition {
  const position = machine.getState().position
  if (position !== stepId) {
    throw new GuidedFlowError(`Step "${stepId}" is not the current step ("${position}")`)
  }
  const step = machine.getStepDefinitions().find((entry) => entry.id === stepId)
  if (!step) {
    throw new GuidedFlowError(`No step definition for "${stepId}"`)
  }
  return step
}

/**
 * The student reflection a generation is grounded in. Demo serves the config's
 * fixture text (D3). Live serves the student's own prose captured at the
 * reflection step — NEVER the fixture text (A15). Before the student has
 * written it (steps 1–2 run before step 3), the request carries an explicit
 * placeholder and a 'retrospective' provenance: honest context for the
 * provider, never a silent substitution of demo content.
 */
const REFLECTION_NOT_YET_WRITTEN = '(The student has not written their reflection yet — it is captured later in this walkthrough.)'

function studentReflectionFor(
  row: { mode: string; id: string },
  config: { reflection: { text: string } },
): string {
  if (row.mode === 'demo') {
    return config.reflection.text
  }
  const reflectionEvents = getGuidedStepEvents(row.id).filter(
    (event) => event.stepId === 'reflection' && event.eventKind === 'answered' && event.answerText !== null,
  )
  const captured = reflectionEvents[reflectionEvents.length - 1]
  return captured?.answerText ?? REFLECTION_NOT_YET_WRITTEN
}

/** Provenance follows the source: the student's words are 'original', the placeholder is 'retrospective'. */
function reflectionProvenanceFor(row: { mode: string; id: string }): GuidedReflectionProvenance {
  if (row.mode === 'demo') {
    return 'original'
  }
  const captured = getGuidedStepEvents(row.id).some(
    (event) => event.stepId === 'reflection' && event.eventKind === 'answered' && event.answerText !== null,
  )
  return captured ? 'original' : 'retrospective'
}
