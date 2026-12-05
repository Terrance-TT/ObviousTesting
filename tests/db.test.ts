import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq } from 'drizzle-orm'
import { createDb } from '../app/db/client'
import { initializeSchema } from '../app/db/bootstrap'
import {
  analysisRuns,
  attempts,
  feedbackShown,
  guidedFeedbackEvents,
  guidedRevisionEvents,
  guidedSessions,
  guidedStepEvents,
  items,
  outcomes,
  probeTurns,
  reflections,
  sessions,
  uploads,
  users,
} from '../app/db/schema'
import { freshStore } from './helpers'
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

it('creates the parent directory when it does not exist', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'orbit-test-')), 'nested', 'deeper')
  const opened = createDb(join(dir, 'orbit.db'))
  expect(opened.db.select().from(items).all()).toEqual([])
  opened.sqlite.close()
})

function seedBaseline(): { userId: string; itemId: string; attemptId: string; reflectionId: string } {
  db.insert(users)
    .values({ id: 'u1', alias: 'Ada', ageBand: '18-plus', consentVersion: '2026-12-01', consentGrantedAt: '2026-12-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z' })
    .run()
  db.insert(sessions)
    .values({ id: 's1', userId: 'u1', aliasDisplay: 'Ada', createdAt: '2026-12-01T00:00:00Z' })
    .run()
  db.insert(items)
    .values({
      itemId: 'B01', pairId: 'PAIR-VOICE-STANCE-1', boundaryTested: 'OP-VOICE vs OP-STANCE',
      stem: 's', stimulus: 't', options: '["a","b"]', answerKey: 'A', focusOption: null,
      rightsStatus: 'research-original', rightsStatusVerbatim: 'v', contentSha256: 'h',
      itemVersion: '0.3.0', codingVersion: '0.1', provisionality: 'original-unvalidated', releaseVersion: '1.0.0',
    })
    .run()
  db.insert(attempts)
    .values({ id: 'a1', userId: 'u1', sessionId: 's1', itemId: 'B01', selected: 'A', startedAt: '2026-12-02T00:00:00Z', answeredAt: '2026-12-02T00:01:00Z', isCorrect: 1 })
    .run()
  db.insert(reflections)
    .values({ id: 'r1', attemptId: 'a1', text: 'why', elicitedAt: '2026-12-02T00:01:05Z', answerExposure: 'SEEN', feedbackExposure: 'NOT_SEEN', instructionExposure: 'NOT_COLLECTED' })
    .run()
  return { userId: 'u1', itemId: 'B01', attemptId: 'a1', reflectionId: 'r1' }
}

function seedRun(inputId: string, overrides: Partial<typeof analysisRuns.$inferInsert> = {}) {
  db.insert(analysisRuns)
    .values({
      id: 'run1', inputId, taxonomyRelease: '1.0.0', modelId: 'fixture', promptVersion: 'fixture-1.0.0',
      status: 'complete', evidenceSpans: '[]', steps: '[]', hypotheses: '[]', feedback: null,
      scopeLimit: null, error: null, supersedesRunId: null, createdAt: '2026-12-02T00:02:00Z',
      ...overrides,
    })
    .run()
}

