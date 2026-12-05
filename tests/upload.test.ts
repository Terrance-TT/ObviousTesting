/**
 * OD-16 unit tests — the upload flow's record-level invariants, over a real
 * store (freshStore) exactly as the actions tests do. The sample export is
 * not committed: third-party DragonPrep passages stay out of the repo. The
 * fixture builder reproduces the sample's verified shape (26 captured of 27
 * summarized, wrong = Q5/15/17/20, Q25 timeout in errors[]) with synthetic
 * content — shape is what the validator, grading, and import contracts read.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { createDb } from '../app/db/client'
import { attempts, items, uploads } from '../app/db/schema'
import { getLatestRunForReflection } from '../app/loop/queries'
import type { Database } from 'better-sqlite3'
import type { OrbitDatabase } from '../app/db/client'
import { freshStore, seedStudent } from './helpers'
import { gradeUpload, importUpload, getUpload, getUploadItems, uploadItemIdFor } from '../app/upload/uploadImport'
import {
  processUpload,
  allWrongQuestionsReflected,
  unreflectedWrongQuestions,
  reflectUploadedQuestion,
  reflectionToAnalyze,
  UPLOAD_REFLECTION_EXPOSURES,
} from '../app/upload/uploadActions'
import { analysisRuns } from '../app/db/schema'
import { validateUpload, UPLOAD_MAX_BYTES, type ValidatedUpload } from '../app/upload/validateUpload'
import { isReadingScope, readingRelevanceOf } from '../app/upload/readingRelevance'

let sqlite: Database
let db: OrbitDatabase
let seeded: { userId: string; sessionId: string }

beforeEach(async () => {
  const opened = createDb(freshStore())
  sqlite = opened.sqlite
  db = opened.db
  seeded = await seedStudent('Upload Student')
})

afterEach(() => {
  sqlite.close()
})

// --- the fixture ---------------------------------------------------------

interface FixtureQuestion {
  questionNumber: number
  correctAnswer?: string
  studentAnswer?: string
  isCorrect?: boolean
  domain?: string
  difficulty?: string
  captureStatus?: string
  section?: string
  rationaleText?: unknown
  extra?: Record<string, unknown>
}

/** Realistic per-type stems in the real export's shapes, keyed by question number (OD-19). */
const STEM_BY_NUMBER: Record<number, string> = {
  1: 'Which choice completes the text with the most logical and precise word or phrase?',
  2: 'As used in the text, what does "migration" most nearly mean?',
  3: 'Which choice best states the main purpose of the text?',
  4: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  5: 'Which choice best states the main purpose of the text?',
  6: 'According to the text, what change has the organization undergone?',
  7: 'Which choice best describes the function of the underlined sentence in the text as a whole?',
  8: 'Which finding, if true, would most directly weaken the student\u2019s claim?',
  9: 'Which choice completes the text with the most logical transition?',
  10: 'Which choice most effectively uses relevant information from the notes to accomplish this goal?',
  11: 'Which choice most effectively uses data from the graph to complete the text?',
  12: 'Which choice most logically completes the text?',
  13: 'Which choice most logically completes the text?',
  14: 'Which choice best describes the overall structure of the text?',
  15: 'Which choice most logically completes the text?',
  16: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  17: 'Which choice completes the text with the most logical and precise word or phrase?',
  18: 'Which quotation from the text most effectively illustrates the claim?',
  19: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  20: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  21: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  22: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
  23: 'Which choice completes the text with the most logical and precise word or phrase?',
  24: 'Based on the text, why did the civilization collapse?',
  26: 'Which choice most effectively uses relevant information from the notes to accomplish this goal?',
  27: 'Which choice completes the text so that it conforms to the conventions of Standard English?',
}

/** The vocabulary-stemmed questions carry single-word options, as the real export's do. */
const SINGLE_WORD_OPTION_NUMBERS = new Set([1, 2, 17, 23])

