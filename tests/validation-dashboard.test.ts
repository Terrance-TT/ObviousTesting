/**
 * Validation dashboard derivation tests (OD-10 Deliverable 2), over a seeded
 * multi-pattern store:
 * - the dashboard's per-student pattern judgments equal a direct
 *   aggregatePatterns call on the same rows — the dashboard reuses the one
 *   aggregator, it does not fork the judgment;
 * - time-to-recurrence matches hand-computed deltas from stored run timestamps;
 * - the cohort rollup counts each student at most once per pattern and stays
 *   redaction-safe when a deleted student is in the store.
 *
 * Seeding goes through the real actions for the consent → attempt →
 * reflection chain, then inserts each run row directly with a controlled
 * createdAt (inserts are permitted; only updates are pinned). One complete
 * run per reflection, per the D4 unique constraint — so a student's
 * recurrences are one answered question each, exactly as the loop produces.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { answerAttempt, startAttempt } from '../app/actions/attempts'
import { submitReflection } from '../app/actions/reflections'
import { deleteAccount } from '../app/actions/account'
import { aggregatePatterns, type PatternRunInput } from '../app/analysis/patterns'
import { getChainForRun, getProbeTurns, getRunsForUser, getRunById } from '../app/loop/queries'
import { EVIDENCE_QUOTE_REDACTED } from '../app/analysis/redactEvidenceSpans'
import { buildStudentValidation, formatDurationMs } from '../app/analysis/validation'
import { loadValidationData } from '../app/inspector/validation/data'
import { createDb } from '../app/db/client'
import { pinClock } from '../app/db/clock'
import { getRelease, loadItemsIntoStore } from '../app/db/items'
import { analysisRuns, reflections } from '../app/db/schema'
import { freshStore, seedStudent } from './helpers'
import type { AnalysisRunRow } from '../app/db/schema'
import type { Database } from 'better-sqlite3'
import type { OrbitDatabase } from '../app/db/client'

const CAUSE_A = 'CAUSE-UNSTABLE-DIRECTION-MODEL'
const CAUSE_B = 'CAUSE-TRANSIENT-EXECUTION-SLIP'
const ERR_X = 'ERR-OVERLOOK-QUALIFIER'
const ERR_Y = 'ERR-WRONG-DIRECTION'
const RELEASE = '1.1.0'

const DAY_MS = 86_400_000
const T0 = '2026-12-01T00:00:00Z'

let sqlite: Database
let db: OrbitDatabase
let restoreClock: (() => void) | undefined

afterEach(() => {
  restoreClock?.()
  restoreClock = undefined
  sqlite?.close()
})

function open(): void {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  db = opened.db
}

/** A minimal but valid complete run row (same shape the pattern tests use). */
function makeRun(overrides: Partial<AnalysisRunRow>): AnalysisRunRow {
  return {
    id: 'run-1',
    inputId: 'refl-1',
    taxonomyRelease: RELEASE,
    modelId: 'fixture-deterministic-v1',
    promptVersion: 'fixture-1.0.0',
    status: 'complete',
    evidenceSpans: JSON.stringify([{ id: 'span-1', quote: 'q', basis: 'Stated reason.' }]),
    steps: '[]',
    hypotheses: JSON.stringify([{ causeId: CAUSE_A, status: 'live', evidenceSpanIds: ['span-1'], decisionIfSupported: 'Do X.' }]),
    feedback: null,
    scopeLimit: null,
    error: null,
    supersedesRunId: null,
    observedErr: null,
    createdAt: T0,
    ...overrides,
  }
}

function seedItems(): void {
  loadItemsIntoStore(getRelease())
}

/** Consents a student through the real action chain, ready to answer questions. */
async function seedReadyStudent(alias: string): Promise<{ userId: string; sessionId: string }> {
  return seedStudent(alias)
}

/** One answered baseline + reflection on the given item, through the real actions. */
async function answeredReflection(userId: string, sessionId: string, itemId: string): Promise<string> {
  const attemptId = await startAttempt({ userId, sessionId, itemId })
  await answerAttempt({ attemptId, selected: 'B', userId })
  return submitReflection({
    attemptId,
    text: 'reflection text',
    exposures: { answer: 'SEEN', feedback: 'NOT_SEEN', instruction: 'NOT_APPLICABLE' },
    userId,
  })
}

/** Inserts a complete run row directly with controlled content and timestamps. */
function insertRun(reflectionId: string, overrides: Partial<AnalysisRunRow>): AnalysisRunRow {
  const run = makeRun({ inputId: reflectionId, ...overrides })
  db.insert(analysisRuns).values(run).run()
  return run
}

/** The pattern inputs a per-student caller assembles, independent of the dashboard's data path. */
function directInputs(userId: string): PatternRunInput[] {
  return getRunsForUser(userId).map((run) => ({
    run,
    item: getChainForRun(run).item ?? null,
    probeTurns: getProbeTurns(run.id),
  }))
}