describe('operational schema', () => {
  it('round-trips every table through the Drizzle definitions', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    // The OD-16 upload path round-trips: one uploads row and an item it owns
    // (nullable items.upload_id), alongside the release-backed item above.
    db.insert(uploads)
      .values({ id: 'upl1', userId: 'u1', sessionId: 's1', source: 'sat.dragonprep.com', schemaVersion: '1.0', testName: 'Uploaded test', exportCapturedAt: '2026-12-02T00:00:00Z', contentSha256: 'uploadhash', summaryTotalQuestions: 2, summaryCorrect: 1, summaryIncorrect: 1, capturedCount: 2, correctCount: 1, wrongCount: 1, flagMismatches: '[]', captureErrors: '[]', unknownFields: '[]', questionMetadata: '[{"itemId":"upld_uploaditem1","questionNumber":1}]', createdAt: '2026-12-02T00:06:00Z' })
      .run()
    db.insert(items)
      .values({
        itemId: 'upld_uploaditem1', pairId: 'upld-unpaired-upld_uploaditem1', boundaryTested: 'none (uploaded question)',
        stem: 'us', stimulus: 'ut', options: '["a","b"]', answerKey: 'A', focusOption: null,
        rightsStatus: 'user-provided', rightsStatusVerbatim: 'v', contentSha256: 'uh',
        itemVersion: '1.0', codingVersion: 'upload-1.0', provisionality: 'original-unvalidated', releaseVersion: 'upload-1.0', uploadId: 'upl1',
      })
      .run()

    expect(db.select().from(users).all().length).toBe(1)
    expect(db.select().from(sessions).all().length).toBe(1)
    expect(db.select().from(items).all().length).toBe(2)
    expect(db.select().from(attempts).all().length).toBe(1)
    expect(db.select().from(reflections).all().length).toBe(1)
    expect(db.select().from(analysisRuns).all().length).toBe(1)
    expect(db.select().from(uploads).all().length).toBe(1)

    // The OD-16 provenance edge: the uploaded item carries its upload's id;
    // the release-backed item's upload_id is null.
    const uploadedItem = db.select().from(items).where(eq(items.itemId, 'upld_uploaditem1')).get()
    expect(uploadedItem?.uploadId).toBe('upl1')
    expect(db.select().from(items).where(eq(items.itemId, 'B01')).get()?.uploadId).toBeNull()

    // The OD-10 attribution edge: the attempt carries its session.
    const attempt = db.select().from(attempts).where(eq(attempts.id, 'a1')).get()
    expect(attempt?.sessionId).toBe('s1')
    const session = db.select().from(sessions).where(eq(sessions.id, 's1')).get()
    expect(session?.userId).toBe('u1')
    expect(session?.aliasDisplay).toBe('Ada')

    db.insert(probeTurns)
      .values({ id: 'p1', runId: 'run1', probeId: 'PRB-03', templateUsed: 'primary', exactQuestion: 'q?', exactResponse: 'resp', responseState: 'captured', targetHypotheses: '["CAUSE-UNSTABLE-DIRECTION-MODEL"]', supportsHypothesis: 'CAUSE-UNSTABLE-DIRECTION-MODEL', exposure: 'SEEN', askedAt: '2026-12-02T00:03:00Z', respondedAt: '2026-12-02T00:03:10Z' })
      .run()
    db.insert(feedbackShown)
      .values({ id: 'f1', runId: 'run1', text: 'shown', deliveredAt: '2026-12-02T00:02:30Z', provisional: 1 })
      .run()
    db.insert(outcomes)
      .values({ id: 'o1', baselineAttemptId: 'a1', freshAttemptId: 'a1', pairId: 'PAIR-VOICE-STANCE-1', baselineCorrect: 1, freshCorrect: 1, baselineElapsedMs: 1000, freshElapsedMs: 1000, createdAt: '2026-12-02T00:04:00Z' })
      .run()
    // The OD-13 guided walkthrough's four tables round-trip too.
    db.insert(guidedSessions)
      .values({ id: 'gs1', userId: 'u1', sessionId: 's1', itemId: 'B01', itemAlias: 'ORBIT-DEMO-CONCUSSION-01', mode: 'demo', currentStep: 'passage', visitedSteps: '["passage"]', skippedSteps: '[]', sessionVersion: 1, policyVersion: 'U04-1.0', createdAt: '2026-12-02T00:05:00Z', updatedAt: '2026-12-02T00:05:00Z' })
      .run()
    db.insert(guidedStepEvents)
      .values({ id: 'ge1', guidedSessionId: 'gs1', stepId: 'reflection', eventKind: 'answered', selectedOption: null, answerText: 'why', answerTextEncrypted: null, hintText: null, takeawayText: null, createdAt: '2026-12-02T00:05:10Z' })
      .run()
    db.insert(guidedFeedbackEvents)
      .values({ id: 'gf1', guidedSessionId: 'gs1', stepId: 'shift', modelId: 'fixture-deterministic-v1', promptVersion: 'fixture-1.1.0', payload: '{"id":"shift"}', error: null, createdAt: '2026-12-02T00:05:20Z' })
      .run()
    db.insert(guidedRevisionEvents)
      .values({ id: 'gr1', guidedSessionId: 'gs1', revisionId: 'rev1', role: 'original', selectedOption: 'C', provenance: 'inferred_from_reflection', recordedAt: '2026-12-02T00:05:30Z' })
      .run()

    expect(db.select().from(probeTurns).all().length).toBe(1)
    expect(db.select().from(feedbackShown).all().length).toBe(1)
    expect(db.select().from(outcomes).all().length).toBe(1)
    expect(db.select().from(guidedSessions).all().length).toBe(1)
    expect(db.select().from(guidedStepEvents).all().length).toBe(1)
    expect(db.select().from(guidedFeedbackEvents).all().length).toBe(1)
    expect(db.select().from(guidedRevisionEvents).all().length).toBe(1)
  })

  it('rejects off-enum values in closed-enum columns', () => {
    const ids = seedBaseline()
    const base = { id: 'r2', attemptId: ids.attemptId, text: 'x', elicitedAt: '2026-12-02T00:00:00Z', answerExposure: 'SEEN', feedbackExposure: 'SEEN' }
    expect(() =>
      db.insert(reflections).values({ ...base, instructionExposure: 'maybe' }).run(),
    ).toThrow()
  })

  it('keeps UNKNOWN, NOT_COLLECTED and NOT_APPLICABLE distinct and writable', () => {
    const ids = seedBaseline()
    const base = { id: 'r2', attemptId: ids.attemptId, text: 'x', elicitedAt: '2026-12-02T00:00:00Z', answerExposure: 'UNKNOWN', feedbackExposure: 'NOT_COLLECTED', instructionExposure: 'NOT_APPLICABLE' } as const
    db.insert(reflections).values(base).run()
    const row = db.select().from(reflections).where(eqId('r2')).get()
    expect(row?.answerExposure).toBe('UNKNOWN')
    expect(row?.feedbackExposure).toBe('NOT_COLLECTED')
    expect(row?.instructionExposure).toBe('NOT_APPLICABLE')
  })

  it('rejects an answered attempt whose is_correct is missing', () => {
    seedBaseline()
    expect(() =>
      sqlite.exec("INSERT INTO attempts (id, user_id, session_id, item_id, started_at, answered_at) VALUES ('a2','u1','s1','B01','2026-12-02T00:00:00Z','2026-12-02T00:01:00Z')"),
    ).toThrow()
  })

  it('holds at most one initial complete run per reflection (OD-10 D4)', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    expect(() => seedRun(ids.reflectionId, { id: 'run-dup' })).toThrow(/UNIQUE constraint failed: analysis_runs.input_id/)
  })

  it('allows superseding complete runs and failed runs alongside the initial run', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    expect(() => seedRun(ids.reflectionId, { id: 'run-retry', supersedesRunId: 'run1' })).not.toThrow()
    expect(() => seedRun(ids.reflectionId, { id: 'run-failed', status: 'failed', error: 'x' })).not.toThrow()
  })

  it('holds at most one feedback row per run (OD-10 D4)', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    db.insert(feedbackShown).values({ id: 'f1', runId: 'run1', text: 'shown', deliveredAt: '2026-12-02T00:02:30Z', provisional: 1 }).run()
    expect(() =>
      db.insert(feedbackShown).values({ id: 'f2', runId: 'run1', text: 'again', deliveredAt: '2026-12-02T00:02:31Z', provisional: 1 }).run(),
    ).toThrow(/UNIQUE constraint failed: feedback_shown.run_id/)
  })

  it('requires a captured probe response to carry the verbatim text', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    expect(() =>
      db.insert(probeTurns)
        .values({ id: 'p2', runId: 'run1', probeId: 'PRB-02', templateUsed: 'primary', exactQuestion: 'q?', exactResponse: null, responseState: 'captured', targetHypotheses: '["x"]', supportsHypothesis: null, exposure: 'SEEN', askedAt: '2026-12-02T00:03:00Z', respondedAt: null })
        .run(),
    ).toThrow()
  })

  it('refuses feedback stored without the provisional flag', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    expect(() =>
      db.insert(feedbackShown)
        .values({ id: 'f2', runId: 'run1', text: 'shown', deliveredAt: '2026-12-02T00:02:30Z', provisional: 0 })
        .run(),
    ).toThrow()
  })
})