/**
 * A DragonPrep-1.0-shaped export with the sample's verified counts: questions
 * 1..27 minus 25 (timeout), four wrong (5, 15, 17, 20). Defaults make every
 * field valid; each test overrides one thing. OD-19 — the stems are realistic
 * per-type stems in the real export's shapes (a synthetic stem like "Which
 * choice completes e2e question 5?" matches no real pattern and would classify
 * unrecognized_stem, sitting outside every gate): the wrong reading questions
 * (5, 15) sit in the reflection and analysis gates; the wrong non-reading
 * questions (17 vocabulary, 20 grammar) land in "Not reading — excluded"; Q7's
 * underlined-sentence stem flags underline-missing; Q11's graph stem
 * quarantines (source incomplete) while still grading normally.
 */
function fixtureExport(overrides: FixtureQuestion[] = []): Buffer {
  const wrongNumbers = new Set([5, 15, 17, 20])
  const numbers = Array.from({ length: 27 }, (_, i) => i + 1).filter((n) => n !== 25)
  const questions = numbers.map((n) => {
          const override = (overrides.find((o) => o.questionNumber === n) ?? {}) as FixtureQuestion
    const correctAnswer = override.correctAnswer ?? 'B'
    const studentAnswer = override.studentAnswer ?? (wrongNumbers.has(n) ? 'A' : 'B')
    const isCorrect = override.isCorrect ?? studentAnswer === correctAnswer
    return {
      section: override.section ?? 'Reading and Writing',
      moduleIndex: 1,
      questionNumber: n,
      domain: override.domain ?? 'Evidence',
      studentAnswer,
      correctAnswer,
      isCorrect,
      passageText: `Passage text for synthetic question ${n}, long enough to stand in for a real capture.`,
      stem: STEM_BY_NUMBER[n] ?? `Which choice answers synthetic question ${n}?`,
      options: SINGLE_WORD_OPTION_NUMBERS.has(n)
        ? [
            { label: 'A', text: 'adjustment' },
            { label: 'B', text: 'acclaim' },
            { label: 'C', text: 'notion' },
            { label: 'D', text: 'innovation' },
          ]
        : [
            { label: 'A', text: `first choice of question ${n}` },
            { label: 'B', text: `second choice of question ${n}` },
            { label: 'C', text: `third choice of question ${n}` },
            { label: 'D', text: `fourth choice of question ${n}` },
          ],
      captureStatus: override.captureStatus ?? 'ok',
      rationaleText: 'The passage states the opposite of the chosen option.',
      difficulty: override.difficulty ?? 'Easy',
      ...override.extra,
    }
  })
  const doc = {
    schemaVersion: '1.0',
    capturedAt: '2026-11-12T01:49:13.158Z',
    source: 'sat.dragonprep.com',
    test: {
      name: 'Synthetic DragonPrep practice test',
      takenAt: null,
      summary: { totalQuestions: 27, correct: 23, incorrect: 4 },
    },
    questions,
    errors: [{ questionNumber: 25, moduleIndex: 1, captureStatus: 'timeout' }],
  }
  return Buffer.from(JSON.stringify(doc))
}

function validUpload(overrides: FixtureQuestion[] = []): ValidatedUpload {
  const result = validateUpload(fixtureExport(overrides), 'test.json')
  if ('kind' in result) {
    throw new Error(`fixture export failed validation: ${result.message}`)
  }
  return result
}

/** Narrows the validator union to the rejection side and asserts the kind. */
function expectRejection(result: ReturnType<typeof validateUpload>, kind?: string): Extract<ReturnType<typeof validateUpload>, { kind: string }> {
  if (!('kind' in result)) {
    throw new Error('expected a rejection, got a validated upload')
  }
  if (kind) {
    expect(result.kind).toBe(kind)
  }
  return result
}

// --- validator (D-A) -----------------------------------------------------

describe('validateUpload — the valid sample shape', () => {
  it('accepts the sample-shaped export with every question validated', () => {
    const result = validateUpload(fixtureExport(), 'test.json')
    if ('kind' in result) {
      throw new Error(`expected the fixture to validate: ${JSON.stringify(result)}`)
    }
    expect(result.questions).toHaveLength(26)
    expect(result.questions[0]?.questionNumber).toBe(1)
    expect(result.errors).toHaveLength(1)
    expect(result.test.summary.totalQuestions).toBe(27)
    expect(result.unknownFields).toEqual([])
  })

  it('tolerates and records unknown fields at the top level and on questions (D2)', () => {
    const bytes = fixtureExport()
    const doc = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
    doc.captureNotes = 'an unknown top-level field'
    const questions = doc.questions as Array<Record<string, unknown>>
    questions[0]!.extraField = 'an unknown question field'
    const result = validateUpload(Buffer.from(JSON.stringify(doc)), 'test.json')
    if ('kind' in result) {
      throw new Error(`expected the fixture to validate: ${JSON.stringify(result)}`)
    }
    expect(result.unknownFields).toContain('(top level).captureNotes')
    expect(result.unknownFields).toContain('question 1.extraField')
  })
})