describe('dashboard derivation equals the shared aggregator', () => {
  it('per-student pattern judgments match a direct aggregatePatterns call on the same rows', async () => {
    open()
    seedItems()
    const a = await seedReadyStudent('Alice')
    // Two answered questions of the same observed ERR with one live cause in
    // each: ERR_X and CAUSE_A both cross the default threshold of 2.
    insertRun(await answeredReflection(a.userId, a.sessionId, 'B01'), {
      id: 'a-run-1',
      createdAt: T0,
      observedErr: JSON.stringify({ errId: ERR_X }),
    })
    insertRun(await answeredReflection(a.userId, a.sessionId, 'B02'), {
      id: 'a-run-2',
      createdAt: new Date(Date.parse(T0) + DAY_MS).toISOString(),
      observedErr: JSON.stringify({ errId: ERR_X }),
      // Both causes live in the second run: CAUSE_A then spans two runs (at
      // threshold), CAUSE_B stays at one (below) — a mixed store.
      hypotheses: JSON.stringify([
        { causeId: CAUSE_A, status: 'live', evidenceSpanIds: ['span-1'], decisionIfSupported: 'Do X again.' },
        { causeId: CAUSE_B, status: 'live', evidenceSpanIds: ['span-1'], decisionIfSupported: 'Do Y.' },
      ]),
    })
    const b = await seedReadyStudent('Bob')
    // A different student, below the threshold.
    insertRun(await answeredReflection(b.userId, b.sessionId, 'B01'), { id: 'b-run-1', createdAt: T0, observedErr: JSON.stringify({ errId: ERR_Y }) })

    const data = loadValidationData()
    expect(data.threshold).toBe(2)
    const aView = data.students.find((s) => s.studentId === a.userId)
    expect(aView).toBeDefined()
    expect(aView!.alias).toBe('Alice')
    expect(aView!.deleted).toBe(false)
    expect(aView!.attemptsCompleted).toBe(2)
    // The equality the spec demands: the dashboard's data path judged the same
    // rows with the same result as a direct call on independently gathered inputs.
    expect(aView!.patterns).toEqual(aggregatePatterns(directInputs(a.userId), 2))
    expect(aView!.patterns.errPatterns.map((p) => p.signalId)).toEqual([ERR_X])
    expect(aView!.patterns.causePatterns.map((p) => p.signalId)).toEqual([CAUSE_A])
    // Recurrence entries exist for every at-threshold pattern: ERR_X and CAUSE_A.
    expect(aView!.recurrence.map((r) => `${r.layer}:${r.signalId}`).sort()).toEqual([`live-cause:${CAUSE_A}`, `observed-err:${ERR_X}`].sort())

    const bView = data.students.find((s) => s.studentId === b.userId)
    expect(bView!.patterns).toEqual(aggregatePatterns(directInputs(b.userId), 2))
    expect(bView!.patterns.errPatterns).toHaveLength(0)
    expect(bView!.recurrence).toHaveLength(0)
  })
})

describe('time-to-recurrence from stored run timestamps', () => {
  it('first support, most recent support, and consecutive gaps match hand-computed deltas', async () => {
    open()
    seedItems()
    const a = await seedReadyStudent('Ada')
    // Three answered questions, runs inserted out of chronological order: the
    // derivation must order by createdAt, not insertion order.
    insertRun(await answeredReflection(a.userId, a.sessionId, 'B01'), { id: 'late', createdAt: new Date(Date.parse(T0) + 7 * DAY_MS).toISOString(), observedErr: JSON.stringify({ errId: ERR_X }) })
    insertRun(await answeredReflection(a.userId, a.sessionId, 'B02'), { id: 'early', createdAt: T0, observedErr: JSON.stringify({ errId: ERR_X }) })
    insertRun(await answeredReflection(a.userId, a.sessionId, 'B03'), { id: 'middle', createdAt: new Date(Date.parse(T0) + 2 * DAY_MS).toISOString(), observedErr: JSON.stringify({ errId: ERR_X }) })

    const data = loadValidationData()
    const view = data.students.find((s) => s.studentId === a.userId)!
    const recurrence = view.recurrence.find((r) => r.signalId === ERR_X)!
    expect(recurrence.layer).toBe('observed-err')
    expect(recurrence.count).toBe(3)
    expect(recurrence.supportingRunIds).toEqual(['early', 'middle', 'late'])
    expect(recurrence.firstSupportAt).toBe(T0)
    expect(recurrence.mostRecentSupportAt).toBe(new Date(Date.parse(T0) + 7 * DAY_MS).toISOString())
    // Hand-computed: 2 days, then 5 days; span 7 days.
    expect(recurrence.gapsMs).toEqual([2 * DAY_MS, 5 * DAY_MS])
    expect(recurrence.spanMs).toBe(7 * DAY_MS)
    expect(formatDurationMs(recurrence.spanMs)).toBe('7d')
  })

  it('two supporting runs produce a single gap', () => {
    const t2 = new Date(Date.parse(T0) + 3 * DAY_MS).toISOString()
    const recurrence = buildStudentValidation({
      studentId: 's',
      alias: 's',
      deleted: false,
      attemptsCompleted: 0,
      inputs: [
        { run: makeRun({ id: 'r1', inputId: 'x', observedErr: JSON.stringify({ errId: ERR_X }) }), item: null, probeTurns: [] },
        { run: makeRun({ id: 'r2', inputId: 'y', createdAt: t2, observedErr: JSON.stringify({ errId: ERR_X }) }), item: null, probeTurns: [] },
      ],
      threshold: 2,
    }).recurrence.find((r) => r.signalId === ERR_X)!
    expect(recurrence.gapsMs).toEqual([3 * DAY_MS])
    expect(recurrence.spanMs).toBe(3 * DAY_MS)
    expect(formatDurationMs(recurrence.spanMs)).toBe('3d')
  })

  it('formats sub-minute spans honestly and mixed spans readably', () => {
    expect(formatDurationMs(59_000)).toBe('<1m')
    expect(formatDurationMs(30 * 60_000)).toBe('30m')
    expect(formatDurationMs(2 * DAY_MS + 3 * 3_600_000 + 5 * 60_000)).toBe('2d 3h 5m')
  })
})

