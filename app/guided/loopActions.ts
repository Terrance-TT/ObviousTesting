'use server'

/**
 * Guided-loop server actions (OD-13 S4) — the route/loop wrappers S3's
 * actions.ts expects: each resolves the acting student from the cookie
 * session (app/loop/session.ts), verifies ownership inside the S3 action,
 * and maps typed errors to results the client can act on. A foreign guided
 * session id is indistinguishable from a mistyped URL — the page load maps it
 * to a 404 (notFound), exactly as app/loop/guards.ts does for loop records.
 *
 * Every mutation returns the freshly re-read session view alongside its
 * result: the client renders from persisted state only (A07 resume), and a
 * stale writer (A10) receives the newer stored view without discarding it.
 */
import { redirect } from 'next/navigation'
import { getLiveSession } from '../loop/session'
import { ActionError } from '../actions/validate'
import {
  answerGuidedStepAction,
  backGuidedStepAction,
  continueGuidedStepAction,
  generateGuidedFeedbackAction,
  getGuidedSessionViewAction,
  notSureGuidedStepAction,
  restartGuidedSessionAction,
  saveGuidedRevisionAction,
  skipGuidedStepAction,
  startGuidedSessionAction,
} from './actions'
import { GuidedAuthorizationError, GuidedFlowError, GuidedStaleWriteError } from './errors'
import type { GuidedGenerationFailure } from './generation/provider'
import type { GuidedStepId } from './types'
import type { GuidedSessionView } from './actions'

/** What a guided mutation returns: the result plus the view it left behind. */
export type GuidedMutationResult =
  | { ok: true; view: GuidedSessionView }
  | { ok: false; reason: 'stale'; view: GuidedSessionView }
  | { ok: false; reason: 'not-found' }
  | { ok: false; reason: 'flow'; message: string }

/** The generation endpoint's result (A09): failures are values, never throws. */
export type GuidedGenerateResult =
  | { ok: true; view: GuidedSessionView; deduped: boolean; modelId: string; promptVersion: string }
  | { ok: false; reason: 'generation'; failure: GuidedGenerationFailure; view: GuidedSessionView }
  | { ok: false; reason: 'stale' | 'not-found' | 'flow'; view?: GuidedSessionView; message?: string }

/** The failure cases shared by every mutation wrapper. */
type GuidedMutationFailure = Exclude<GuidedMutationResult, { ok: true }>

async function requireUserId(): Promise<string> {
  const session = await getLiveSession()
  if (!session) {
    // The guided flow hangs off the consented cookie session; without one the
    // only honest move is the consent page, never an anonymous record.
    redirect('/consent')
  }
  return session.userId
}

/**
 * The typed-error branch shared by every mutation wrapper. Returns null for
 * errors the wrapper must not swallow (never a silent catch).
 */
async function mutationFailure(error: unknown, guidedSessionId: string, userId: string): Promise<GuidedMutationFailure | null> {
  if (error instanceof GuidedAuthorizationError) {
    return { ok: false, reason: 'not-found' }
  }
  if (error instanceof GuidedStaleWriteError) {
    // The newer writer's state stands — re-read it so the client catches up
    // instead of discarding newer work (A10).
    const view = await getGuidedSessionViewAction({ guidedSessionId, userId })
    return { ok: false, reason: 'stale', view }
  }
  if (error instanceof GuidedFlowError || error instanceof ActionError) {
    return { ok: false, reason: 'flow', message: error.message }
  }
  return null
}

async function freshView(guidedSessionId: string, userId: string): Promise<GuidedSessionView> {
  return getGuidedSessionViewAction({ guidedSessionId, userId })
}

/** Entry (D2): the explicit mode choice starts a run, then redirects to it. */
export async function startGuided(formData: FormData): Promise<void> {
  const userId = await requireUserId()
  const session = await getLiveSession()
  if (!session) {
    redirect('/consent')
  }
  const mode = String(formData.get('mode') ?? '')
  const { guidedSessionId } = await startGuidedSessionAction({ userId, sessionId: session.sessionId, mode: mode as 'demo' | 'live' })
  redirect(`/guided/${guidedSessionId}`)
}

export async function answerGuidedStep(input: {
  guidedSessionId: string
  stepId: GuidedStepId
  expectedVersion: number
  choiceLabel?: string
  answerText?: string
}): Promise<GuidedMutationResult> {
  const userId = await requireUserId()
  try {
    await answerGuidedStepAction({ ...input, userId })
    return { ok: true, view: await freshView(input.guidedSessionId, userId) }
  } catch (error) {
    const failure = await mutationFailure(error, input.guidedSessionId, userId)
    if (failure) return failure
    throw error
  }
}

