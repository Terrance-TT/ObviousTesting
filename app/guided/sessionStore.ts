/**
 * Guided-session state store (OD-13 S3) — the brief's §10 SessionStore:
 * server-side session rows, compare-and-set updates, and the transactional
 * revision completion. The guided session row is the ONE mutable record per
 * walkthrough run: only its walkthrough-state columns advance in place
 * (bootstrap.ts's guided_sessions trigger pins the structural columns), every
 * write is guarded by a session_version compare-and-set inside the write
 * transaction (A10 — a stale writer is rejected without discarding newer
 * state), and restart inserts a new row instead of touching history (A07).
 *
 * Event writes ride the same transaction as the CAS bump (via `write`), so a
 * step event and the state that reflects it commit or roll back together.
 */
import { randomUUID } from 'node:crypto'
import { desc, eq } from 'drizzle-orm'
import { expectEnum, expectString, forbidClientTimestamps } from '../actions/validate'
import { getDb, type OrbitDatabase } from '../db/client'
import { nowIso } from '../db/clock'
import { guidedRevisionEvents, guidedSessions, guidedStepEvents, items } from '../db/schema'
import type { GuidedSessionRow, GuidedStepEventRow } from '../db/schema'
import { GuidedAuthorizationError, GuidedConfigurationError, GuidedFlowError, GuidedStaleWriteError } from './errors'
import { GUIDED_POSITIONS, GUIDED_PROVENANCES, GUIDED_STEP_IDS } from './types'
import type { GuidedMode, GuidedPosition, GuidedSelectionProvenance, GuidedStepId } from './types'

/** The transaction handle a `write` callback receives (the same drizzle type as the db). */
type GuidedTx = Parameters<Parameters<OrbitDatabase['transaction']>[0]>[0]

export interface GuidedStateDelta {
  currentStep?: GuidedPosition
  visitedSteps?: GuidedStepId[]
  skippedSteps?: GuidedStepId[]
}

export interface GuidedRevisionAnswer {
  selectedOption: string
  provenance: GuidedSelectionProvenance
}

export interface GuidedRevisionCommit {
  revisionId: string
  ids: [string, string]
  deduped: boolean
  session: GuidedSessionRow
}

/**
 * Creates one guided session row and stamps the entry step's first display —
 * a server-written 'visited' event whose timestamp IS the exposure record (D6:
 * captured server-side at first display; exposure is known when the event
 * exists, unknown before). The mode and item are structural: they never change
 * on this row, and mode was already validated against the provider layer by
 * the caller (a live session without a key is refused at entry, A15).
 */
export function createGuidedSession(input: {
  userId: string
  sessionId: string
  mode: GuidedMode
  policyVersion: string
  item: { itemId: string; itemAlias: string }
  /**
   * OD-14: the analysis run this walkthrough derives from. Set at insert —
   * the no-update trigger pins the column, so there is no later write path.
   * Null (omitted) for demo sessions. The item for a run-keyed session comes
   * from the run's reflection's attempt, never a request body.
   */
  runId?: string
}): GuidedSessionRow {
  forbidClientTimestamps(input, 'createGuidedSession')
  const userId = expectString(input.userId, 'userId')
  const sessionId = expectString(input.sessionId, 'sessionId')
  const mode = expectEnum(input.mode, ['demo', 'live'] as const, 'mode') as GuidedMode
  const runId = input.runId === undefined ? null : expectString(input.runId, 'runId')

  const db = getDb()
  const item = db.select().from(items).where(eq(items.itemId, input.item.itemId)).get()
  if (!item) {
    throw new GuidedConfigurationError(`Walkthrough item "${input.item.itemId}" is not seeded`)
  }

  const id = randomUUID()
  const at = nowIso()
  db.transaction((tx) => {
    tx.insert(guidedSessions)
      .values({
        id,
        userId,
        sessionId,
        runId,
        itemId: input.item.itemId,
        itemAlias: input.item.itemAlias,
        mode,
        currentStep: 'passage',
        visitedSteps: JSON.stringify(['passage']),
        skippedSteps: JSON.stringify([]),
        sessionVersion: 1,
        policyVersion: input.policyVersion,
        createdAt: at,
        updatedAt: at,
      })
      .run()
    insertStepEvent(tx, {
      guidedSessionId: id,
      stepId: 'passage',
      eventKind: 'visited',
      at,
    })
  })
  return getOwnedGuidedSession(id, userId)
}

