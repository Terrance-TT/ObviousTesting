import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb } from '../app/db/client'
import {
  guidedFeedbackEvents,
  guidedRevisionEvents,
  guidedSessions,
  guidedStepEvents,
  items,
  sessions,
  users,
} from '../app/db/schema'
import { freshStore } from './helpers'
import { pinClock } from '../app/db/clock'
import { decryptAfterDeletion } from '../app/db/crypto'
import { deleteAccount } from '../app/actions/account'
import { redactGuidedFeedbackPayloadJson, RUN_FREE_TEXT_REDACTED } from '../app/analysis/redactEvidenceSpans'
import { recordGuidedFeedback, recordGuidedRevision } from '../app/guided/records'
import type { GuidedFeedbackStepPayload, GuidedSelectionProvenance } from '../app/guided/types'
import type { Database } from 'better-sqlite3'
import type { OrbitDatabase } from '../app/db/client'

let sqlite: Database
let db: OrbitDatabase

beforeEach(() => {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  db = opened.db
})

afterEach(() => {
  sqlite.close()
})

const T = '2026-12-04T00:00:00.000Z'

/**
 * Seeds one consenting student, item B23, and one demo guided walkthrough
 * session — the U04 shape (D1/D2/D4).
 */
function seedGuidedSession(): string {
  db.insert(users)
    .values({ id: 'u1', alias: 'Ada', ageBand: '18-plus', consentVersion: 'test-v1', consentGrantedAt: T, createdAt: T })
    .run()
  db.insert(sessions).values({ id: 's1', userId: 'u1', aliasDisplay: 'Ada', createdAt: T }).run()
  db.insert(items)
    .values({
      itemId: 'B23', pairId: 'PAIR-SCOPE-DIRECTION-21', boundaryTested: 'OP-CLAIM vs OP-SCOPE',
      stem: 'Which choice most logically completes the text?', stimulus: '…girls’ soccer…', options: '[]',
      answerKey: 'A', focusOption: 'D', rightsStatus: 'user-provided', rightsStatusVerbatim: 'v',
      contentSha256: 'h', itemVersion: '1', codingVersion: '0.1', provisionality: 'original-unvalidated',
      releaseVersion: '1.1.0', uploadId: null,
    })
    .run()
  db.insert(guidedSessions)
    .values({
      id: 'g1', userId: 'u1', sessionId: 's1', itemId: 'B23', itemAlias: 'ORBIT-DEMO-CONCUSSION-01',
      mode: 'demo', currentStep: 'passage', visitedSteps: '["passage"]', skippedSteps: '[]',
      sessionVersion: 1, policyVersion: 'U04-1.0', createdAt: T, updatedAt: T,
    })
    .run()
  return 'g1'
}

/** Seeds one answered reflection-step event carrying the student's own prose. */
function seedStepEvent(overrides: Partial<typeof guidedStepEvents.$inferInsert> = {}): string {
  db.insert(guidedStepEvents)
    .values({
      id: 'e1', guidedSessionId: 'g1', stepId: 'reflection', eventKind: 'answered',
      selectedOption: null, answerText: 'soccer feels just like football to me', answerTextEncrypted: null,
      hintText: null, takeawayText: null, createdAt: T, ...overrides,
    })
    .run()
  return (overrides.id as string) ?? 'e1'
}

function seedFeedbackEvent(overrides: Partial<typeof guidedFeedbackEvents.$inferInsert> = {}): string {
  db.insert(guidedFeedbackEvents)
    .values({
      id: 'f1', guidedSessionId: 'g1', stepId: 'shift', modelId: 'fixture-deterministic-v1',
      promptVersion: 'fixture-1.1.0', payload: JSON.stringify(guidedPayload()), error: null, createdAt: T,
      ...overrides,
    })
    .run()
  return (overrides.id as string) ?? 'f1'
}

/** The scripted fixture's shift-step payload (brief §8 response shape). */
function guidedPayload(): GuidedFeedbackStepPayload {
  return {
    id: 'shift',
    title: 'Your comparison holds',
    body: 'The soccer–football comparison shows you read the evidence closely.',
    evidence_ids: ['reflection-span-1', 'passage-sentence-3'],
    allowed_actions: ['agree', 'not_sure', 'skip'],
    correct_target: 'policy',
  }
}

