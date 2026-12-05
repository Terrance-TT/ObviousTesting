'use server'

/**
 * Analysis runs. Every run is an immutable record: the adapter's draft is
 * inserted once with the model id, prompt version, evidence spans, and steps.
 * An adapter failure is itself recorded as a failed run. Corrections create a
 * new run with supersedes_run_id — the database rejects updates and deletes.
 */
import { randomUUID } from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { ActionError, expectOptionalString, expectString, forbidClientTimestamps } from './validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { analysisRuns, attempts, items, reflections, type AnalysisRunRow } from '../db/schema'
import { getRelease } from '../db/items'
import type { AnalysisAdapter, RunDraft } from '../analysis/types'
import { resolveAnalysisAdapter } from '../analysis/resolve'

export interface RunAnalysisInput {
  reflectionId: string
  /** When correcting a previous run, the run this one supersedes. */
  supersedesRunId?: string
  /** Test seam: defaults to the resolved adapter (live Kimi when a key is
   * configured, fixture otherwise); a specific adapter can be forced in tests. */
  adapter?: AnalysisAdapter
}

export async function runAnalysis(input: RunAnalysisInput): Promise<string> {
  forbidClientTimestamps(input, 'runAnalysis')
  const reflectionId = expectString(input.reflectionId, 'reflectionId')
  const supersedesRunId = expectOptionalString(input.supersedesRunId, 'supersedesRunId')
  const db = getDb()

  const reflection = db.select().from(reflections).where(eq(reflections.id, reflectionId)).get()
  if (!reflection) {
    throw new ActionError(`Unknown reflection "${reflectionId}"`)
  }
  const attempt = db.select().from(attempts).where(eq(attempts.id, reflection.attemptId)).get()
  const item = attempt ? db.select().from(items).where(eq(items.itemId, attempt.itemId)).get() : undefined
  if (!attempt || !item) {
    throw new ActionError(`Reflection "${reflectionId}" references a missing attempt or item`)
  }

  const release = getRelease()
  const id = randomUUID()
  let draft: RunDraft
  try {
    draft = await (input.adapter ?? resolveAnalysisAdapter().adapter).analyze({
      reflectionId,
      reflectionText: reflection.text ?? '',
      item,
      selected: attempt.selected ?? '',
      isCorrect: attempt.isCorrect === 1,
      release,
      probeTemplates: release.probeTemplates,
    })
  } catch (error) {
    // Failure is recorded, never overwritten — a failed run is data too.
    insertRun(db, {
      id,
      inputId: reflectionId,
      releaseVersion: release.release,
      draft: {
        status: 'failed',
        modelId: 'unknown',
        promptVersion: 'unknown',
        evidenceSpans: [],
        steps: [],
        hypotheses: [],
        observedErr: null,
        feedback: null,
        scopeLimit: null,
        error: error instanceof Error ? error.message : String(error),
      },
      supersedesRunId: supersedesRunId ?? null,
      // Failed runs sit outside the one-complete-run index; nothing to rejoin.
      onDuplicateCompleteRun: () => undefined,
    })
    return id
  }

  const winner = insertRun(db, {
    id,
    inputId: reflectionId,
    releaseVersion: release.release,
    draft,
    supersedesRunId: supersedesRunId ?? null,
    // D4: the one-complete-run-per-reflection unique index is the dedupe —
    // a concurrent first arrival loses the insert and rejoins the winner.
    onDuplicateCompleteRun: () => latestCompleteRunId(db, reflectionId),
  })
  return winner
}

/** The winner of a lost insert race, if it has already landed. */
function latestCompleteRunId(db: ReturnType<typeof getDb>, reflectionId: string): string | undefined {
  return db
    .select({ id: analysisRuns.id })
    .from(analysisRuns)
    .where(and(eq(analysisRuns.inputId, reflectionId), eq(analysisRuns.status, 'complete')))
    .orderBy(desc(analysisRuns.createdAt))
    .get()?.id
}

export async function getRun(runId: string): Promise<AnalysisRunRow | undefined> {
  return getDb().select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
}

function insertRun(
  db: ReturnType<typeof getDb>,
  record: {
    id: string
    inputId: string
    releaseVersion: string
    draft: RunDraft
    supersedesRunId: string | null
    /** Called when the insert loses the one-complete-run race; its return value wins. */
    onDuplicateCompleteRun: () => string | undefined
  },
): string {
  try {
    db.insert(analysisRuns)
      .values({
        id: record.id,
        inputId: record.inputId,
        taxonomyRelease: record.releaseVersion,
        modelId: record.draft.modelId,
        promptVersion: record.draft.promptVersion,
        status: record.draft.status,
        evidenceSpans: JSON.stringify(record.draft.evidenceSpans),
        steps: JSON.stringify(record.draft.steps),
        hypotheses: JSON.stringify(record.draft.hypotheses),
        observedErr: record.draft.observedErr === null ? null : JSON.stringify(record.draft.observedErr),
        feedback: JSON.stringify(record.draft.feedback),
        scopeLimit: record.draft.scopeLimit,
        error: record.draft.error,
        supersedesRunId: record.supersedesRunId,
        createdAt: nowIso(),
      })
      .run()
    return record.id
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = record.onDuplicateCompleteRun()
      if (winner) {
        return winner
      }
    }
    throw error
  }
}

/** A lost race against the one-complete-run-per-reflection index (OD-10 D4). */
function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || (error instanceof Error && /UNIQUE constraint failed/.test(error.message))
}
