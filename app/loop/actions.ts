'use server'

/**
 * Loop transitions. Each function is the server action behind one screen's
 * form: it resolves the session, verifies the record belongs to that session's
 * student (D3 — the page guard alone is not a boundary), calls the action
 * layer in app/actions (which owns the records and the server clock), and
 * redirects to the next state. The analysis adapter is consumed as-is through
 * runAnalysis — provider wiring lives elsewhere (PR4's scope).
 */
import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { ActionError } from '../actions/validate'
import { createUser, createSession } from '../actions/consent'
import { startAttempt, answerAttempt } from '../actions/attempts'
import { submitReflection } from '../actions/reflections'
import { runAnalysis } from '../actions/runs'
import { deliverFeedbackForRun } from './feedbackEntry'
import { respondToProbe } from './probeRespond'
import { recordOutcome } from '../actions/outcomes'
import { deleteAccount } from '../actions/account'
import { getDb } from '../db/client'
import { items } from '../db/schema'
import { canDisplay } from '../db/items'
import { getItem, getLatestRunForReflection, getRunById, getRunBaselineAttempt } from './queries'
import { requireOwnedAttempt, requireOwnedReflection, requireOwnedRun, requireSession } from './guards'
import { CONSENT_VERSION } from './constants'
import { clearSessionCookie, getLiveSession, setSessionCookie } from './session'

/**
 * Exposure state at reflection time, recorded at the source: in this linear
 * loop the student has just answered the item (answer SEEN), feedback has not
 * been shown yet (NOT_SEEN), and no instruction was given (NOT_SEEN). The
 * screen's own flow guarantees this; it is not reconstructed later.
 */
const REFLECTION_EXPOSURES = { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_SEEN' } as const

export async function consentAction(formData: FormData): Promise<void> {
  const alias = requireField(formData, 'alias')
  const ageBand = requireField(formData, 'ageBand')
  if (formData.get('consent') !== 'granted') {
    throw new ActionError('Consent is required to participate')
  }
  const userId = await createUser({
    alias,
    ageBand: ageBand as Parameters<typeof createUser>[0]['ageBand'],
    consentVersion: CONSENT_VERSION,
  })
  const sessionId = await createSession({ userId, aliasDisplay: alias })
  await setSessionCookie(sessionId)
  redirect('/begin')
}

/** The shared device's exit: clear the cookie, keep both sessions server-side. */
export async function switchStudentAction(): Promise<void> {
  await clearSessionCookie()
  redirect('/consent')
}

export async function startPairAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const pairId = requireField(formData, 'pairId')
  const baselineItem = firstDisplayableItemOfPair(pairId)
  const attemptId = await startAttempt({ userId: session.userId, sessionId: session.sessionId, itemId: baselineItem.itemId })
  redirect(`/attempt/${attemptId}?next=reflection`)
}

export async function answerAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const attemptId = requireField(formData, 'attemptId')
  const selected = requireField(formData, 'selected')
  const next = requireField(formData, 'next')
  requireOwnedAttempt(attemptId, session.userId)
  await answerAttempt({ attemptId, selected, userId: session.userId })

  if (next === 'reflection') {
    redirect(`/reflect/${attemptId}`)
  }
  if (next === 'outcome') {
    const baselineAttemptId = requireField(formData, 'baselineAttemptId')
    // Both attempts of the outcome must belong to the same student (D3).
    requireOwnedAttempt(baselineAttemptId, session.userId)
    const outcomeId = await recordOutcome({ baselineAttemptId, freshAttemptId: attemptId, userId: session.userId })
    redirect(`/outcome/${outcomeId}`)
  }
  throw new ActionError(`Unknown next state "${next}"`)
}

export async function reflectAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const attemptId = requireField(formData, 'attemptId')
  const text = requireField(formData, 'text')
  requireOwnedAttempt(attemptId, session.userId)
  const reflectionId = await submitReflection({ attemptId, userId: session.userId, text, exposures: REFLECTION_EXPOSURES })
  redirect(`/analyze/${reflectionId}`)
}

/**
 * Runs the analysis once per reflection: the latest run for this reflection is
 * reused, so a page refresh or a double-submit cannot mint duplicate runs.
 */
export async function ensureRunAction(reflectionId: string): Promise<string> {
  const session = await requireSession()
  requireOwnedReflection(reflectionId, session.userId)
  const existing = getLatestRunForReflection(reflectionId)
  if (existing) {
    return existing.id
  }
  return runAnalysis({ reflectionId })
}

/**
 * One retry attempt of a failed analysis (OD-15): a new run that supersedes
 * the failed one — the failed run stays an immutable record. Unlike the old
 * redirect-based form action, this returns the outcome so the client's
 * auto-resume loop can decide between navigating (complete) and retrying
 * again (failed) without a page load.
 */
export interface RetryRunAttemptResult {
  runId: string
  status: 'complete' | 'failed'
  error: string | null
}

