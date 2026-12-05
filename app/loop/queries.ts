/**
 * Read-only queries for the loop pages and the run inspector. No writes here:
 * every write is a server action in app/actions or app/loop/actions.
 */
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm'
import type { AnalysisRunRow, ItemRow, ProbeTurnRow, UserRow } from '../db/schema'
import { getDb } from '../db/client'
import { analysisRuns, attempts, feedbackShown, guidedSessions, items, outcomes, probeTurns, reflections, users } from '../db/schema'
import { parseOptions } from '../db/items'
import type { EvidenceSpan, TraceStep, HypothesisDraft, FeedbackDraft, ObservedErrDraft } from '../analysis/types'
import type { AnalysisRunStatus } from '../db/enums'

export interface RunDraftView {
  status: AnalysisRunStatus
  modelId: string
  promptVersion: string
  evidenceSpans: EvidenceSpan[]
  steps: TraceStep[]
  hypotheses: HypothesisDraft[]
  observedErr: ObservedErrDraft | null
  feedback: FeedbackDraft | null
  scopeLimit: string | null
  error: string | null
}

/** Parses a stored run back into the adapter's draft shape for rendering and gating. */
export function runDraftFromRow(row: AnalysisRunRow): RunDraftView {
  return {
    status: row.status as AnalysisRunStatus,
    modelId: row.modelId,
    promptVersion: row.promptVersion,
    evidenceSpans: JSON.parse(row.evidenceSpans) as EvidenceSpan[],
    steps: JSON.parse(row.steps) as TraceStep[],
    hypotheses: JSON.parse(row.hypotheses) as HypothesisDraft[],
    // Rows written before the column existed (or by an unclassifying adapter) read back as null.
    observedErr: row.observedErr === null ? null : (JSON.parse(row.observedErr) as ObservedErrDraft),
    feedback: row.feedback === null ? null : (JSON.parse(row.feedback) as FeedbackDraft),
    scopeLimit: row.scopeLimit,
    error: row.error,
  }
}

export function getAttempt(attemptId: string) {
  return getDb().select().from(attempts).where(eq(attempts.id, attemptId)).get()
}

export function getItem(itemId: string): ItemRow {
  const item = getDb().select().from(items).where(eq(items.itemId, itemId)).get()
  if (!item) {
    throw new Error(`Unknown item "${itemId}"`)
  }
  return item
}

export function getReflection(reflectionId: string) {
  return getDb().select().from(reflections).where(eq(reflections.id, reflectionId)).get()
}

/** One run by id (the analysis screen addresses a run directly by URL). */
export function getRunById(runId: string): AnalysisRunRow | undefined {
  return getDb().select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
}

/** The latest run for a reflection, if one exists (dedupe for the auto-run page). */
export function getLatestRunForReflection(reflectionId: string): AnalysisRunRow | undefined {
  return getDb()
    .select()
    .from(analysisRuns)
    .where(eq(analysisRuns.inputId, reflectionId))
    .orderBy(desc(analysisRuns.createdAt))
    .get()
}

/** The pair partner: same pair_id, a different item (matched-pair design). */
export function getPairPartner(itemId: string): ItemRow | undefined {
  const item = getItem(itemId)
  return getDb()
    .select()
    .from(items)
    .where(eq(items.pairId, item.pairId))
    .all()
    .find((candidate) => candidate.itemId !== itemId)
}

export function getProbeTurns(runId: string): ProbeTurnRow[] {
  return getDb().select().from(probeTurns).where(eq(probeTurns.runId, runId)).all()
}

export function getFeedbackShown(runId: string) {
  return getDb().select().from(feedbackShown).where(eq(feedbackShown.runId, runId)).get()
}

/** OD-14 (W07): the run-keyed walkthrough sessions derived from this run. */
export function getGuidedSessionsForRun(runId: string) {
  return getDb().select().from(guidedSessions).where(eq(guidedSessions.runId, runId)).orderBy(guidedSessions.createdAt).all()
}

export function getOutcome(outcomeId: string) {
  return getDb().select().from(outcomes).where(eq(outcomes.id, outcomeId)).get()
}

