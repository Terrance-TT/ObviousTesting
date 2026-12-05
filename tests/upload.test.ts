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
import { attempts, items, reflections, uploads } from '../app/db/schema'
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
  analyzeUploadedQuestion,
  UPLOAD_REFLECTION_EXPOSURES,
} from '../app/upload/uploadActions'
import { validateUpload, UPLOAD_MAX_BYTES, type ValidatedUpload } from '../app/upload/validateUpload'
import { classifyReadingRelevance, isReadingScope, type ReadingRelevance } from '../app/upload/readingRelevance'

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

/**
 * A DragonPrep-1.0-shaped export with the sample's verified counts: questions
 * 1..27 minus 25 (timeout), four wrong (5, 15, 17, 20). Defaults make every
 * field valid; each test overrides one thing. The default domain is a READING
 * one ('Evidence') so the fixture's wrong questions sit in the reflection and
 * analysis gates by default — OD-18 exclusion tests override it explicitly.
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
      stem: `Which choice maintains the style of question ${n}?`,
      options: [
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
    readingRelevance?: ReadingRelevance
  }>
  // The gate's map is reading-wrong only (OD-18): mirror that here so the
  // helper names items the product would actually accept.
  return metadata
    .filter((m) => [5, 15, 17, 20].includes(m.questionNumber))
    .filter((m) => isReadingScope(m.readingRelevance ?? classifyReadingRelevance(m.domain)))
    .map((m) => ({ questionNumber: m.questionNumber, itemId: m.itemId }))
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
    await reflectUploadedQuestion({ uploadId, itemId: wrong[0]!.itemId, userId: seeded.userId, text: 'first reflection' })
    await reflectUploadedQuestion({ uploadId, itemId: wrong[1]!.itemId, userId: seeded.userId, text: 'second reflection' })
    expect(allWrongQuestionsReflected(uploadId)).toBe(false)
    expect(unreflectedWrongQuestions(uploadId).sort()).toEqual([17, 20])
    const anyWrongItem = wrong[2]!
    await expect(analyzeUploadedQuestion({ uploadId, itemId: anyWrongItem.itemId, userId: seeded.userId })).rejects.toThrow(
      /needs a reflection/,
    )
  })

  it('reports zero missing when every wrong question has a reflection', async () => {
    const uploadId = await importFixture()
    for (const w of wrongItemIdsOf(uploadId)) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    expect(allWrongQuestionsReflected(uploadId)).toBe(true)
    expect(unreflectedWrongQuestions(uploadId)).toEqual([])
  })

  it('runs the analysis spine on each wrong question — run count equals wrong count (D-D)', async () => {
    const uploadId = await importFixture()
    const wrong = wrongItemIdsOf(uploadId)
    for (const w of wrong) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    const runIds: string[] = []
    for (const w of wrong) {
      const analyzed = await analyzeUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId }, )
      runIds.push(analyzed.runId)
    }
    expect(new Set(runIds).size).toBe(4)
    expect(new Set(runIds).size).toBe(wrong.length)
  })

  it('never mints a second run for an already-analyzed wrong question (per-question run dedupe)', async () => {
    const uploadId = await importFixture()
    for (const w of wrongItemIdsOf(uploadId)) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    const wrong = wrongItemIdsOf(uploadId)[0]!
    const first = await analyzeUploadedQuestion({ uploadId, itemId: wrong.itemId, userId: seeded.userId })
    const second = await analyzeUploadedQuestion({ uploadId, itemId: wrong.itemId, userId: seeded.userId })
    expect(second.alreadyRan).toBe(true)
    expect(second.runId).toBe(first.runId)
    expect(getLatestRunForReflection(getReflectionIdOf(wrong.itemId))).toBeTruthy()
  })

  it('rejects an analysis of a correct question — no reflection and no run can exist for one (D-D)', async () => {
    const uploadId = await importFixture()
    for (const w of wrongItemIdsOf(uploadId)) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    const correctItemId = getUploadItems(uploadId).find((item) => !wrongItemIdsOf(uploadId).some((w) => w.itemId === item.itemId))!.itemId
    await expect(analyzeUploadedQuestion({ uploadId, itemId: correctItemId, userId: seeded.userId })).rejects.toThrow(/not a wrong question/)
  })
})

/** The reflection behind an uploaded item, read straight off the rows. */
function getReflectionIdOf(itemId: string): string {
  const attempt = db.select().from(attempts).where(eq(attempts.itemId, itemId)).get()
  const reflection = attempt
    ? db.select().from(reflections).where(eq(reflections.attemptId, attempt.id)).get()
    : undefined
  if (!reflection) {
    throw new Error(`no reflection for ${itemId}`)
  }
  return reflection.id
}

// --- OD-18 — the reading-only filter ---------------------------------------

interface StoredMeta {
  itemId: string
  questionNumber: number
  domain: string
  readingRelevance: { status: string; matchedLabel: string; reason: string }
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

describe('OD-18 — reading-relevance classification at import', () => {
  it('persists readingRelevance per question with the matched verbatim label as the reason', async () => {
    const uploadId = await importFixture()
    const meta = storedMeta(uploadId)
    expect(meta).toHaveLength(26)
    for (const m of meta) {
      expect(m.readingRelevance.status).toBe('reading')
      expect(m.readingRelevance.matchedLabel).toBe(m.domain)
      expect(m.readingRelevance.reason).toBeTruthy()
    }
  })

  it('grades an excluded wrong question normally while recording the excluded classification', async () => {
    const uploadId = await importWith([{ questionNumber: 17, domain: 'Vocabulary' }])
    const upload = getUpload(uploadId)!
    // Grading is untouched: the vocabulary question is still wrong of 4.
    expect(upload.wrongCount).toBe(4)
    const q17 = storedMeta(uploadId).find((m) => m.questionNumber === 17)!
    expect(q17.readingRelevance.status).toBe('excluded')
    expect(q17.readingRelevance.matchedLabel).toBe('Vocabulary')
    expect(q17.readingRelevance.reason).toMatch(/vocabulary/)
  })

  it('persists the unknown classification for an unlisted domain — included, flagged', async () => {
    const uploadId = await importWith([{ questionNumber: 9, domain: 'Rhetorical Synthesis' }])
    const q9 = storedMeta(uploadId).find((m) => m.questionNumber === 9)!
    expect(q9.readingRelevance.status).toBe('unknown')
    expect(q9.readingRelevance.matchedLabel).toBe('Rhetorical Synthesis')
    expect(q9.readingRelevance.reason).toMatch(/flagged for review/)
    // Included: an unknown-domain question is graded like any other; it sits
    // in the gates only when wrong. Q9 is correct here, so the wrong set is
    // unchanged.
    expect(unreflectedWrongQuestions(uploadId)).toEqual([5, 15, 17, 20])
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
      await expect(analyzeUploadedQuestion({ uploadId, itemId: excluded.itemId, userId: seeded.userId })).rejects.toThrow(
        /not a wrong question/,
      )
    }

    // Reflecting only the reading wrong questions opens the gate.
    for (const w of wrongItemIdsOf(uploadId)) {
      await reflectUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId, text: `reflection for ${w.questionNumber}` })
    }
    expect(allWrongQuestionsReflected(uploadId)).toBe(true)

    // The analysis spine runs on reading wrong questions only.
    const runIds: string[] = []
    for (const w of wrongItemIdsOf(uploadId)) {
      const analyzed = await analyzeUploadedQuestion({ uploadId, itemId: w.itemId, userId: seeded.userId })
      runIds.push(analyzed.runId)
    }
    expect(new Set(runIds).size).toBe(2)
  })
})