export async function retryRunOnceAction(reflectionId: string, failedRunId: string): Promise<RetryRunAttemptResult> {
  const session = await requireSession()
  requireOwnedReflection(reflectionId, session.userId)
  requireOwnedRun(failedRunId, session.userId)
  const runId = await runAnalysis({ reflectionId, supersedesRunId: failedRunId })
  const row = getRunById(runId)
  return {
    runId,
    status: row?.status === 'failed' ? 'failed' : 'complete',
    error: row?.error ?? null,
  }
}

/**
 * OD-14 entry: the post-analysis handoff for a complete run. The record-level
 * body lives in deliverFeedbackForRun (app/loop/feedbackEntry.ts) so its
 * delivery and session-creation semantics are testable without cookies; this
 * wrapper resolves the acting student from the cookie session and maps the
 * result to the next screen: into the run-keyed walkthrough when the run has
 * a breakdown, otherwise straight to the probe/handoff screen (W06). A
 * foreign run id 404s inside the entry, before any write (D3).
 */
export async function deliverFeedbackAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const runId = requireField(formData, 'runId')
  const delivery = await deliverFeedbackForRun({ runId, userId: session.userId, sessionId: session.sessionId })
  redirect(delivery.kind === 'walkthrough' ? `/guided/${delivery.guidedSessionId}` : `/feedback/${runId}`)
}

export async function probeRespondAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const runId = requireField(formData, 'runId')
  const probeId = requireField(formData, 'probeId')
  const exactQuestion = requireField(formData, 'exactQuestion')
  const skipped = formData.get('skip') === '1'
  const responseText = formData.get('response')
  if (!skipped && (typeof responseText !== 'string' || responseText.trim().length === 0)) {
    throw new ActionError('A probe response is required unless the probe is skipped')
  }
  // OD-7: no student support choice and no client-carried targeted set —
  // respondToProbe derives the targeted set from the run's live hypotheses
  // and the selected adapter judges the support server-side.
  requireOwnedRun(runId, session.userId)
  // OD-16 D5: probe templates target release-taxonomy hypotheses; they must
  // never judge evidence on an uploaded question. The uploaded feedback
  // screen renders no probe; this refusal is the boundary behind it.
  const probeBaseline = getRunBaselineAttempt(runId)
  const probeItem = getItem(probeBaseline.itemId)
  if (probeItem.uploadId !== null) {
    throw new ActionError(`Uploaded question "${probeItem.itemId}" has no probe step`)
  }
  await respondToProbe({
    runId,
    userId: session.userId,
    probeId,
    exactQuestion,
    skipped,
    exactResponse: skipped ? undefined : String(responseText),
  })
  redirect(`/fresh/${runId}`)
}

export async function startFreshAction(formData: FormData): Promise<void> {
  const session = await requireSession()
  const runId = requireField(formData, 'runId')
  requireOwnedRun(runId, session.userId)
  const baselineAttempt = getRunBaselineAttempt(runId)
  // OD-16 D5: matched-fresh is a release-pair flow. An uploaded question has
  // no pair by design; refuse here, not just in the UI.
  const baselineItem = getItem(baselineAttempt.itemId)
  if (baselineItem.uploadId !== null) {
    throw new ActionError(`Uploaded question "${baselineItem.itemId}" has no matched fresh item`)
  }
  const partner = getPairPartnerOf(baselineAttempt.itemId)
  if (!partner) {
    throw new ActionError(`Item "${baselineAttempt.itemId}" has no pair partner; the matched fresh item cannot be served`)
  }
  const attemptId = await startAttempt({ userId: session.userId, sessionId: session.sessionId, itemId: partner.itemId })
  redirect(`/attempt/${attemptId}?next=outcome&baseline=${baselineAttempt.id}&run=${runId}`)
}

export async function deleteDataAction(): Promise<void> {
  const session = await getLiveSession()
  if (!session) {
    redirect('/')
  }
  await deleteAccount({ userId: session.userId })
  await clearSessionCookie()
  redirect('/?deleted=1')
}

// --- local helpers (not exported: 'use server' exports are the actions only) ---

function requireField(formData: FormData, name: string): string {
  const value = formData.get(name)
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ActionError(`Missing required field "${name}"`)
  }
  return value.trim()
}

/** The first displayable item of a pair, in stored order — deterministic serving. */
function firstDisplayableItemOfPair(pairId: string) {
  const rows = getDb()
    .select()
    .from(items)
    .where(eq(items.pairId, pairId))
    .all()
    .filter(canDisplay)
  const item = rows[0]
  if (!item) {
    throw new ActionError(`Unknown or undisplayable pair "${pairId}"`)
  }
  return item
}

function getPairPartnerOf(itemId: string) {
  const item = getDb().select().from(items).where(eq(items.itemId, itemId)).get()
  if (!item) {
    throw new ActionError(`Unknown item "${itemId}"`)
  }
  return getDb()
    .select()
    .from(items)
    .where(eq(items.pairId, item.pairId))
    .all()
    .filter(canDisplay)
    .find((candidate) => candidate.itemId !== itemId)
}
