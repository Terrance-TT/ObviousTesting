/**
 * OD-14 W07: the run link on guided_sessions. run_id is set at insert — the
 * no-update trigger pins it like every other structural column, so there is
 * no later write path — and demo sessions leave it null.
 */
import { afterEach, beforeEach, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb } from '../app/db/client'
import { createGuidedSession } from '../app/guided/sessionStore'
import { GUIDED_RUN_KEYED_POLICY_VERSION } from '../app/guided/config'
import { analysisRuns, attempts, guidedSessions, items, reflections } from '../app/db/schema'
import { freshStore, seedStudent } from './helpers'
import type { Database } from 'better-sqlite3'
import type { OrbitDatabase } from '../app/db/client'

let sqlite: Database
let db: OrbitDatabase
let userId: string
let sessionId: string

beforeEach(async () => {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  db = opened.db
  const student = await seedStudent('Ada')
  userId = student.userId
  sessionId = student.sessionId
  db.insert(items)
    .values({
      itemId: 'B01', pairId: 'PAIR-1', boundaryTested: 'OP', stem: 's', stimulus: 't', options: '["a","b"]',
      answerKey: 'A', focusOption: null, rightsStatus: 'research-original', rightsStatusVerbatim: 'v',
      contentSha256: 'h', itemVersion: '0.3.0', codingVersion: '0.1', provisionality: 'original-unvalidated', releaseVersion: '1.0.0', uploadId: null,
    })
    .run()
  // The run's input_id is the reflection id — the FK chain reflections →
  // attempts → items must exist for any run insert to land.
  db.insert(attempts)
    .values({ id: 'a1', userId, sessionId, itemId: 'B01', selected: 'C', startedAt: '2026-12-05T00:01:00Z', answeredAt: '2026-12-05T00:01:30Z', isCorrect: 0 })
    .run()
  db.insert(reflections)
    .values({ id: 'r1', attemptId: 'a1', text: 'I picked C because soccer.', elicitedAt: '2026-12-05T00:02:00Z', answerExposure: 'SEEN', feedbackExposure: 'NOT_SEEN', instructionExposure: 'NOT_COLLECTED' })
    .run()
})

afterEach(() => {
  sqlite.close()
})

function seedRun(id: string, supersedesRunId: string | null = null) {
  db.insert(analysisRuns)
    .values({
      id, inputId: 'r1', taxonomyRelease: '1.0.0', modelId: 'fixture-deterministic-v1', promptVersion: 'fixture-1.1.0',
      status: 'complete', evidenceSpans: '[]', steps: '[]', hypotheses: '[]', feedback: null,
      scopeLimit: null, error: null, supersedesRunId, createdAt: '2026-12-05T00:02:00Z',
    })
    .run()
}

it('sets run_id at insert for a run-keyed session and stamps the OD14 policy version', () => {
  seedRun('run1')
  const row = createGuidedSession({
    userId,
    sessionId,
    mode: 'live',
    policyVersion: GUIDED_RUN_KEYED_POLICY_VERSION,
    item: { itemId: 'B01', itemAlias: 'B01' },
    runId: 'run1',
  })
  expect(row.runId).toBe('run1')
  expect(row.policyVersion).toBe(GUIDED_RUN_KEYED_POLICY_VERSION)
})

it('leaves run_id null for a demo session — no run to link', () => {
  const row = createGuidedSession({
    userId,
    sessionId,
    mode: 'demo',
    policyVersion: 'U04-1.0',
    item: { itemId: 'B01', itemAlias: 'ORBIT-DEMO-CONCUSSION-01' },
  })
  expect(row.runId).toBeNull()
  expect(row.policyVersion).toBe('U04-1.0')
})

it('refuses to relink the run by update — the trigger pins run_id at insert', () => {
  seedRun('run1')
  // A retry chain: the retry is a superseding run, legitimate under the
  // one-complete-run-per-reflection index — the relink still must not happen.
  seedRun('run2', 'run1')
  const row = createGuidedSession({
    userId,
    sessionId,
    mode: 'live',
    policyVersion: GUIDED_RUN_KEYED_POLICY_VERSION,
    item: { itemId: 'B01', itemAlias: 'B01' },
    runId: 'run1',
  })
  expect(() => sqlite.exec(`UPDATE guided_sessions SET run_id = 'run2' WHERE id = '${row.id}'`)).toThrow(/immutable/)
  expect(db.select().from(guidedSessions).where(eq(guidedSessions.id, row.id)).get()?.runId).toBe('run1')
})

it('still refuses the pre-existing structural changes and still allows walkthrough state', () => {
  seedRun('run1')
  const row = createGuidedSession({
    userId,
    sessionId,
    mode: 'live',
    policyVersion: GUIDED_RUN_KEYED_POLICY_VERSION,
    item: { itemId: 'B01', itemAlias: 'B01' },
    runId: 'run1',
  })
  expect(() => sqlite.exec(`UPDATE guided_sessions SET mode = 'demo' WHERE id = '${row.id}'`)).toThrow(/immutable/)
  expect(() => sqlite.exec(`UPDATE guided_sessions SET policy_version = 'U04-1.0' WHERE id = '${row.id}'`)).toThrow(/immutable/)
  expect(() =>
    sqlite.exec(
      `UPDATE guided_sessions SET current_step = 'implication', session_version = 2, updated_at = '2026-12-05T00:03:00Z' WHERE id = '${row.id}'`,
    ),
  ).not.toThrow()
})
