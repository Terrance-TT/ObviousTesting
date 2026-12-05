'use server'

/**
 * Feedback delivery. What the student sees is a record, not a rendering
 * decision: the composed text is stored exactly once, verbatim, with the
 * provisional flag — which is always true.
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { ActionError, expectString, forbidClientTimestamps } from './validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { analysisRuns, feedbackShown } from '../db/schema'
import { composeFeedbackText } from '../analysis/composeFeedback'
import type { FeedbackDraft } from '../analysis/types'
import { getRunOwnerUserId } from '../loop/queries'

export async function recordFeedbackShown(input: { runId: string; userId: string }): Promise<string> {
  forbidClientTimestamps(input, 'recordFeedbackShown')
  const runId = expectString(input.runId, 'runId')
  const userId = expectString(input.userId, 'userId')
  const db = getDb()

  const run = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
  if (!run) {
    throw new ActionError(`Unknown run "${runId}"`)
  }
  if (getRunOwnerUserId(runId) !== userId) {
    throw new ActionError(`Run "${runId}" does not belong to this student`)
  }
  if (run.status !== 'complete' || run.feedback === null) {
    throw new ActionError(`Run "${runId}" has no feedback to show (status: ${run.status})`)
  }

  const feedback = JSON.parse(run.feedback) as FeedbackDraft
  const id = randomUUID()
  try {
    db.insert(feedbackShown)
      .values({ id, runId, text: composeFeedbackText(feedback), deliveredAt: nowIso(), provisional: 1 })
      .run()
  } catch (error) {
    // D4: idempotent delivery — a double-click or a flaky connection re-asks
    // for the same delivery; the one-row-per-run index means it is already shown.
    if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
      const existing = await getFeedbackForRun(runId)
      if (existing) {
        return existing.id
      }
    }
    throw error
  }
  return id
}

/** The exact feedback shown for a run, if it was delivered. */
export async function getFeedbackForRun(runId: string) {
  return getDb().select().from(feedbackShown).where(eq(feedbackShown.runId, runId)).get()
}