describe('analysis_runs immutability', () => {
  it('has no update path: the database aborts an update', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    expect(() => sqlite.exec("UPDATE analysis_runs SET status = 'failed' WHERE id = 'run1'")).toThrow(/immutable/)
  })

  it('has no delete path: the database aborts a delete', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    expect(() => sqlite.exec("DELETE FROM analysis_runs WHERE id = 'run1'")).toThrow(/immutable/)
  })

  it('permits the free-text redaction channel but refuses a structural change bundled with it', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId, {
      steps: JSON.stringify([{ stepId: 's1', description: 'echoed prose', evidenceSpanIds: [] }]),
      scopeLimit: 'echoed prose',
    })
    // The channel: the student-carried free-text columns, alone.
    sqlite.exec(
      `UPDATE analysis_runs SET scope_limit = '[analysis text removed by account deletion]' WHERE id = 'run1'`,
    )
    // A redaction bundled with a structural change still aborts.
    expect(() =>
      sqlite.exec("UPDATE analysis_runs SET scope_limit = 'x', status = 'failed' WHERE id = 'run1'"),
    ).toThrow(/immutable/)
  })

  it('replaces a stale no-update trigger so existing databases pick up the redaction channel', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    // Simulate a database created before this change: its trigger permits
    // evidence_spans alone and aborts any free-text change.
    sqlite.exec('DROP TRIGGER analysis_runs_no_update')
    sqlite.exec(
      "CREATE TRIGGER analysis_runs_no_update BEFORE UPDATE ON analysis_runs BEGIN SELECT RAISE(ABORT, 'stale'); END;",
    )
    initializeSchema(sqlite) // the boot path over the existing database
    // The recreated trigger permits the free-text redaction channel...
    expect(() => sqlite.exec("UPDATE analysis_runs SET scope_limit = 'x' WHERE id = 'run1'")).not.toThrow()
    // ...while ordinary updates stay refused.
    expect(() => sqlite.exec("UPDATE analysis_runs SET status = 'failed' WHERE id = 'run1'")).toThrow(/immutable/)
  })

  it('accepts a superseding run that references its predecessor', () => {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    seedRun(ids.reflectionId, { id: 'run2', supersedesRunId: 'run1', modelId: 'fixture-v2' })
    const run2 = db.select().from(analysisRuns).where(eqRun('run2')).get()
    expect(run2?.supersedesRunId).toBe('run1')
  })

  it('rejects a supersedes pointer to a run that does not exist', () => {
    const ids = seedBaseline()
    expect(() => seedRun(ids.reflectionId, { supersedesRunId: 'missing' })).toThrow()
  })
})