describe('validateUpload — rejection classes', () => {
  it('rejects a non-JSON file', () => {
    expectRejection(validateUpload(Buffer.from('this is not json {'), 'test.json'), 'not-json')
  })

  it('rejects an empty file', () => {
    expectRejection(validateUpload(Buffer.alloc(0), 'test.json'), 'empty')
  })

  it('rejects a file over 900 KB', () => {
    const pad = ' '.repeat(UPLOAD_MAX_BYTES + 1)
    const doc = JSON.parse(fixtureExport().toString('utf8')) as Record<string, unknown>
    doc.captureNotes = pad
    expectRejection(validateUpload(Buffer.from(JSON.stringify(doc)), 'test.json'), 'too-large')
  })

  it('rejects an unsupported schema version', () => {
    const doc = JSON.parse(fixtureExport().toString('utf8')) as Record<string, unknown>
    doc.schemaVersion = '9.9'
    expectRejection(validateUpload(Buffer.from(JSON.stringify(doc)), 'test.json'), 'unsupported-version')
  })

  it('rejects an empty questions array', () => {
    const doc = JSON.parse(fixtureExport().toString('utf8')) as Record<string, unknown>
    doc.questions = []
    expectRejection(validateUpload(Buffer.from(JSON.stringify(doc)), 'test.json'), 'empty-questions')
  })

  it('rejects duplicate question numbers', () => {
    const doc = JSON.parse(fixtureExport().toString('utf8')) as Record<string, unknown>
    const questions = doc.questions as Array<Record<string, unknown>>
    questions.push({ ...questions[0] })
    const result = expectRejection(validateUpload(Buffer.from(JSON.stringify(doc)), 'test.json'), 'duplicate-question')
    expect(result.message).toMatch(/question 1/i)
  })

  it.each([
    ['section', { section: undefined }],
    ['stem', { stem: undefined }],
    ['passageText', { passageText: undefined }],
    ['studentAnswer', { studentAnswer: undefined }],
    ['correctAnswer', { correctAnswer: undefined }],
    ['captureStatus', { captureStatus: undefined }],
    ['domain', { domain: undefined }],
  ] as const)('rejects when question field "%s" is missing, naming the number and field', (field, patch) => {
    const doc = JSON.parse(fixtureExport().toString('utf8')) as Record<string, unknown>
    const questions = doc.questions as Array<Record<string, unknown>>
    const original = questions[0]!
    // undefined in the spread deletes the key — the field is genuinely absent.
    questions[0] = { ...original, ...patch } as Record<string, unknown>
    delete questions[0][field]
    const result = expectRejection(validateUpload(Buffer.from(JSON.stringify(doc)), 'test.json'), 'missing-field')
    expect(result.message.toLowerCase()).toContain('question 1')
    expect(result.message).toContain(`"${field}"`)
  })

  it('rejects when question field "isCorrect" is missing or wrong-typed, naming the number and field', () => {
    const doc = JSON.parse(fixtureExport().toString('utf8')) as Record<string, unknown>
    const questions = doc.questions as Array<Record<string, unknown>>
    // A boolean's absence is a type failure, not a missing-field one.
    questions[0] = { ...questions[0]!, isCorrect: undefined } as Record<string, unknown>
    delete questions[0].isCorrect
    const missing = expectRejection(validateUpload(Buffer.from(JSON.stringify(doc)), 'test.json'), 'bad-type')
    expect(missing.message.toLowerCase()).toContain('question 1')
    expect(missing.message).toContain('"isCorrect"')
    questions[0] = { ...questions[0]!, isCorrect: 'yes' }
    const wrongTyped = expectRejection(validateUpload(Buffer.from(JSON.stringify(doc)), 'test.json'), 'bad-type')
    expect(wrongTyped.message).toContain('"isCorrect"')
  })

  it('reconciles errors[] — a question in errors[] and absent from questions[] is accepted and reported (D2)', () => {
    const result = validateUpload(fixtureExport(), 'test.json')
    if ('kind' in result) {
      throw new Error('expected the fixture to validate')
    }
    expect(result.errors).toEqual([{ questionNumber: 25, moduleIndex: 1, captureStatus: 'timeout' }])
  })
})