describe('cohort rollup is once-per-student and redaction-safe', () => {
  it('counts each student at most once per pattern and keeps deleted students counting, redacted', async () => {
    open()
    seedItems()
    process.env.ORBIT_DELETION_KEY = 'test-deletion-key'
    let t = 0
    restoreClock = pinClock(() => new Date(Date.UTC(2026, 11, 4, 12, 0, t++)))

    // Student A: three supporting runs of ERR_X — still one student on the pattern.
    const a = await seedReadyStudent('Cohort A')
    for (const [index, itemId] of ['B01', 'B02', 'B03'].entries()) {
      insertRun(await answeredReflection(a.userId, a.sessionId, itemId), {
        id: `a${index + 1}`,
        createdAt: new Date(Date.parse(T0) + index * DAY_MS).toISOString(),
        observedErr: JSON.stringify({ errId: ERR_X }),
      })
    }
    // Student B: one run of ERR_X, below the threshold — never counted.
    const b = await seedReadyStudent('Cohort B')
    insertRun(await answeredReflection(b.userId, b.sessionId, 'B01'), { id: 'b1', createdAt: T0, observedErr: JSON.stringify({ errId: ERR_X }) })
    // Student C: at threshold on a different pattern, then deleted — the
    // deleted-student row set the acceptance criterion asks for.
    const c = await seedReadyStudent('Cohort C')
    const cReflectionOne = await answeredReflection(c.userId, c.sessionId, 'B01')
    const cReflectionTwo = await answeredReflection(c.userId, c.sessionId, 'B02')
    insertRun(cReflectionOne, { id: 'c1', createdAt: T0, observedErr: JSON.stringify({ errId: ERR_Y }) })
    insertRun(cReflectionTwo, { id: 'c2', createdAt: new Date(Date.parse(T0) + DAY_MS).toISOString(), observedErr: JSON.stringify({ errId: ERR_Y }) })

    await expect(deleteAccount({ userId: c.userId })).resolves.toBeUndefined()

    const data = loadValidationData()
    const cView = data.students.find((s) => s.studentId === c.userId)!
    // Identity redacted; the read-time aggregation still counts the deleted student.
    expect(cView.alias).toBeNull()
    expect(cView.deleted).toBe(true)

    const errX = data.cohort.find((row) => row.signalId === ERR_X)!
    const errY = data.cohort.find((row) => row.signalId === ERR_Y)!
    expect(errX.studentsAtThreshold).toBe(1) // A only — B is below threshold
    expect(errY.studentsAtThreshold).toBe(1) // the deleted student, counted exactly as the inspector's read-time aggregation shows them
    // Once per student per pattern: A has three supporting runs, one count.
    expect(data.cohort.filter((row) => row.signalId === ERR_X)).toHaveLength(1)
    // The rollup admits no student content: neither aliases nor reflection text.
    const cohortJson = JSON.stringify(data.cohort)
    expect(cohortJson).not.toContain('Cohort')
    expect(cohortJson).not.toContain('reflection text')

    // The deleted student's stored content is redacted, and the dashboard's
    // judgment of them equals the same read-time aggregation the inspector shows.
    // Reflection text is nulled on deletion — the words survive only encrypted.
    const cReflection = db.select().from(reflections).all().find((r) => r.id === cReflectionOne)
    expect(cReflection?.text).toBeNull()
    expect(cReflection?.textEncrypted).toBeTruthy()
    expect(cView.patterns).toEqual(aggregatePatterns(directInputs(c.userId), 2))
    const storedEvidence = JSON.parse(getRunById('c1')!.evidenceSpans) as Array<{ quote: string }>
    expect(storedEvidence[0]!.quote).toBe(EVIDENCE_QUOTE_REDACTED)
  })
})
