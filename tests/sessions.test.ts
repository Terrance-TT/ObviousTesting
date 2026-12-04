/**
 * OD-10 PR 1 acceptance criteria, action-level:
 * - ownership guards: every write action rejects a foreign-id write
 * - session attribution: attempts carry the consenting session's id
 * - the run-insert race: parallel double-run lands exactly one complete run
 * - feedback double-delivery lands exactly one row
 * - deletion + re-deletion revokes sessions and redacts the session alias
 */
import { afterEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { answerAttempt, startAttempt } from '../app/actions/attempts'
import { submitReflection } from '../app/actions/reflections'
import { runAnalysis } from '../app/actions/runs'
import { recordFeedbackShown } from '../app/actions/feedback'
import { recordOutcome } from '../app/actions/outcomes'
import { deleteAccount } from '../app/actions/account'
import { respondToProbe } from '../app/loop/probeRespond'
import { FixtureAnalysisAdapter } from '../app/analysis/fixture'
import { createDb } from '../app/db/client'
import { pinClock } from '../app/db/clock'
import { getRelease, loadItemsIntoStore } from '../app/db/items'
import { analysisRuns, attempts, feedbackShown, sessions, users } from '../app/db/schema'
import { decryptAfterDeletion } from '../app/db/crypto'
import { freshStore, seedStudent } from './helpers'
import type { Database } from 'better-sqlite3'
import type { OrbitDatabase } from '../app/db/client'

let sqlite: Database
let db: OrbitDatabase
let restoreClock: () => void

afterEach(() => {
  restoreClock?.()
  sqlite?.close()
})

function open(): void {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  db = opened.db
}

function seedItems(): void {
  loadItemsIntoStore(getRelease())
}

async function seedAnsweredBaseline(sessionId: string, userId: string): Promise<string> {
  const attemptId = await startAttempt({ userId, sessionId, itemId: 'B01' })
  await answerAttempt({ attemptId, selected: 'B', userId }) // wrong pick, like the loop's fixture
  return attemptId
}

describe('ownership guards (OD-10 D3)', () => {
  it('answerAttempt rejects another student answering a foreign attempt', async () => {
    open()
    seedItems()
    const a = await seedStudent('A')
    const b = await seedStudent('B')
    // Unanswered: the foreign student tries to be the first to answer it.
    const attemptId = await startAttempt({ userId: a.userId, sessionId: a.sessionId, itemId: 'B01' })

    await expect(answerAttempt({ attemptId, selected: 'A', userId: b.userId })).rejects.toThrow(/does not belong/)
    // The owner's own answer still lands, and the foreign answer left no trace.
    await answerAttempt({ attemptId, selected: 'B', userId: a.userId })
    const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get()
    expect(attempt?.selected).toBe('B')
  })

  it('submitReflection rejects a foreign attempt', async () => {
    open()
    seedItems()
    const a = await seedStudent('A')
    const b = await seedStudent('B')
    const attemptId = await seedAnsweredBaseline(a.sessionId, a.userId)

    await expect(
      submitReflection({
        attemptId,
        text: 'reflections do not cross students',
        exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_APPLICABLE' },
        userId: b.userId,
      }),
    ).rejects.toThrow(/does not belong/)
  })

  it('respondToProbe rejects a foreign run', async () => {
    open()
    seedItems()
    const a = await seedStudent('A')
    const b = await seedStudent('B')
    const attemptId = await seedAnsweredBaseline(a.sessionId, a.userId)
    const reflectionId = await submitReflection({
      attemptId,
      text: 'mine',
      exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_APPLICABLE' },
      userId: a.userId,
    })
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })

    await expect(
      respondToProbe({
        runId,
        userId: b.userId,
        probeId: 'PRB-03',
        exactQuestion: 'Which explanation fits?',
        skipped: false,
        exactResponse: 'someone else answering as me',
      }),
    ).rejects.toThrow(/does not belong/)
  })

  it('recordFeedbackShown rejects a foreign run', async () => {
    open()
    seedItems()
    const a = await seedStudent('A')
    const b = await seedStudent('B')
    const attemptId = await seedAnsweredBaseline(a.sessionId, a.userId)
    const reflectionId = await submitReflection({
      attemptId,
      text: 'mine',
      exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_APPLICABLE' },
      userId: a.userId,
    })
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })

    await expect(recordFeedbackShown({ runId, userId: b.userId })).rejects.toThrow(/does not belong/)
  })

  it('recordOutcome rejects a matched pair split across two students', async () => {
    open()
    seedItems()
    const a = await seedStudent('A')
    const b = await seedStudent('B')
    const baselineId = await seedAnsweredBaseline(a.sessionId, a.userId)
    const freshId = await startAttempt({ userId: b.userId, sessionId: b.sessionId, itemId: 'B02' })
    await answerAttempt({ attemptId: freshId, selected: 'C', userId: b.userId })

    // Same pair, both answered — the only remaining cross-student hole (D3).
    await expect(
      recordOutcome({ baselineAttemptId: baselineId, freshAttemptId: freshId, userId: a.userId }),
    ).rejects.toThrow(/must both belong to this student/)
  })
})