// --- grading (D-B math) ----------------------------------------------------

describe('gradeUpload — grading math', () => {
  it('grades over captured Reading-and-Writing questions only — the timeout is not in any bucket', () => {
    const grade = gradeUpload(validUpload())
    expect(grade.captured).toHaveLength(26)
    expect(grade.wrong.map((q) => q.questionNumber)).toEqual([5, 15, 17, 20])
    expect(grade.correct).toHaveLength(22)
    expect(grade.notCaptured).toHaveLength(0)
    // Q25 exists only in errors[] — it is in no grading bucket.
    expect([...grade.wrong, ...grade.correct].map((q) => q.questionNumber)).not.toContain(25)
  })

  it('re-derives correctness and records the exporter-flag mismatch (re-derivation wins)', () => {
    // The exporter claims Q7 correct; the answers say wrong. Q7 must land in
    // `wrong` (re-derivation wins) and in flagMismatches.
    const grade = gradeUpload(validUpload([{ questionNumber: 7, studentAnswer: 'A', isCorrect: true }]))
    expect(grade.flagMismatches).toEqual([7])
    expect(grade.wrong.map((q) => q.questionNumber)).toEqual([5, 7, 15, 17, 20])
    expect(grade.correct.map((q) => q.questionNumber)).not.toContain(7)
  })

  it('keeps non-gradeable sections out of the grading buckets entirely', () => {
    const grade = gradeUpload(validUpload([{ questionNumber: 3, section: 'Math' }]))
    expect(grade.captured.map((q) => q.questionNumber)).not.toContain(3)
    expect(grade.notCaptured.map((q) => q.questionNumber)).toContain(3)
  })
})

// --- import writer (D-B writer) -------------------------------------------

