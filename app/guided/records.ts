/**
 * Guided-flow record writes (OD-13 S1). Record actions own the writes and the
 * server clock; loop actions (app/guided/actions.ts, later part) resolve the
 * session and verify ownership before calling these. Idempotency follows the
 * D4 pattern (app/actions/feedback.ts:41-51): a duplicate retry — double
 * click, flaky connection, client re-request — catches the unique-violation
 * error and returns the already-stored rows instead of failing or duplicating.
 */
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { expectString, forbidClientTimestamps } from '../actions/validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { guidedFeedbackEvents, guidedRevisionEvents } from '../db/schema'
import type { GuidedFeedbackStepPayload, GuidedSelectionProvenance, GuidedStepId } from './types'

/** One stored side of a revision: the answer as chosen, and how it came to be. */
export interface GuidedRevisionAnswer {
  selectedOption: string
  provenance: GuidedSelectionProvenance
}

export interface GuidedRevisionRecord {
  revisionId: string
  /** Row ids of the original and revised events, in that order. */
  ids: [string, string]
  /** True when a retry hit the dedupe index and the stored rows were returned. */
  deduped: boolean
}

/**
 * Records one revision as two immutable rows — the original answer and the
 * revised answer, separate forever, each with its provenance and a
 * server-stamped timestamp (A06). Both rows land in one transaction or
 * neither does. A retry with the same revision id returns the stored pair
 * instead of duplicating it (A10).
 */
export function recordGuidedRevision(input: {
  guidedSessionId: string
  /** Server-generated; a retry must reuse the id it received. */
  revisionId?: string
  original: GuidedRevisionAnswer
  revised: GuidedRevisionAnswer
}): GuidedRevisionRecord {
  forbidClientTimestamps(input, 'recordGuidedRevision')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const revisionId = input.revisionId ?? randomUUID()
  expectString(input.original.selectedOption, 'original.selectedOption')
  expectString(input.revised.selectedOption, 'revised.selectedOption')

  const db = getDb()
  const originalId = randomUUID()
  const revisedId = randomUUID()
  try {
    db.transaction((tx) => {
      tx.insert(guidedRevisionEvents)
        .values({
          id: originalId,
          guidedSessionId,
          revisionId,
          role: 'original',
          selectedOption: input.original.selectedOption,
          provenance: input.original.provenance,
          recordedAt: nowIso(),
        })
        .run()
      tx.insert(guidedRevisionEvents)
        .values({
          id: revisedId,
          guidedSessionId,
          revisionId,
          role: 'revised',
          selectedOption: input.revised.selectedOption,
          provenance: input.revised.provenance,
          recordedAt: nowIso(),
        })
        .run()
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
      const existing = getGuidedRevision(revisionId)
      if (existing) {
        return { revisionId, ids: existing.ids, deduped: true }
      }
    }
    throw error
  }
  return { revisionId, ids: [originalId, revisedId], deduped: false }
}

/** The stored original/revised pair for a revision id, if recorded. */
export function getGuidedRevision(revisionId: string): { ids: [string, string] } | null {
  const rows = getDb()
    .select()
    .from(guidedRevisionEvents)
    .where(eq(guidedRevisionEvents.revisionId, revisionId))
    .all()
  const original = rows.find((row) => row.role === 'original')
  const revised = rows.find((row) => row.role === 'revised')
  if (!original || !revised) {
    return null
  }
  return { ids: [original.id, revised.id] }
}

export interface GuidedFeedbackRecord {
  id: string
  /** True when a retry hit the dedupe index and the stored event was returned. */
  deduped: boolean
}

/**
 * Records one step's validated, student-facing coaching payload. Exactly one
 * feedback event exists per step per session (the D4 unique index): a retry
 * returns the stored event — the payload the student already saw — rather
 * than minting a second one.
 */
export function recordGuidedFeedback(input: {
  guidedSessionId: string
  stepId: GuidedStepId
  modelId: string
  promptVersion: string
  /** The schema-validated step payload — stored verbatim, exactly as shown. */
  payload: GuidedFeedbackStepPayload
}): GuidedFeedbackRecord {
  forbidClientTimestamps(input, 'recordGuidedFeedback')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  const stepId = expectString(input.stepId, 'stepId') as GuidedStepId
  const modelId = expectString(input.modelId, 'modelId')
  const promptVersion = expectString(input.promptVersion, 'promptVersion')

  const db = getDb()
  const id = randomUUID()
  try {
    db.insert(guidedFeedbackEvents)
      .values({ id, guidedSessionId, stepId, modelId, promptVersion, payload: JSON.stringify(input.payload), createdAt: nowIso() })
      .run()
  } catch (error) {
    if ((error as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE') {
      const existing = getGuidedFeedback(guidedSessionId, stepId)
      if (existing) {
        return { id: existing.id, deduped: true }
      }
    }
    throw error
  }
  return { id, deduped: false }
}

/** The stored feedback event for one step of one guided session, if delivered. */
export function getGuidedFeedback(guidedSessionId: string, stepId: GuidedStepId) {
  return getDb()
    .select()
    .from(guidedFeedbackEvents)
    .where(and(eq(guidedFeedbackEvents.guidedSessionId, guidedSessionId), eq(guidedFeedbackEvents.stepId, stepId)))
    .get()
}

/** Every delivered feedback event for a guided session, in write order. */
export function getGuidedFeedbackRowsForSession(guidedSessionId: string) {
  return getDb()
    .select()
    .from(guidedFeedbackEvents)
    .where(eq(guidedFeedbackEvents.guidedSessionId, guidedSessionId))
    .orderBy(guidedFeedbackEvents.createdAt, guidedFeedbackEvents.id)
    .all()
}

/** Every revision row for a guided session, in write order (original before revised). */
export function getGuidedRevisionRowsForSession(guidedSessionId: string) {
  return getDb()
    .select()
    .from(guidedRevisionEvents)
    .where(eq(guidedRevisionEvents.guidedSessionId, guidedSessionId))
    .orderBy(guidedRevisionEvents.recordedAt, guidedRevisionEvents.id)
    .all()
}