describe('guided_sessions immutability', () => {
  it('refuses a structural change (mode, owner, item, policy version) by trigger', () => {
    seedGuidedSession()
    expect(() => sqlite.exec("UPDATE guided_sessions SET mode = 'live' WHERE id = 'g1'")).toThrow(/immutable/)
    expect(() => sqlite.exec("UPDATE guided_sessions SET item_alias = 'other' WHERE id = 'g1'")).toThrow(/immutable/)
    expect(() => sqlite.exec("UPDATE guided_sessions SET policy_version = 'U99' WHERE id = 'g1'")).toThrow(/immutable/)
  })

  it('advances walkthrough state in place — current step, visited, skipped, version, updated_at', () => {
    seedGuidedSession()
    expect(() =>
      sqlite.exec(
        `UPDATE guided_sessions SET current_step = 'implication', visited_steps = '["passage","implication"]',
         session_version = 2, updated_at = '2026-12-04T00:01:00.000Z' WHERE id = 'g1'`,
      ),
    ).not.toThrow()
    const row = db.select().from(guidedSessions).where(eq(guidedSessions.id, 'g1')).get()
    expect(row?.currentStep).toBe('implication')
    expect(row?.sessionVersion).toBe(2)
    expect(row?.mode).toBe('demo')
  })

  it('refuses a state change bundled with a structural change', () => {
    seedGuidedSession()
    expect(() =>
      sqlite.exec("UPDATE guided_sessions SET current_step = 'shift', mode = 'live' WHERE id = 'g1'"),
    ).toThrow(/immutable/)
  })

  it('has no delete path: a restart inserts a new row instead', () => {
    seedGuidedSession()
    expect(() => sqlite.exec("DELETE FROM guided_sessions WHERE id = 'g1'")).toThrow(/immutable/)
  })
})