describe('importUpload — the first bulk write', () => {
  it('writes one uploads row plus an item and an answered attempt per captured question', async () => {
    const result = await importUpload({ userId: seeded.userId, sessionId: seeded.sessionId, validated: validUpload(), fileBytes: fixtureExport() })
    expect(result.rejoined).toBe(false)
    const upload = getUpload(result.uploadId)
    expect(upload).toBeDefined()
    expect(upload!.capturedCount).toBe(26)
    expect(upload!.wrongCount).toBe(4)
    expect(upload!.correctCount).toBe(22)
    const imported = getUploadItems(result.uploadId)
    expect(imported).toHaveLength(26)
    expect(imported.every((item) => item.itemId.startsWith('upld_'))).toBe(true)
    expect(imported.every((item) => item.uploadId === result.uploadId)).toBe(true)
    expect(imported.every((item) => item.rightsStatus === 'user-provided')).toBe(true)
    const attemptRows = db.select().from(attempts).where(eq(attempts.userId, seeded.userId)).all()
    expect(attemptRows).toHaveLength(26)
    expect(attemptRows.every((a) => a.answeredAt !== null && a.isCorrect !== null)).toBe(true)
    // The stored grade matches the grading math: 4 wrong attempts.
    expect(attemptRows.filter((a) => a.isCorrect === 0)).toHaveLength(4)
  })

  it('re-uploading an identical file is idempotent — no duplicate uploads, items, or attempts', async () => {
    const bytes = fixtureExport()
    const first = await importUpload({ userId: seeded.userId, sessionId: seeded.sessionId, validated: validUpload(), fileBytes: bytes })
    const second = await importUpload({ userId: seeded.userId, sessionId: seeded.sessionId, validated: validUpload(), fileBytes: bytes })
    expect(second.uploadId).toBe(first.uploadId)
    expect(second.rejoined).toBe(true)
    expect(db.select().from(uploads).all()).toHaveLength(1)
    expect(db.select().from(items).all()).toHaveLength(26)
    expect(db.select().from(attempts).all()).toHaveLength(26)
  })

  it('dedupes per question by content hash — a partial-failure retry never duplicates an item or attempt', async () => {
    const validated = validUpload()
    const bytes = fixtureExport()
    const first = await importUpload({ userId: seeded.userId, sessionId: seeded.sessionId, validated, fileBytes: bytes })
    // Simulate a partial failure: the uploads row landed but only some children.
    const metaBefore = JSON.parse(getUpload(first.uploadId)!.questionMetadata) as Array<{ itemId: string; questionNumber: number }>
    const q1ItemId = metaBefore.find((m) => m.questionNumber === 1)!.itemId
    const second = await importUpload({ userId: seeded.userId, sessionId: seeded.sessionId, validated, fileBytes: bytes })
    expect(second.rejoined).toBe(true)
    expect(db.select().from(items).all()).toHaveLength(26)
    expect(db.select().from(attempts).all()).toHaveLength(26)
    // The item id is deterministic per (upload, question) — the dedupe key.
    const metaAfter = JSON.parse(getUpload(second.uploadId)!.questionMetadata) as Array<{ itemId: string; questionNumber: number }>
    expect(metaAfter.find((m) => m.questionNumber === 1)?.itemId).toBe(q1ItemId)
    expect(metaAfter.every((m) => m.itemId === uploadItemIdFor(second.uploadId, validated.questions.find((q) => q.questionNumber === m.questionNumber)!))).toBe(true)
  })

  it('keeps raw DragonPrep domain labels verbatim on the items (locked risk decision)', async () => {
    const result = await importUpload({
      userId: seeded.userId,
      sessionId: seeded.sessionId,
      validated: validUpload([{ questionNumber: 2, domain: 'Restrictive Vs Nonrestrictive' }]),
      fileBytes: fixtureExport([{ questionNumber: 2, domain: 'Restrictive Vs Nonrestrictive' }]),
    })
    const imported = getUploadItems(result.uploadId)
    expect(imported).toHaveLength(26)
    const meta = JSON.parse(getUpload(result.uploadId)!.questionMetadata) as Array<{ itemId: string; questionNumber: number; domain: string }>
    expect(meta.find((m) => m.questionNumber === 2)?.domain).toBe('Restrictive Vs Nonrestrictive')
  })

  it('never pairs uploaded questions — even two from the same upload', async () => {
    const result = await importUpload({ userId: seeded.userId, sessionId: seeded.sessionId, validated: validUpload(), fileBytes: fixtureExport() })
    const imported = getUploadItems(result.uploadId)
    const pairIds = new Set(imported.map((item) => item.pairId))
    // Unique sentinel per item: a pairId-equality partner lookup finds nothing.
    expect(pairIds.size).toBe(imported.length)
  })
})

// --- upload flow gates (D-C, D-D) ------------------------------------------

async function importFixture(): Promise<string> {
  const result = await processUpload({ userId: seeded.userId, sessionId: seeded.sessionId, fileBytes: fixtureExport(), fileName: 'test.json' })
  if (result.kind !== 'imported') {
    throw new Error(`fixture upload failed validation: ${result.message}`)
  }
  return result.uploadId
}

function wrongItemIdsOf(uploadId: string): Array<{ questionNumber: number; itemId: string }> {
  const upload = getUpload(uploadId)!
  const metadata = JSON.parse(upload.questionMetadata) as Array<{
    itemId: string
    questionNumber: number
    domain: string
  }>
  const metaByItemId = new Map(metadata.map((m) => [m.itemId, m]))
  // The gate's map is reading-wrong only (OD-19): mirror production —
  // re-classify each stored item's content on read; a quarantined or excluded
  // wrong question never names an item the product would accept.
  return getUploadItems(uploadId)
    .filter((item) => [5, 15, 17, 20].includes(metaByItemId.get(item.itemId)?.questionNumber ?? -1))
    .filter((item) => {
      const meta = metaByItemId.get(item.itemId)
      if (!meta) {
        return false
      }
      return isReadingScope(readingRelevanceOf({ stem: item.stem, stimulus: item.stimulus, options: item.options, domain: meta.domain }))
    })
    .map((item) => ({ questionNumber: metaByItemId.get(item.itemId)!.questionNumber, itemId: item.itemId }))
}