/** "Not sure": the hint comes back for the region's aria association (A03). */
export async function notSureGuidedStep(input: {
  guidedSessionId: string
  stepId: GuidedStepId
  expectedVersion: number
}): Promise<GuidedMutationResult & { hint?: string }> {
  const userId = await requireUserId()
  try {
    const result = await notSureGuidedStepAction({ ...input, userId })
    return { ok: true, view: await freshView(input.guidedSessionId, userId), hint: result.hint }
  } catch (error) {
    const failure = await mutationFailure(error, input.guidedSessionId, userId)
    if (failure) return failure
    throw error
  }
}

export async function skipGuidedStep(input: {
  guidedSessionId: string
  stepId: GuidedStepId
  expectedVersion: number
}): Promise<GuidedMutationResult & { takeaway?: string }> {
  const userId = await requireUserId()
  try {
    const result = await skipGuidedStepAction({ ...input, userId })
    return { ok: true, view: await freshView(input.guidedSessionId, userId), takeaway: result.takeaway }
  } catch (error) {
    const failure = await mutationFailure(error, input.guidedSessionId, userId)
    if (failure) return failure
    throw error
  }
}

export async function continueGuidedStep(input: {
  guidedSessionId: string
  expectedVersion: number
}): Promise<GuidedMutationResult> {
  const userId = await requireUserId()
  try {
    await continueGuidedStepAction({ ...input, userId })
    return { ok: true, view: await freshView(input.guidedSessionId, userId) }
  } catch (error) {
    const failure = await mutationFailure(error, input.guidedSessionId, userId)
    if (failure) return failure
    throw error
  }
}

export async function backGuidedStep(input: {
  guidedSessionId: string
  to: GuidedStepId
  expectedVersion: number
}): Promise<GuidedMutationResult> {
  const userId = await requireUserId()
  try {
    await backGuidedStepAction({ ...input, userId })
    return { ok: true, view: await freshView(input.guidedSessionId, userId) }
  } catch (error) {
    const failure = await mutationFailure(error, input.guidedSessionId, userId)
    if (failure) return failure
    throw error
  }
}

export async function generateGuidedFeedback(input: {
  guidedSessionId: string
  stepId: GuidedStepId
}): Promise<GuidedGenerateResult> {
  const userId = await requireUserId()
  try {
    const outcome = await generateGuidedFeedbackAction({ ...input, userId })
    const view = await freshView(input.guidedSessionId, userId)
    if (outcome.ok) {
      return {
        ok: true,
        view,
        deduped: outcome.deduped ?? false,
        modelId: outcome.modelId ?? '',
        promptVersion: outcome.promptVersion ?? '',
      }
    }
    if (!outcome.failure) {
      // A rejection without a typed failure is a server fault, not a student-facing
      // generation outcome — never invented into a fake kind.
      return { ok: false, reason: 'flow', message: 'Feedback cannot be generated right now.', view }
    }
    return { ok: false, reason: 'generation', failure: outcome.failure, view }
  } catch (error) {
    const failure = await mutationFailure(error, input.guidedSessionId, userId)
    if (failure) return failure
    throw error
  }
}

export async function saveGuidedRevision(input: {
  guidedSessionId: string
  revisedOption: string
  expectedVersion: number
}): Promise<GuidedMutationResult> {
  const userId = await requireUserId()
  try {
    await saveGuidedRevisionAction({ ...input, userId })
    return { ok: true, view: await freshView(input.guidedSessionId, userId) }
  } catch (error) {
    const failure = await mutationFailure(error, input.guidedSessionId, userId)
    if (failure) return failure
    throw error
  }
}

/** Restart (A07): a NEW guided session row; the client navigates to it. */
export async function restartGuidedSession(input: {
  guidedSessionId: string
}): Promise<{ guidedSessionId: string } | { ok: false; reason: 'not-found' }> {
  const userId = await requireUserId()
  try {
    const fresh = await restartGuidedSessionAction({ ...input, userId })
    return { guidedSessionId: fresh.guidedSessionId }
  } catch (error) {
    if (error instanceof GuidedAuthorizationError) {
      return { ok: false, reason: 'not-found' }
    }
    throw error
  }
}