/** All runs, newest first — the inspector's index. */
export function listRuns(): AnalysisRunRow[] {
  return getDb().select().from(analysisRuns).orderBy(desc(analysisRuns.createdAt)).all()
}

/** One student's runs, newest first — the per-student pattern view's input.
 * The join walks run → reflection → attempt, the same chain getChainForRun walks. */
export function getRunsForUser(userId: string): AnalysisRunRow[] {
  return getDb()
    .select({ run: analysisRuns })
    .from(analysisRuns)
    .innerJoin(reflections, eq(reflections.id, analysisRuns.inputId))
    .innerJoin(attempts, eq(attempts.id, reflections.attemptId))
    .where(eq(attempts.userId, userId))
    .orderBy(desc(analysisRuns.createdAt))
    .all()
    .map((row) => row.run)
}

/** Students who have at least one analysis run — the pattern view's picker. */
export function listStudentsWithRuns(): UserRow[] {
  const rows = getDb()
    .selectDistinct({ userId: attempts.userId })
    .from(attempts)
    .innerJoin(reflections, eq(reflections.attemptId, attempts.id))
    .innerJoin(analysisRuns, eq(analysisRuns.inputId, reflections.id))
    .all()
  if (rows.length === 0) {
    return []
  }
  return getDb()
    .select()
    .from(users)
    .all()
    .filter((user) => rows.some((r) => r.userId === user.id))
}

/** The reflection → attempt → item chain behind a run. */
export function getChainForRun(run: AnalysisRunRow) {
  const reflection = getDb().select().from(reflections).where(eq(reflections.id, run.inputId)).get()
  const attempt = reflection ? getDb().select().from(attempts).where(eq(attempts.id, reflection.attemptId)).get() : undefined
  const item = attempt ? getItem(attempt.itemId) : undefined
  return { reflection, attempt, item }
}

/** The student whose attempt a run analyzed — the run chain's owner edge. */
export function getRunOwnerUserId(runId: string): string | undefined {
  const run = getRunById(runId)
  if (!run) {
    return undefined
  }
  const reflection = getDb().select().from(reflections).where(eq(reflections.id, run.inputId)).get()
  if (!reflection) {
    return undefined
  }
  return getDb().select().from(attempts).where(eq(attempts.id, reflection.attemptId)).get()?.userId
}

/** The baseline attempt a run analyzed. The fresh item must come from the same pair. */
export function getRunBaselineAttempt(runId: string) {
  const run = getDb().select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
  if (!run) {
    throw new Error(`Unknown run "${runId}"`)
  }
  const reflection = getDb().select().from(reflections).where(eq(reflections.id, run.inputId)).get()
  if (!reflection) {
    throw new Error(`Run "${runId}" references a missing reflection`)
  }
  const attempt = getDb().select().from(attempts).where(eq(attempts.id, reflection.attemptId)).get()
  if (!attempt) {
    throw new Error(`Reflection "${reflection.id}" references a missing attempt`)
  }
  return attempt
}

/** Options of an item, parsed; letters assume the release's A.. ordering. */
export function itemOptions(item: ItemRow): string[] {
  return parseOptions(item)
}

/** Attempts a user has made, for "pairs you have already tried" on the begin screen. */
export function getUserAttemptedItemIds(userId: string): string[] {
  return getDb()
    .select({ itemId: attempts.itemId })
    .from(attempts)
    .where(eq(attempts.userId, userId))
    .all()
    .map((a) => a.itemId)
}

/** Attempts the user has actually answered — the validation dashboard's completed-attempt count. */
export function countCompletedAttempts(userId: string): number {
  return getDb()
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(eq(attempts.userId, userId), isNotNull(attempts.answeredAt)))
    .all()
    .length
}

/** Outcome rows whose baseline attempt belongs to the user (the student's history). */
export function getOutcomesForUser(userId: string) {
  const userAttempts = getDb().select({ id: attempts.id }).from(attempts).where(eq(attempts.userId, userId)).all()
  const attemptIds = userAttempts.map((a) => a.id)
  if (attemptIds.length === 0) {
    return []
  }
  return getDb()
    .select()
    .from(outcomes)
    .where(inArray(outcomes.baselineAttemptId, attemptIds))
    .all()
}