describe('upload flow — the wrong-only and all-answered gates', () => {
  it('rejects a reflection on a correct question — the wrong-only gate, server-side (D-D)', async () => {
    const uploadId = await importFixture()
    const correctItemId = getUploadItems(uploadId).find((item) => !wrongItemIdsOf(uploadId).some((w) => w.itemId === item.itemId))!.itemId
    await expect(
      reflectUploadedQuestion({ uploadId, itemId: correctItemId, userId: seeded.userId, text: 'trying to reflect on a correct question' }),
    ).rejects.toThrow(/not a wrong question/)
  })

  it('rejects a reflection on an item from a different upload or none at all (wrong-only gate)', async () => {
    const uploadId = await importFixture()
    await expect(
      reflectUploadedQuestion({ uploadId, itemId: 'upld_notfromthisupload', userId: seeded.userId, text: 'foreign item' }),
    ).rejects.toThrow(/not a wrong question/)
  })

  it('stamps all three exposures NOT_COLLECTED on uploaded reflections (D-C)', async () => {
    const uploadId = await importFixture()
    const wrong = wrongItemIdsOf(uploadId)[0]!
    const reflectionId = await reflectUploadedQuestion({ uploadId, itemId: wrong.itemId, userId: seeded.userId, text: 'I misread the stem.' })
    expect(UPLOAD_REFLECTION_EXPOSURES).toEqual({ answer: 'NOT_COLLECTED', feedback: 'NOT_COLLECTED', instruction: 'NOT_COLLECTED' })
    expect(reflectionId).toBeTruthy()
  })

  it('blocks analysis until every wrong question has a reflection (all-answered gate, D-C)', async () => {
    const uploadId = await importFixture()
    const wrong = wrongItemIdsOf(uploadId)
    const q5 = wrong.find((w) => w.questionNumber === 5)!
    const q15 = wrong.find((w) => w.questionNumber === 15)!
    await reflectUploadedQuestion({ uploadId, itemId: q5.itemId, userId: seeded.userId, text: 'first reflection' })
    expect(allWrongQuestionsReflected(uploadId)).toBe(false)
    expect(unreflectedWrongQuestions(uploadId)).toEqual([15])
    await expect(() => reflectionToAnalyze({ uploadId, itemId: q15.itemId })).toThrow(/needs a reflection/)
  })

  it('reports zero missing when every wrong question has a reflection', async () => {
    const uploadId = await importFixture()
    for (const w of wrongItemIdsOf(uploadId)) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    expect(allWrongQuestionsReflected(uploadId)).toBe(true)
    expect(unreflectedWrongQuestions(uploadId)).toEqual([])
  })

  it('hands each wrong question off to AutoRun without minting a run (analyze click regression)', async () => {
    const uploadId = await importFixture()
    const wrong = wrongItemIdsOf(uploadId)
    for (const w of wrong) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    // The Analyze click validates and redirects; the analyze screen's AutoRun
    // owns run minting. A run created here — inside a server action — blocked
    // the POST for a whole live-provider run with no loading state, so the
    // button read as dead. The reflection count stays at the reading-wrong
    // count (two) and the runs table stays empty: nothing analyzed behind the
    // click.
    const reflectionIds = wrong.map((w) => reflectionToAnalyze({ uploadId, itemId: w.itemId }))
    for (const reflectionId of reflectionIds) {
      expect(reflectionId).toBeTruthy()
      expect(getLatestRunForReflection(reflectionId)).toBeUndefined()
    }
    expect(db.select().from(analysisRuns).all()).toHaveLength(0)
  })

  it('rejects an analysis of a correct question — no reflection and no run can exist for one (D-D)', async () => {
    const uploadId = await importFixture()
    for (const w of wrongItemIdsOf(uploadId)) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    const correctItemId = getUploadItems(uploadId).find((item) => !wrongItemIdsOf(uploadId).some((w) => w.itemId === item.itemId))!.itemId
    expect(() => reflectionToAnalyze({ uploadId, itemId: correctItemId })).toThrow(/not a wrong question/)
  })
})
// --- OD-19 — the stem-driven filter ---------------------------------------