describe('probe_turns immutability (OD-7)', () => {
  function seedTurn(): void {
    const ids = seedBaseline()
    seedRun(ids.reflectionId)
    db.insert(probeTurns)
      .values({ id: 'p1', runId: 'run1', probeId: 'PRB-03', templateUsed: 'primary', exactQuestion: 'q?', exactResponse: 'resp', responseState: 'captured', targetHypotheses: '["CAUSE-UNSTABLE-DIRECTION-MODEL"]', supportsHypothesis: 'CAUSE-UNSTABLE-DIRECTION-MODEL', exposure: 'SEEN', askedAt: '2026-12-02T00:03:00Z', respondedAt: '2026-12-02T00:03:10Z' })
      .run()
  }

  it('refuses any update of the judged support — no reclassification', () => {
    seedTurn()
    expect(() =>
      sqlite.exec("UPDATE probe_turns SET supports_hypothesis = 'CAUSE-TRANSIENT-EXECUTION-SLIP' WHERE id = 'p1'"),
    ).toThrow(/immutable/)
  })

  it('refuses structural rewrites but treats the response columns as the free redaction channel', () => {
    seedTurn()
    // A structural column rewrite aborts (supports_hypothesis is test 1's subject).
    expect(() => sqlite.exec("UPDATE probe_turns SET probe_id = 'PRB-02' WHERE id = 'p1'")).toThrow(/immutable/)
    // The response columns are the deletion path's channel — writable alone,
    // whatever the value: SQLite triggers cannot distinguish callers, so the
    // protection lives in the pinned structural columns.
    expect(() =>
      sqlite.exec("UPDATE probe_turns SET exact_response = 'x', response_state = 'captured' WHERE id = 'p1'"),
    ).not.toThrow()
  })

  it('permits the deletion carve-out columns alone', () => {
    seedTurn()
    // Exactly the deleteAccount redaction: response columns only, support untouched.
    expect(() =>
      sqlite.exec(
        "UPDATE probe_turns SET exact_response = NULL, response_encrypted = 'enc', response_state = 'deleted' WHERE id = 'p1'",
      ),
    ).not.toThrow()
    const turn = db.select().from(probeTurns).where(eq(probeTurns.id, 'p1')).get()
    expect(turn?.supportsHypothesis).toBe('CAUSE-UNSTABLE-DIRECTION-MODEL')
    expect(turn?.responseState).toBe('deleted')
    // A carve-out bundled with a support rewrite still aborts.
    expect(() =>
      sqlite.exec("UPDATE probe_turns SET response_state = 'captured', supports_hypothesis = NULL WHERE id = 'p1'"),
    ).toThrow(/immutable/)
  })

  it('replaces a stale no-update trigger so existing databases pick up the carve-out', () => {
    seedTurn()
    // Simulate a database created before OD-7: the trigger forbids every update.
    sqlite.exec('DROP TRIGGER probe_turns_no_update')
    sqlite.exec(
      "CREATE TRIGGER probe_turns_no_update BEFORE UPDATE ON probe_turns BEGIN SELECT RAISE(ABORT, 'stale'); END;",
    )
    initializeSchema(sqlite) // the boot path over the existing database
    // The recreated trigger permits the deletion carve-out...
    expect(() =>
      sqlite.exec(
        "UPDATE probe_turns SET exact_response = NULL, response_encrypted = 'enc', response_state = 'deleted' WHERE id = 'p1'",
      ),
    ).not.toThrow()
    // ...while a support rewrite stays refused.
    expect(() =>
      sqlite.exec("UPDATE probe_turns SET supports_hypothesis = 'CAUSE-TRANSIENT-EXECUTION-SLIP' WHERE id = 'p1'"),
    ).toThrow(/immutable/)
  })
})

function eqId(id: string) {
  return eq(reflections.id, id)
}

function eqRun(id: string) {
  return eq(analysisRuns.id, id)
}