describe('guided event tables are append-only', () => {
  it('refuses any structural update of a step event and permits only the redaction channel', () => {
    seedGuidedSession()
    const id = seedStepEvent()
    expect(() => sqlite.exec(`UPDATE guided_step_events SET event_kind = 'skipped' WHERE id = '${id}'`)).toThrow(/append-only/)
    expect(() => sqlite.exec(`UPDATE guided_step_events SET selected_option = 'C' WHERE id = '${id}'`)).toThrow(/append-only/)
    // The deletion path's channel: the student-carried prose and the generated hint/takeaway copy,
    // each on an event whose shape admits it (the redaction preserves nulls, never mints them).
    expect(() =>
      sqlite.exec(
        `UPDATE guided_step_events SET answer_text = NULL, answer_text_encrypted = 'enc' WHERE id = '${id}'`,
      ),
    ).not.toThrow()
    const hintId = seedStepEvent({ id: 'e-hint-chan', stepId: 'passage', eventKind: 'hint_served', answerText: null, hintText: 'hint' })
    expect(() =>
      sqlite.exec(`UPDATE guided_step_events SET hint_text = '[analysis text removed by account deletion]' WHERE id = '${hintId}'`),
    ).not.toThrow()
    const takeawayId = seedStepEvent({ id: 'e-take-chan', stepId: 'shift', eventKind: 'skipped', answerText: null, takeawayText: 'takeaway' })
    expect(() =>
      sqlite.exec(`UPDATE guided_step_events SET takeaway_text = '[analysis text removed by account deletion]' WHERE id = '${takeawayId}'`),
    ).not.toThrow()
  })

  it('refuses a redaction bundled with a structural change on a step event', () => {
    seedGuidedSession()
    const id = seedStepEvent()
    expect(() =>
      sqlite.exec(`UPDATE guided_step_events SET hint_text = 'x', step_id = 'shift' WHERE id = '${id}'`),
    ).toThrow(/append-only/)
  })

  it('refuses any update or delete of a feedback event except the payload redaction channel', () => {
    seedGuidedSession()
    const id = seedFeedbackEvent()
    expect(() =>
      sqlite.exec(`UPDATE guided_feedback_events SET model_id = 'other' WHERE id = '${id}'`),
    ).toThrow(/immutable/)
    expect(() =>
      sqlite.exec(
        `UPDATE guided_feedback_events SET payload = '{"id":"shift","title":"t","body":"b","evidence_ids":[],"allowed_actions":[],"correct_target":null}' WHERE id = '${id}'`,
      ),
    ).not.toThrow()
    expect(() => sqlite.exec(`DELETE FROM guided_feedback_events WHERE id = '${id}'`)).toThrow(/immutable/)
  })

  it('refuses any update or delete of a revision event — original and revised are never rewritten', () => {
    seedGuidedSession()
    const { revisionId } = recordGuidedRevision({
      guidedSessionId: 'g1',
      original: { selectedOption: 'C', provenance: 'inferred_from_reflection' },
      revised: { selectedOption: 'A', provenance: 'confirmed' },
    })
    expect(() =>
      sqlite.exec(`UPDATE guided_revision_events SET selected_option = 'B' WHERE revision_id = '${revisionId}'`),
    ).toThrow(/immutable/)
    expect(() => sqlite.exec(`DELETE FROM guided_revision_events WHERE revision_id = '${revisionId}'`)).toThrow(/immutable/)
  })

  it('enforces the closed enums and event-shape checks on the guided tables', () => {
    seedGuidedSession()
    expect(() =>
      db.insert(guidedSessions).values({ id: 'g2', userId: 'u1', sessionId: 's1', itemId: 'B23', itemAlias: 'x', mode: 'auto', currentStep: 'passage', visitedSteps: '[]', skippedSteps: '[]', sessionVersion: 1, policyVersion: 'U04-1.0', createdAt: T, updatedAt: T }).run(),
    ).toThrow()
    expect(() =>
      db.insert(guidedSessions).values({ id: 'g3', userId: 'u1', sessionId: 's1', itemId: 'B23', itemAlias: 'x', mode: 'demo', currentStep: 'done', visitedSteps: '[]', skippedSteps: '[]', sessionVersion: 1, policyVersion: 'U04-1.0', createdAt: T, updatedAt: T }).run(),
    ).toThrow()
    expect(() =>
      db.insert(guidedStepEvents).values({ id: 'e9', guidedSessionId: 'g1', stepId: 'passage', eventKind: 'answered', selectedOption: null, answerText: null, hintText: null, takeawayText: null, createdAt: T }).run(),
    ).toThrow()
    expect(() =>
      db.insert(guidedStepEvents).values({ id: 'e10', guidedSessionId: 'g1', stepId: 'passage', eventKind: 'hint_served', hintText: null, createdAt: T }).run(),
    ).toThrow()
    expect(() =>
      db.insert(guidedStepEvents).values({ id: 'e11', guidedSessionId: 'g1', stepId: 'passage', eventKind: 'skipped', takeawayText: null, createdAt: T }).run(),
    ).toThrow()
    expect(() =>
      db.insert(guidedStepEvents).values({ id: 'e12', guidedSessionId: 'g1', stepId: 'passage', eventKind: 'answered', selectedOption: 'A', answerText: 'both plaintext and cipher', answerTextEncrypted: 'enc', createdAt: T }).run(),
    ).toThrow()
    expect(() =>
      db.insert(guidedRevisionEvents).values({ id: 'r9', guidedSessionId: 'g1', revisionId: 'rev9', role: 'original', selectedOption: 'C', provenance: 'confirmed-anyway', recordedAt: T }).run(),
    ).toThrow()
  })
})

describe('revision events keep original and revised distinct (A06 foundation)', () => {
  it('stores original C (inferred_from_reflection) and revised A (confirmed) as separate rows with server-stamped times', () => {
    seedGuidedSession()
    const restore = pinClock(() => new Date('2026-12-04T12:00:00.000Z'))
    try {
      const { revisionId, ids, deduped } = recordGuidedRevision({
        guidedSessionId: 'g1',
        original: { selectedOption: 'C', provenance: 'inferred_from_reflection' },
        revised: { selectedOption: 'A', provenance: 'confirmed' },
      })
      expect(deduped).toBe(false)
      expect(ids[0]).not.toBe(ids[1])

      const rows = db.select().from(guidedRevisionEvents).where(eq(guidedRevisionEvents.revisionId, revisionId)).all()
      expect(rows).toHaveLength(2)
      const original = rows.find((r) => r.role === 'original')
      const revised = rows.find((r) => r.role === 'revised')
      expect(original?.selectedOption).toBe('C')
      expect(original?.provenance).toBe('inferred_from_reflection')
      expect(revised?.selectedOption).toBe('A')
      expect(revised?.provenance).toBe('confirmed')
      // Server clock, not the client's word.
      expect(original?.recordedAt).toBe('2026-12-04T12:00:00.000Z')
      expect(revised?.recordedAt).toBe('2026-12-04T12:00:00.000Z')
    } finally {
      restore()
    }
  })

  it('refuses a client-supplied timestamp', () => {
    seedGuidedSession()
    expect(() =>
      recordGuidedRevision({
        guidedSessionId: 'g1',
        recordedAt: '2026-12-04T00:00:00.000Z',
        original: { selectedOption: 'C', provenance: 'inferred_from_reflection' },
        revised: { selectedOption: 'A', provenance: 'confirmed' },
      } as Parameters<typeof recordGuidedRevision>[0]),
    ).toThrow(/client-supplied timestamps/)
  })

  it('lands both rows atomically — a failure on the revised row leaves no original behind', () => {
    seedGuidedSession()
    expect(() =>
      recordGuidedRevision({
        guidedSessionId: 'g1',
        original: { selectedOption: 'C', provenance: 'inferred_from_reflection' },
        revised: { selectedOption: 'A', provenance: 'not-a-provenance' as GuidedSelectionProvenance },
      }),
    ).toThrow()
    expect(db.select().from(guidedRevisionEvents).all()).toHaveLength(0)
  })
})