/**
 * The ownership guard every guided action runs first: a foreign or missing
 * guided session id is indistinguishable from a mistyped URL (the loop layer
 * maps this error to a 404, as app/loop/guards.ts does for loop records).
 */
export function getOwnedGuidedSession(guidedSessionId: string, userId: string): GuidedSessionRow {
  expectString(guidedSessionId, 'guidedSessionId')
  expectString(userId, 'userId')
  const row = getDb().select().from(guidedSessions).where(eq(guidedSessions.id, guidedSessionId)).get()
  if (!row || row.userId !== userId) {
    throw new GuidedAuthorizationError(`No guided session "${guidedSessionId}" for this student`)
  }
  return row
}

/** The student's most recent guided session (any state) — the entry page's "continue" link, read-only. */
export function getLatestGuidedSessionForUser(userId: string): GuidedSessionRow | null {
  expectString(userId, 'userId')
  return (
    getDb()
      .select()
      .from(guidedSessions)
      .where(eq(guidedSessions.userId, userId))
      .orderBy(desc(guidedSessions.createdAt), desc(guidedSessions.id))
      .limit(1)
      .get() ?? null
  )
}

/**
 * Compare-and-set state advance (A10): inside one transaction, the row's
 * session_version must still equal expectedVersion — otherwise the writer is
 * stale and rejected with GuidedStaleWriteError while the newer state stands.
 * The `write` callback persists the event rows that belong to this transition
 * on the same transaction, before the version bump commits.
 */
export function applyGuidedSessionUpdate(input: {
  guidedSessionId: string
  expectedVersion: number
  next?: GuidedStateDelta
  write?: (tx: GuidedTx) => void
}): GuidedSessionRow {
  forbidClientTimestamps(input, 'applyGuidedSessionUpdate')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  if (!Number.isInteger(input.expectedVersion) || input.expectedVersion < 1) {
    throw new GuidedFlowError('expectedVersion must be a positive integer')
  }
  validateDelta(input.next)

  const db = getDb()
  let committed: GuidedSessionRow | null = null
  db.transaction((tx) => {
    const row = tx.select().from(guidedSessions).where(eq(guidedSessions.id, guidedSessionId)).get()
    if (!row) {
      throw new GuidedAuthorizationError(`No guided session "${guidedSessionId}"`)
    }
    if (row.sessionVersion !== input.expectedVersion) {
      throw new GuidedStaleWriteError(row.sessionVersion, input.expectedVersion)
    }
    input.write?.(tx)
    const updatedAt = nowIso()
    tx.update(guidedSessions)
      .set({
        currentStep: input.next?.currentStep ?? row.currentStep,
        visitedSteps: input.next?.visitedSteps ? JSON.stringify(input.next.visitedSteps) : row.visitedSteps,
        skippedSteps: input.next?.skippedSteps ? JSON.stringify(input.next.skippedSteps) : row.skippedSteps,
        sessionVersion: row.sessionVersion + 1,
        updatedAt,
      })
      .where(eq(guidedSessions.id, guidedSessionId))
      .run()
    committed = tx.select().from(guidedSessions).where(eq(guidedSessions.id, guidedSessionId)).get() ?? null
  })
  if (!committed) {
    throw new GuidedFlowError(`Guided session "${guidedSessionId}" vanished during update`)
  }
  return committed
}

/**
 * The confirmed revision, committed atomically (A06/A10): the original and
 * revised answer rows and the session's move to completion land in ONE
 * transaction behind the same CAS guard — a stale or duplicate revision
 * cannot split its rows from the walkthrough's end state. The revision id is
 * deterministic per session (one revision seals a walkthrough), so a retry
 * catches the unique index and returns the stored pair (the D4 pattern).
 */