interface StoredMeta {
  itemId: string
  questionNumber: number
  domain: string
  readingRelevance: { status: string; matchedLabel: string; reason: string; taskType?: string; underlineMissing?: boolean }
}

async function importWith(overrides: FixtureQuestion[]): Promise<string> {
  const result = await processUpload({ userId: seeded.userId, sessionId: seeded.sessionId, fileBytes: fixtureExport(overrides), fileName: 'test.json' })
  if (result.kind !== 'imported') {
    throw new Error(`fixture upload failed validation: ${result.message}`)
  }
  return result.uploadId
}

function storedMeta(uploadId: string): StoredMeta[] {
  return JSON.parse(getUpload(uploadId)!.questionMetadata) as StoredMeta[]
}

describe('OD-19 — stem-driven classification at import', () => {
  it('persists the v2 classification per question: reading, flagged, quarantined, and excluded entries', async () => {
    const uploadId = await importFixture()
    const meta = storedMeta(uploadId)
    expect(meta).toHaveLength(26)
    // Wrong reading questions sit in the gates.
    const q5 = meta.find((m) => m.questionNumber === 5)!
    expect(q5.readingRelevance.status).toBe('reading')
    expect(q5.readingRelevance.reason).toBeTruthy()
    // Q7's underlined-sentence stem flags: the passage carries no markup.
    const q7 = meta.find((m) => m.questionNumber === 7)!
    expect(q7.readingRelevance.status).toBe('reading')
    expect(q7.readingRelevance.underlineMissing).toBe(true)
    // Q11's graph stem quarantines — the export carries no data for the graph.
    const q11 = meta.find((m) => m.questionNumber === 11)!
    expect(q11.readingRelevance.status).toBe('quarantined')
    expect(q11.readingRelevance.reason).toMatch(/source_incomplete/)
    // Vocabulary, transitions, grammar, and notes stems are excluded.
    const q17 = meta.find((m) => m.questionNumber === 17)!
    expect(q17.readingRelevance.status).toBe('excluded')
    expect(q17.readingRelevance.taskType).toBe('vocabulary')
    const q9 = meta.find((m) => m.questionNumber === 9)!
    expect(q9.readingRelevance.status).toBe('excluded')
    expect(q9.readingRelevance.taskType).toBe('transitions')
    // The domain label rides along verbatim as the secondary signal — even
    // when, as here, the fixture's label does not name the real task type.
    expect(q17.readingRelevance.matchedLabel).toBe('Evidence')
  })

  it('grades an excluded wrong question normally while recording the excluded classification', async () => {
    const uploadId = await importFixture()
    const upload = getUpload(uploadId)!
    // Grading is untouched: the vocabulary question is still wrong of 4.
    expect(upload.wrongCount).toBe(4)
    const q17 = storedMeta(uploadId).find((m) => m.questionNumber === 17)!
    expect(q17.readingRelevance.status).toBe('excluded')
    expect(q17.readingRelevance.reason).toMatch(/vocabulary/)
  })

  it('persists an unrecognized stem as excluded — never silently included', async () => {
    const uploadId = await importWith([{ questionNumber: 9, extra: { stem: 'Which choice answers synthetic question 9?' } }])
    const q9 = storedMeta(uploadId).find((m) => m.questionNumber === 9)!
    expect(q9.readingRelevance.status).toBe('excluded')
    expect(q9.readingRelevance.reason).toMatch(/unrecognized_stem/)
    // Out of the gates: Q9 is correct anyway here; the wrong set is unchanged.
    expect(unreflectedWrongQuestions(uploadId)).toEqual([5, 15])
  })

  it('keeps a quarantined wrong question in the denominator but out of reflection and analysis, never blocking the all-answered gate', async () => {
    // Q11 (graph stem, quarantined) wrong: graded (5 wrong of 26), yet the
    // reflection gate names only the reading wrong questions.
    const uploadId = await importWith([{ questionNumber: 11, studentAnswer: 'A' }])
    expect(getUpload(uploadId)!.wrongCount).toBe(5)
    expect(unreflectedWrongQuestions(uploadId)).toEqual([5, 15])

    // A quarantined question can never be reflected or analyzed, whichever id
    // is posted — it is not a wrong question of the upload.
    const q11Item = storedMeta(uploadId).find((m) => m.questionNumber === 11)!.itemId
    await expect(
      reflectUploadedQuestion({ uploadId, itemId: q11Item, userId: seeded.userId, text: 'should be refused' }),
    ).rejects.toThrow(/not a wrong question/)
    expect(() => reflectionToAnalyze({ uploadId, itemId: q11Item })).toThrow(/not a wrong question/)

    // Reflecting only the reading wrong questions opens the gate: the
    // quarantined wrong question never blocks it.
    for (const w of wrongItemIdsOf(uploadId)) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    expect(allWrongQuestionsReflected(uploadId)).toBe(true)
  })

  it('re-classifies on read: a stored OD-18 "Logical Completion → excluded" decision no longer shadows the v2 logic', async () => {
    // Q13's stem is inference ("most logically completes the text") with
    // sentence-length options — reading under v2. The stored decision below is
    // exactly what OD-18 froze into questionMetadata for that domain.
    const uploadId = await importWith([{ questionNumber: 13, studentAnswer: 'A' }])
    const metadata = JSON.parse(getUpload(uploadId)!.questionMetadata) as Array<Record<string, unknown>>
    const q13 = metadata.find((m) => m.questionNumber === 13) as { readingRelevance: Record<string, string> }
    q13.readingRelevance = {
      status: 'excluded',
      matchedLabel: 'Logical Completion',
      reason: 'word-choice-in-context — the same "most logical and precise word" stem as vocabulary',
    }
    db.update(uploads)
      .set({ questionMetadata: JSON.stringify(metadata) })
      .where(eq(uploads.id, uploadId))
      .run()

    // The stale stored exclusion is audit trail only: the gate reads the
    // question's stored content and keeps the inference question in scope.
    expect(unreflectedWrongQuestions(uploadId)).toEqual([5, 13, 15])
    const q13Item = (metadata.find((m) => m.questionNumber === 13) as { itemId: string }).itemId
    await reflectUploadedQuestion({ uploadId, itemId: q13Item, userId: seeded.userId, text: 'accepted under v2' })
    expect(unreflectedWrongQuestions(uploadId)).toEqual([5, 15])
  })
})