describe('duplicate retries are deduped by unique index + catch (A10 foundation)', () => {
  it('returns the stored revision pair on a retry instead of duplicating it', () => {
    seedGuidedSession()
    const first = recordGuidedRevision({
      guidedSessionId: 'g1',
      original: { selectedOption: 'C', provenance: 'inferred_from_reflection' },
      revised: { selectedOption: 'A', provenance: 'confirmed' },
    })
    const retry = recordGuidedRevision({
      guidedSessionId: 'g1',
      revisionId: first.revisionId,
      original: { selectedOption: 'X', provenance: 'confirmed' },
      revised: { selectedOption: 'Y', provenance: 'confirmed' },
    })
    expect(retry.deduped).toBe(true)
    expect(retry.ids).toEqual(first.ids)
    const rows = db.select().from(guidedRevisionEvents).where(eq(guidedRevisionEvents.revisionId, first.revisionId)).all()
    expect(rows).toHaveLength(2)
    // The retry's different answers did not overwrite the stored pair.
    expect(rows.find((r) => r.role === 'original')?.selectedOption).toBe('C')
    expect(rows.find((r) => r.role === 'revised')?.selectedOption).toBe('A')
  })

  it('returns the stored feedback event on a retry instead of minting a second one', () => {
    seedGuidedSession()
    const first = recordGuidedFeedback({
      guidedSessionId: 'g1', stepId: 'shift', modelId: 'fixture-deterministic-v1',
      promptVersion: 'fixture-1.1.0', payload: guidedPayload(),
    })
    const retry = recordGuidedFeedback({
      guidedSessionId: 'g1', stepId: 'shift', modelId: 'other-model',
      promptVersion: 'other-1.0.0', payload: { ...guidedPayload(), title: 'different' },
    })
    expect(retry.deduped).toBe(true)
    expect(retry.id).toBe(first.id)
    const rows = db.select().from(guidedFeedbackEvents).all()
    expect(rows).toHaveLength(1)
    // The retry's payload did not overwrite what the student saw.
    expect(JSON.parse(rows[0]?.payload ?? '{}')).toMatchObject({ title: 'Your comparison holds' })
  })

  it('holds at most one feedback event per step per session, and one revision pair per revision id', () => {
    seedGuidedSession()
    seedFeedbackEvent({ id: 'f-raw-1' })
    expect(() => seedFeedbackEvent({ id: 'f-raw-2' })).toThrow(/UNIQUE constraint failed/)
    const { revisionId } = recordGuidedRevision({
      guidedSessionId: 'g1',
      original: { selectedOption: 'C', provenance: 'inferred_from_reflection' },
      revised: { selectedOption: 'A', provenance: 'confirmed' },
    })
    expect(() =>
      db.insert(guidedRevisionEvents)
        .values({ id: 'r-dup', guidedSessionId: 'g1', revisionId, role: 'revised', selectedOption: 'B', provenance: 'confirmed', recordedAt: T })
        .run(),
    ).toThrow(/UNIQUE constraint failed/)
  })
})

