/**
 * Ownership guards (OD-10 D3): every URL-addressable record must belong to the
 * session's user before it is read or written. Pages and loop actions both
 * call these — a page guard alone is not a boundary. A foreign or missing id
 * is indistinguishable from a mistyped URL: it 404s.
 */
import { notFound, redirect } from 'next/navigation'
import type { AnalysisRunRow, AttemptRow, ItemRow, OutcomeRow, ReflectionRow } from '../db/schema'
import { getAttempt, getItem, getOutcome, getReflection, getRunById, getRunOwnerUserId } from './queries'
import { getLiveSession, touchSession, type LiveSession } from './session'

/** Resolves the cookie to a live session or sends the visitor to consent. */
export async function requireSession(): Promise<LiveSession> {
  const session = await getLiveSession()
  if (!session) {
    redirect('/consent')
  }
  touchSession(session.sessionId)
  return session
}

export function requireOwnedAttempt(attemptId: string, userId: string): AttemptRow {
  const attempt = getAttempt(attemptId)
  if (!attempt || attempt.userId !== userId) {
    notFound()
  }
  return attempt
}

export function requireOwnedReflection(reflectionId: string, userId: string): { reflection: ReflectionRow; attempt: AttemptRow } {
  const reflection = getReflection(reflectionId)
  const attempt = reflection ? getAttempt(reflection.attemptId) : undefined
  if (!reflection || !attempt || attempt.userId !== userId) {
    notFound()
  }
  return { reflection, attempt }
}

export function requireOwnedRun(runId: string, userId: string): AnalysisRunRow {
  const run = getRunById(runId)
  if (!run || getRunOwnerUserId(runId) !== userId) {
    notFound()
  }
  return run
}

/**
 * The full chain behind a run — run → reflection → attempt → item (OD-14).
 * The run-keyed walkthrough's entry action and route guard the whole chain in
 * one call, on pages and actions alike; a foreign or missing id anywhere in
 * it 404s. item comes from the attempt (never a request body), so a derived
 * walkthrough always renders the item the run actually analyzed.
 */
export function requireOwnedRunChain(
  runId: string,
  userId: string,
): { run: AnalysisRunRow; reflection: ReflectionRow; attempt: AttemptRow; item: ItemRow } {
  const run = requireOwnedRun(runId, userId)
  const reflection = getReflection(run.inputId)
  const attempt = reflection ? getAttempt(reflection.attemptId) : undefined
  if (!reflection || !attempt) {
    notFound()
  }
  const item = getItem(attempt.itemId)
  return { run, reflection, attempt, item }
}

export function requireOwnedOutcome(outcomeId: string, userId: string): OutcomeRow {
  const outcome = getOutcome(outcomeId)
  const baseline = outcome ? getAttempt(outcome.baselineAttemptId) : undefined
  if (!outcome || !baseline || baseline.userId !== userId) {
    notFound()
  }
  return outcome
}