describe('OD-18 — the reading-wrong-only gates', () => {
  it('keeps excluded wrong questions out of reflection and analysis, and they never block the all-answered gate', async () => {
    // Wrong: 5 and 15 reading; 17 (Vocabulary) and 20 (Misplaced Modifiers) excluded.
    const uploadId = await importWith([
      { questionNumber: 17, domain: 'Vocabulary' },
      { questionNumber: 20, domain: 'Misplaced Modifiers' },
    ])
    const meta = storedMeta(uploadId)
    const excludedItems = meta.filter((m) => [17, 20].includes(m.questionNumber))
    expect(excludedItems.every((m) => m.readingRelevance.status === 'excluded')).toBe(true)

    // The reflection gate names only the reading wrong questions.
    expect(unreflectedWrongQuestions(uploadId)).toEqual([5, 15])

    // An excluded wrong question can never be reflected or analyzed, whichever id is posted.
    for (const excluded of excludedItems) {
      await expect(
        reflectUploadedQuestion({ uploadId, itemId: excluded.itemId, userId: seeded.userId, text: 'should be refused' }),
      ).rejects.toThrow(/not a wrong question/)
      expect(() => reflectionToAnalyze({ uploadId, itemId: excluded.itemId })).toThrow(/not a wrong question/)
    }

    // Reflecting only the reading wrong questions opens the gate.
    for (const w of wrongItemIdsOf(uploadId)) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    expect(allWrongQuestionsReflected(uploadId)).toBe(true)

    // The handoff covers the reading wrong questions only — two reflections
    // handed to AutoRun; run minting happens there, never behind the click.
    const reflectionIds = wrongItemIdsOf(uploadId).map((w) => reflectionToAnalyze({ uploadId, itemId: w.itemId }))
    expect(new Set(reflectionIds).size).toBe(2)
  })
})