describe('session attribution (OD-10 D2)', () => {
  it('stamps attempts with the consenting session and resolves it to its user', async () => {
    open()
    seedItems()
    const seeded = await seedStudent('Ada')
    await seedAnsweredBaseline(seeded.sessionId, seeded.userId)

    const attempt = db.select().from(attempts).get()
    expect(attempt?.sessionId).toBe(seeded.sessionId)
    const session = db.select().from(sessions).where(eq(sessions.id, seeded.sessionId)).get()
    expect(session?.userId).toBe(seeded.userId)
    expect(session?.aliasDisplay).toBe('Ada')
    expect(session?.revokedAt).toBeNull()
  })
})

describe('run-insert race (OD-10 D4)', () => {
  it('two parallel first arrivals produce exactly one complete run', async () => {
    open()
    seedItems()
    restoreClock = pinClock(() => new Date('2026-12-04T12:00:00Z'))
    const { userId, sessionId } = await seedStudent('A')
    const attemptId = await seedAnsweredBaseline(sessionId, userId)
    const reflectionId = await submitReflection({
      attemptId,
      text: 'both tabs arrive at once',
      exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_APPLICABLE' },
      userId,
    })

    const adapter = new FixtureAnalysisAdapter()
    const [first, second] = await Promise.all([
      runAnalysis({ reflectionId, adapter }),
      runAnalysis({ reflectionId, adapter }),
    ])

    expect(second).toBe(first) // the loser rejoins the winner's run
    const completeRuns = db.select().from(analysisRuns).where(eq(analysisRuns.status, 'complete')).all()
    expect(completeRuns.length).toBe(1)
  })

  it('a double-click on feedback delivery produces exactly one feedback row', async () => {
    open()
    seedItems()
    const { userId, sessionId } = await seedStudent('A')
    const attemptId = await seedAnsweredBaseline(sessionId, userId)
    const reflectionId = await submitReflection({
      attemptId,
      text: 'double click',
      exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_APPLICABLE' },
      userId,
    })
    const runId = await runAnalysis({ reflectionId, adapter: new FixtureAnalysisAdapter() })

    await recordFeedbackShown({ runId, userId })
    await expect(recordFeedbackShown({ runId, userId })).resolves.toBeTruthy()
    const rows = db.select().from(feedbackShown).where(eq(feedbackShown.runId, runId)).all()
    expect(rows.length).toBe(1)
  })
})

describe('deletion + re-deletion (OD-10 D6)', () => {
  it('revokes sessions and redacts the session alias before the already-deleted early return', async () => {
    open()
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    seedItems()
    let t = 0
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 4, 12, 0, t++)))

    const { userId } = await seedStudent('Delete Me')

    await deleteAccount({ userId })

    let session = db.select().from(sessions).all()[0]
    const revokedAt = session?.revokedAt
    // The pinned clock advances per call, so assert the stamp's shape, not an exact second.
    expect(revokedAt).toMatch(/^2026-12-04T12:00:\d{2}/)
    expect(session?.aliasDisplay).toBeNull()
    expect(session?.aliasEncrypted).toBeTruthy()
    expect(decryptAfterDeletion(session?.aliasEncrypted ?? '')).toBe('Delete Me')

    // A second deletion call must not fail — and must not resurrect anything.
    await expect(deleteAccount({ userId })).resolves.toBeUndefined()
    session = db.select().from(sessions).all()[0]
    expect(session?.revokedAt).toBe(revokedAt)
    expect(session?.aliasEncrypted).toBeTruthy()

    const user = db.select().from(users).where(eq(users.id, userId)).get()
    expect(user?.alias).toBeNull()
  })
})
