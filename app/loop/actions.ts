'use server'

/**
 * Loop transitions. Each function is the server action behind one screen's
 * form: it validates, calls the action layer in app/actions (which owns the
 * records and the server clock), and redirects to the next state. The analysis
 * adapter is consumed as-is through runAnalysis — provider wiring lives
 * elsewhere (PR4's scope).
 */
import { eq } from 'drizzle-orm'
import { redirect } from 'next/navigation'
import { ActionError } from '../actions/validate'
import { createUser, getUser } from '../actions/consent'
import { startAttempt, answerAttempt } from '../actions/attempts'
import { submitReflection } from '../actions/reflections'
import { runAnalysis } from '../actions/runs'
import { recordFeedbackShown } from '../actions/feedback'
import { recordProbeTurn } from '../actions/probes'
import { recordOutcome } from '../actions/outcomes'
import { deleteAccount } from '../actions/account'
import { getDb } from '../db/client'
import { items } from '../db/schema'
import { canDisplay } from '../db/items'
import { getLatestRunForReflection, getRunBaselineAttempt } from './queries'
import { CONSENT_VERSION } from './constants'
import { clearSessionUserId, getSessionUserId, setSessionUserId } from './session'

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
  await setSessionUserId(userId)
  redirect('/begin')
}

export async function startPairAction(formData: FormData): Promise<void> {
  const userId = await requireSession()
  const pairId = requireField(formData, 'pairId')
  const baselineItem = firstDisplayableItemOfPair(pairId)
  const attemptId = await startAttempt({ userId, itemId: baselineItem.itemId })
  redirect(`/attempt/${attemptId}?next=reflection`)
}

export async function answerAction(formData: FormData): Promise<void> {
  const attemptId = requireField(formData, 'attemptId')
  const selected = requireField(formData, 'selected')
  const next = requireField(formData, 'next')
  await answerAttempt({ attemptId, selected })

  if (next === 'reflection') {
    redirect(`/reflect/${attemptId}`)
  }
  if (next === 'outcome') {
    const baselineAttemptId = requireField(formData, 'baselineAttemptId')
    const outcomeId = await recordOutcome({ baselineAttemptId, freshAttemptId: attemptId })
    redirect(`/outcome/${outcomeId}`)
  }
  throw new ActionError(`Unknown next state "${next}"`)
}

export async function reflectAction(formData: FormData): Promise<void> {
  const attemptId = requireField(formData, 'attemptId')
  const text = requireField(formData, 'text')
  const reflectionId = await submitReflection({ attemptId, text, exposures: REFLECTION_EXPOSURES })
  redirect(`/analyze/${reflectionId}`)
}

/**
 * Runs the analysis once per reflection: the latest run for this reflection is
 * reused, so a page refresh or a double-submit cannot mint duplicate runs.
 */
export async function ensureRunAction(reflectionId: string): Promise<string> {
  const existing = getLatestRunForReflection(reflectionId)
  if (existing) {
    return existing.id
  }
  return runAnalysis({ reflectionId })
}

/** Retry a failed analysis as a new run that supersedes the failed one. */
export async function retryRunAction(formData: FormData): Promise<void> {
  const reflectionId = requireField(formData, 'reflectionId')
  const failedRunId = requireField(formData, 'failedRunId')
  const runId = await runAnalysis({ reflectionId, supersedesRunId: failedRunId })
  redirect(`/analyze/${reflectionId}?run=${runId}`)
}

/** Deliver the run's feedback: stored exactly once, verbatim, before it is shown. */
export async function deliverFeedbackAction(formData: FormData): Promise<void> {
  const runId = requireField(formData, 'runId')
  await recordFeedbackShown({ runId })
  redirect(`/feedback/${runId}`)
}

export async function probeRespondAction(formData: FormData): Promise<void> {
  const runId = requireField(formData, 'runId')
  const probeId = requireField(formData, 'probeId')
  const exactQuestion = requireField(formData, 'exactQuestion')
  const targetHypotheses = requireField(formData, 'targetHypotheses')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  const skipped = formData.get('skip') === '1'
  const responseText = formData.get('response')
  if (!skipped && (typeof responseText !== 'string' || responseText.trim().length === 0)) {
    throw new ActionError('A probe response is required unless the probe is skipped')
  }
  // Which explanation the response supports: the release's cause name labels
  // key by cause id. Omitted or not among the targeted ids (ambiguous) is the
  // same outcome — the turn stays unresolved (null), never a guess.
  const supportsHypothesisRaw = formData.get('supportsHypothesis')
  const supportsHypothesis =
    typeof supportsHypothesisRaw === 'string' && targetHypotheses.includes(supportsHypothesisRaw)
      ? supportsHypothesisRaw
      : undefined
  await recordProbeTurn({
    runId,
    probeId,
    templateUsed: 'primary',
    exactQuestion,
    targetHypotheses,
    responseState: skipped ? 'skipped' : 'captured',
    exactResponse: skipped ? undefined : String(responseText),
    supportsHypothesis,
    // The probe text itself was displayed — an exposure event, captured here.
    exposure: 'SEEN',
  })
  redirect(`/fresh/${runId}`)
}

export async function startFreshAction(formData: FormData): Promise<void> {
  const runId = requireField(formData, 'runId')
  const baselineAttempt = getRunBaselineAttempt(runId)
  const partner = getPairPartnerOf(baselineAttempt.itemId)
  if (!partner) {
    throw new ActionError(`Item "${baselineAttempt.itemId}" has no pair partner; the matched fresh item cannot be served`)
  }
  const userId = await requireSession()
  const attemptId = await startAttempt({ userId, itemId: partner.itemId })
  redirect(`/attempt/${attemptId}?next=outcome&baseline=${baselineAttempt.id}&run=${runId}`)
}

export async function deleteDataAction(): Promise<void> {
  const userId = await getSessionUserId()
  if (!userId) {
    redirect('/')
  }
  const user = await getUser(userId)
  if (!user) {
    redirect('/')
  }
  await deleteAccount({ userId })
  await clearSessionUserId()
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

async function requireSession(): Promise<string> {
  const userId = await getSessionUserId()
  if (!userId) {
    redirect('/consent')
  }
  return userId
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
