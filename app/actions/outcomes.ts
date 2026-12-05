'use server'

/**
 * Outcome recording. The fresh attempt must come from the same pair as the
 * baseline (matched-pair design, locked decision) — the action refuses
 * anything else, so an outcome can never compare unmatched items.
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { ActionError, expectString, forbidClientTimestamps } from './validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { attempts, items, outcomes } from '../db/schema'
import type { AttemptRow, ItemRow } from '../db/schema'

export async function recordOutcome(input: { baselineAttemptId: string; freshAttemptId: string; userId: string }): Promise<string> {
  forbidClientTimestamps(input, 'recordOutcome')
  const baselineAttemptId = expectString(input.baselineAttemptId, 'baselineAttemptId')
  const freshAttemptId = expectString(input.freshAttemptId, 'freshAttemptId')
  const userId = expectString(input.userId, 'userId')
  const db = getDb()

  const baseline = loadAnsweredAttempt(db, baselineAttemptId)
  const fresh = loadAnsweredAttempt(db, freshAttemptId)
  // The outcome pair belongs to one student: both attempts must be theirs,
  // not just a matched pair across two students' records.
  if (baseline.userId !== userId || fresh.userId !== userId) {
    throw new ActionError(`Outcome refused: the baseline and fresh attempts must both belong to this student`)
  }
  const baselineItem = loadItem(db, baseline.itemId)
  const freshItem = loadItem(db, fresh.itemId)
  if (baselineItem.pairId !== freshItem.pairId) {
    throw new ActionError(
      `Matched-pair violation: baseline item is in "${baselineItem.pairId}" but fresh item is in "${freshItem.pairId}"`,
    )
  }

  const id = randomUUID()
  db.insert(outcomes)
    .values({
      id,
      baselineAttemptId,
      freshAttemptId,
      pairId: baselineItem.pairId,
      baselineCorrect: baseline.isCorrect ?? 0,
      freshCorrect: fresh.isCorrect ?? 0,
      baselineElapsedMs: elapsedMs(baseline),
      freshElapsedMs: elapsedMs(fresh),
      createdAt: nowIso(),
    })
    .run()
  return id
}

function loadAnsweredAttempt(db: ReturnType<typeof getDb>, attemptId: string): AttemptRow {
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get()
  if (!attempt) {
    throw new ActionError(`Unknown attempt "${attemptId}"`)
  }
  if (attempt.answeredAt === null) {
    throw new ActionError(`Attempt "${attemptId}" has no answer to compare`)
  }
  return attempt
}

function loadItem(db: ReturnType<typeof getDb>, itemId: string): ItemRow {
  const item = db.select().from(items).where(eq(items.itemId, itemId)).get()
  if (!item) {
    throw new ActionError(`Unknown item "${itemId}"`)
  }
  return item
}

function elapsedMs(attempt: AttemptRow): number {
  const started = Date.parse(attempt.startedAt)
  const answered = Date.parse(attempt.answeredAt ?? '')
  if (Number.isNaN(started) || Number.isNaN(answered)) {
    // Timestamps are server-stamped ISO strings; this is a data-integrity defect, not a zero.
    throw new ActionError(`Attempt "${attempt.id}" has malformed timestamps`)
  }
  return answered - started
}