describe('deletion redaction covers every guided generated-content column (A13)', () => {
  it('redacts the student prose, the generated hint/takeaway copy, and the feedback payload — and nothing structural', async () => {
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    seedGuidedSession()
    const answerId = seedStepEvent()
    const hintId = seedStepEvent({ id: 'e-hint', stepId: 'passage', eventKind: 'hint_served', answerText: null, hintText: 'Read the last sentence again — what does the data show?' })
    const takeawayId = seedStepEvent({ id: 'e-take', stepId: 'shift', eventKind: 'skipped', answerText: null, takeawayText: 'The policy target is the repair point.' })
    seedFeedbackEvent()
    const { revisionId } = recordGuidedRevision({
      guidedSessionId: 'g1',
      original: { selectedOption: 'C', provenance: 'inferred_from_reflection' },
      revised: { selectedOption: 'A', provenance: 'confirmed' },
    })

    await deleteAccount({ userId: 'u1' })

    const answer = db.select().from(guidedStepEvents).where(eq(guidedStepEvents.id, answerId)).get()
    expect(answer?.answerText).toBeNull()
    // The student's words survive only encrypted.
    expect(decryptAfterDeletion(answer?.answerTextEncrypted ?? '')).toBe('soccer feels just like football to me')
    const hint = db.select().from(guidedStepEvents).where(eq(guidedStepEvents.id, hintId)).get()
    expect(hint?.hintText).toBe(RUN_FREE_TEXT_REDACTED)
    const takeaway = db.select().from(guidedStepEvents).where(eq(guidedStepEvents.id, takeawayId)).get()
    expect(takeaway?.takeawayText).toBe(RUN_FREE_TEXT_REDACTED)

    const feedback = db.select().from(guidedFeedbackEvents).where(eq(guidedFeedbackEvents.id, 'f1')).get()
    const redactedPayload = JSON.parse(feedback?.payload ?? '{}') as GuidedFeedbackStepPayload
    expect(redactedPayload.title).toBe(RUN_FREE_TEXT_REDACTED)
    expect(redactedPayload.body).toBe(RUN_FREE_TEXT_REDACTED)
    // Structural payload fields stay inspectable.
    expect(redactedPayload.id).toBe('shift')
    expect(redactedPayload.evidence_ids).toEqual(['reflection-span-1', 'passage-sentence-3'])
    expect(redactedPayload.allowed_actions).toEqual(['agree', 'not_sure', 'skip'])
    expect(redactedPayload.correct_target).toBe('policy')
    expect(feedback?.modelId).toBe('fixture-deterministic-v1')

    // Revision events store letters and labels only — untouched by redaction.
    const revisions = db.select().from(guidedRevisionEvents).where(eq(guidedRevisionEvents.revisionId, revisionId)).all()
    expect(revisions).toHaveLength(2)
    expect(revisions.find((r) => r.role === 'original')?.selectedOption).toBe('C')
    expect(revisions.find((r) => r.role === 'revised')?.selectedOption).toBe('A')

    // The guided-session row survives, structurally intact.
    const guided = db.select().from(guidedSessions).where(eq(guidedSessions.id, 'g1')).get()
    expect(guided?.itemAlias).toBe('ORBIT-DEMO-CONCUSSION-01')
    expect(guided?.policyVersion).toBe('U04-1.0')
  })

  it('rejects a malformed stored payload instead of passing it through unredacted', () => {
    expect(() => redactGuidedFeedbackPayloadJson('not json')).toThrow(/refusing to redact/)
    expect(() => redactGuidedFeedbackPayloadJson('[]')).toThrow(/a step object was expected/)
  })

  it('is idempotent — a repeated deletion does not throw or double-encrypt', async () => {
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    seedGuidedSession()
    seedStepEvent()
    seedFeedbackEvent()
    await deleteAccount({ userId: 'u1' })
    await expect(deleteAccount({ userId: 'u1' })).resolves.toBeUndefined()
    const answer = db.select().from(guidedStepEvents).where(eq(guidedStepEvents.id, 'e1')).get()
    expect(answer?.answerText).toBeNull()
    expect(answer?.hintText).toBeNull()
  })
})

describe('guided feedback payload redactor (pure)', () => {
  it('replaces the generated prose with the marker and keeps the structure', () => {
    const redacted = JSON.parse(redactGuidedFeedbackPayloadJson(JSON.stringify(guidedPayload()))) as GuidedFeedbackStepPayload
    expect(redacted.title).toBe(RUN_FREE_TEXT_REDACTED)
    expect(redacted.body).toBe(RUN_FREE_TEXT_REDACTED)
    expect(redacted.evidence_ids).toEqual(guidedPayload().evidence_ids)
  })
})