export function completeGuidedRevision(input: {
  guidedSessionId: string
  expectedVersion: number
  original: GuidedRevisionAnswer
  revised: GuidedRevisionAnswer
}): GuidedRevisionCommit {
  forbidClientTimestamps(input, 'completeGuidedRevision')
  const guidedSessionId = expectString(input.guidedSessionId, 'guidedSessionId')
  expectString(input.original.selectedOption, 'original.selectedOption')
  expectString(input.revised.selectedOption, 'revised.selectedOption')
  expectEnum(input.original.provenance, GUIDED_PROVENANCES, 'original.provenance')
  expectEnum(input.revised.provenance, GUIDED_PROVENANCES, 'revised.provenance')

  const revisionId = `${guidedSessionId}:revision`
  const db = getDb()
  let commit: GuidedRevisionCommit | null = null
  db.transaction((tx) => {
    const row = tx.select().from(guidedSessions).where(eq(guidedSessions.id, guidedSessionId)).get()
    if (!row) {
      throw new GuidedAuthorizationError(`No guided session "${guidedSessionId}"`)
    }
    // Dedupe first: a retry of an already-committed revision is answered from
    // the stored pair regardless of which version the retry brought —
    // the walkthrough it belongs to is complete and must stay so.
    const existing = tx
      .select()
      .from(guidedRevisionEvents)
      .where(eq(guidedRevisionEvents.revisionId, revisionId))
      .all()
    const originalRow = existing.find((entry) => entry.role === 'original')
    const revisedRow = existing.find((entry) => entry.role === 'revised')
    if (originalRow && revisedRow) {
      commit = { revisionId, ids: [originalRow.id, revisedRow.id], deduped: true, session: row }
      return
    }
    if (row.sessionVersion !== input.expectedVersion) {
      throw new GuidedStaleWriteError(row.sessionVersion, input.expectedVersion)
    }
    const originalId = randomUUID()
    const revisedId = randomUUID()
    const at = nowIso()
    tx.insert(guidedRevisionEvents)
      .values({
        id: originalId,
        guidedSessionId,
        revisionId,
        role: 'original',
        selectedOption: input.original.selectedOption,
        provenance: input.original.provenance,
        recordedAt: at,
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
        recordedAt: at,
      })
      .run()
    tx.update(guidedSessions)
      .set({ currentStep: 'completion', sessionVersion: row.sessionVersion + 1, updatedAt: at })
      .where(eq(guidedSessions.id, guidedSessionId))
      .run()
    const updated = tx.select().from(guidedSessions).where(eq(guidedSessions.id, guidedSessionId)).get()
    if (!updated) {
      throw new GuidedFlowError(`Guided session "${guidedSessionId}" vanished during revision`)
    }
    commit = { revisionId, ids: [originalId, revisedId], deduped: false, session: updated }
  })
  if (!commit) {
    throw new GuidedFlowError(`Revision for guided session "${guidedSessionId}" did not commit`)
  }
  return commit
}

/** One append-only step event, inserted on the caller's transaction. */
export function insertStepEvent(
  tx: GuidedTx,
  input: {
    guidedSessionId: string
    stepId: GuidedStepId
    eventKind: 'visited' | 'answered' | 'hint_served' | 'skipped' | 'revisited'
    at?: string
    selectedOption?: string | null
    answerText?: string | null
    hintText?: string | null
    takeawayText?: string | null
  },
): GuidedStepEventRow {
  const values = {
    id: randomUUID(),
    guidedSessionId: input.guidedSessionId,
    stepId: input.stepId,
    eventKind: input.eventKind,
    selectedOption: input.selectedOption ?? null,
    answerText: input.answerText ?? null,
    answerTextEncrypted: null,
    hintText: input.hintText ?? null,
    takeawayText: input.takeawayText ?? null,
    createdAt: input.at ?? nowIso(),
  }
  tx.insert(guidedStepEvents).values(values).run()
  return values as GuidedStepEventRow
}

/** Every step event for a guided session, in write order (createdAt, then id). */
export function getGuidedStepEvents(guidedSessionId: string): GuidedStepEventRow[] {
  return getDb()
    .select()
    .from(guidedStepEvents)
    .where(eq(guidedStepEvents.guidedSessionId, guidedSessionId))
    .orderBy(guidedStepEvents.createdAt, guidedStepEvents.id)
    .all()
}

function validateDelta(next: GuidedStateDelta | undefined): void {
  if (!next) {
    return
  }
  if (next.currentStep !== undefined && !GUIDED_POSITIONS.includes(next.currentStep)) {
    throw new GuidedFlowError(`Unknown walkthrough position "${next.currentStep}"`)
  }
  for (const list of [next.visitedSteps, next.skippedSteps]) {
    for (const stepId of list ?? []) {
      if (!GUIDED_STEP_IDS.includes(stepId)) {
        throw new GuidedFlowError(`Unknown step id "${stepId}" in state delta`)
      }
    }
  }
}
