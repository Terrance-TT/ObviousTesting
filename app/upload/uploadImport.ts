/**
 * OD-16 — grading and the import writer for one uploaded test export.
 *
 * Grading is pure: re-derived correctness (studentAnswer vs correctAnswer,
 * letters) wins over the exporter's isCorrect flag on disagreement, and the
 * mismatch is recorded on the upload row. The denominator is captured ok
 * Reading-and-Writing questions only — the summary-vs-captured gap (sample:
 * 27 summary, 26 captured, 1 timeout in errors[]) is accepted and shown, never
 * rejected (D2).
 *
 * The import writer is the codebase's first bulk write (items + attempts, per
 * captured question). There is no transaction precedent in this codebase; the
 * idempotency follows the one-complete-run pattern instead: a unique index is
 * the dedupe (uploads_one_per_student_content on user + content hash), and a
 * losing duplicate rejoin is keyed lookups, not a second copy of the test.
 */
import { createHash } from 'node:crypto'
import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import { forbidClientTimestamps } from '../actions/validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { attempts, items, uploads, type ItemRow, type UploadRow } from '../db/schema'
import { classifyReadingRelevance } from './readingRelevance'
import { GRADEABLE_SECTION, type UploadQuestion, type ValidatedUpload } from './validateUpload'

export type { UploadRejection } from './validateUpload'

/** The rights status uploaded content carries — the honest one for student-supplied files (D3). */
export const UPLOAD_RIGHTS_STATUS = 'user-provided'

/** The namespace prefix that keeps uploaded item ids out of the release id space (D3). */
export const UPLOAD_ITEM_ID_PREFIX = 'upld_'

const UPLOAD_PROVENANCE = 'Imported from a student-uploaded DragonPrep test export; not part of a validated taxonomy release.'
const UPLOAD_CODING_VERSION = 'upload-1.0'
const UPLOAD_RELEASE_VERSION = 'upload-1.0'
const UPLOAD_ITEM_VERSION = '1.0'
/** NOT NULL provenance columns with no upload-time meaning carry namespaced sentinels, never fabrications (D3). */
const UPLOAD_SENTINEL_PAIR = 'upld-unpaired'

export interface UploadGrade {
  /** Captured ok Reading-and-Writing questions — the graded denominator. */
  captured: UploadQuestion[]
  wrong: UploadQuestion[]
  correct: UploadQuestion[]
  /** Questions in the export held in a non-ok capture state (shown, not graded). */
  notCaptured: UploadQuestion[]
  /** Question numbers where the exporter's flag disagrees with the re-derived grade. */
  flagMismatches: number[]
}

/** Pure grading math: re-derived correctness wins; captured-only denominator. */
export function gradeUpload(upload: ValidatedUpload): UploadGrade {
  const captured = upload.questions.filter((q) => q.captureStatus === 'ok' && q.section === GRADEABLE_SECTION)
  const notCaptured = upload.questions.filter((q) => q.captureStatus !== 'ok' || q.section !== GRADEABLE_SECTION)
  const wrong: UploadQuestion[] = []
  const correct: UploadQuestion[] = []
  const flagMismatches: number[] = []
  for (const question of captured) {
    const reDerived = question.studentAnswer === question.correctAnswer
    if (reDerived !== question.isCorrect) {
      flagMismatches.push(question.questionNumber)
    }
    ;(reDerived ? correct : wrong).push(question)
  }
  return { captured, wrong, correct, notCaptured, flagMismatches }
}

export interface ImportUploadInput {
  userId: string
  sessionId: string
  validated: ValidatedUpload
  /** The exact uploaded bytes — hashed for the re-upload dedupe key. */
  fileBytes: Buffer
}

export interface ImportUploadResult {
  uploadId: string
  /** True when this call rejoined an earlier import of the identical file instead of writing. */
  rejoined: boolean
}

/**
 * Imports one upload: the uploads row plus, per captured Reading-and-Writing
 * question, an item (upld_-namespaced id, user-provided rights) with an
 * answered attempt. Re-uploading an identical file is idempotent — the
 * (user_id, content_sha256) unique index is the dedupe, and every child row
 * is keyed off the upload id, so a retry after a partial failure writes
 * nothing twice.
 */
export async function importUpload(input: ImportUploadInput): Promise<ImportUploadResult> {
  forbidClientTimestamps(input, 'importUpload')
  const db = getDb()
  const contentSha256 = createHash('sha256').update(input.fileBytes).digest('hex')

  // The dedupe: an identical re-upload rejoins the earlier import. The unique
  // index decides the race; the catch-and-rejoin is the runs.ts pattern.
  const existing = db
    .select()
    .from(uploads)
    .where(and(eq(uploads.userId, input.userId), eq(uploads.contentSha256, contentSha256)))
    .get()
  if (existing) {
    return { uploadId: existing.id, rejoined: true }
  }

  const uploadId = `upld_${randomUUID()}`
  const grade = gradeUpload(input.validated)
  const createdAt = nowIso()
  try {
    db.insert(uploads)
      .values({
        id: uploadId,
        userId: input.userId,
        sessionId: input.sessionId,
        source: input.validated.source,
        schemaVersion: input.validated.schemaVersion,
        testName: input.validated.test.name,
        exportCapturedAt: input.validated.capturedAt,
        contentSha256,
        summaryTotalQuestions: input.validated.test.summary.totalQuestions,
        summaryCorrect: input.validated.test.summary.correct,
        summaryIncorrect: input.validated.test.summary.incorrect,
        capturedCount: grade.captured.length,
        correctCount: grade.correct.length,
        wrongCount: grade.wrong.length,
        flagMismatches: JSON.stringify(grade.flagMismatches),
        captureErrors: JSON.stringify(input.validated.errors),
        unknownFields: JSON.stringify(input.validated.unknownFields),
        questionMetadata: JSON.stringify(
          grade.captured.map((q) => ({
            itemId: uploadItemIdFor(uploadId, q),
            questionNumber: q.questionNumber,
            domain: q.domain,
            difficulty: q.difficulty ?? null,
            // OD-19 — the import-time classification from the full question
            // content (stem-driven; the domain rides along as a secondary
            // signal), stored per question as an audit trail. Grading is
            // untouched; every read re-classifies from stored content.
            readingRelevance: classifyReadingRelevance(q),
          })),
        ),
        createdAt,
      })
      .run()
  } catch (error) {
    if (isUniqueViolation(error)) {
      const winner = db
        .select()
        .from(uploads)
        .where(and(eq(uploads.userId, input.userId), eq(uploads.contentSha256, contentSha256)))
        .get()
      if (winner) {
        return { uploadId: winner.id, rejoined: true }
      }
    }
    throw error
  }

  // Per-question rows, keyed dedupe on the item id (content-hash stem): a
  // partial-failure retry re-runs this loop and skips what already landed.
  for (const question of grade.captured) {
    const itemId = uploadItemIdFor(uploadId, question)
    const existingItem = db.select().from(items).where(eq(items.itemId, itemId)).get()
    if (existingItem) {
      continue
    }
    db.insert(items)
      .values(toItemRow(uploadId, question, itemId))
      .run()
    // The DB CHECK makes correctness exist only on an answered attempt: the
    // import stamps the server clock, exactly as answerAttempt would.
    db.insert(attempts)
      .values({
        id: randomUUID(),
        userId: input.userId,
        sessionId: input.sessionId,
        itemId,
        selected: question.studentAnswer,
        startedAt: createdAt,
        answeredAt: createdAt,
        isCorrect: question.studentAnswer === question.correctAnswer ? 1 : 0,
      })
      .run()
  }

  return { uploadId, rejoined: false }
}

/** Deterministic, collision-free item id: the upld_ namespace plus a content-hash stem. */
export function uploadItemIdFor(uploadId: string, question: UploadQuestion): string {
  const hash = createHash('sha256')
  hash.update(uploadId)
  hash.update('\u0000')
  hash.update(question.passageText)
  hash.update('\u0000')
  hash.update(question.stem)
  hash.update('\u0000')
  hash.update(question.options.map((o) => `${o.label}:${o.text}`).join('|'))
  hash.update('\u0000')
  hash.update(question.correctAnswer)
  return `${UPLOAD_ITEM_ID_PREFIX}${hash.digest('hex').slice(0, 24)}`
}

function toItemRow(uploadId: string, question: UploadQuestion, itemId: string) {
  return {
    itemId,
    // Sentinel, never a fabrication: nothing pairs an uploaded question (D3).
    // Unique per item so a pairId-equality partner lookup (getPairPartner,
    // getPairPartnerOf) can never mistake two uploaded questions for a pair.
    pairId: `${UPLOAD_SENTINEL_PAIR}-${itemId}`,
    boundaryTested: 'none (uploaded question)',
    stem: question.stem,
    stimulus: question.passageText,
    options: JSON.stringify(question.options.map((o) => o.text)),
    answerKey: question.correctAnswer,
    focusOption: null,
    rightsStatus: UPLOAD_RIGHTS_STATUS,
    rightsStatusVerbatim: UPLOAD_PROVENANCE,
    contentSha256: uploadItemIdFor(uploadId, question).slice(UPLOAD_ITEM_ID_PREFIX.length),
    itemVersion: UPLOAD_ITEM_VERSION,
    codingVersion: UPLOAD_CODING_VERSION,
    provisionality: 'original-unvalidated',
    releaseVersion: UPLOAD_RELEASE_VERSION,
    uploadId,
  }
}

/** The upload row behind an item, when the item came from an upload. */
export function getUpload(uploadId: string): UploadRow | undefined {
  return getDb().select().from(uploads).where(eq(uploads.id, uploadId)).get()
}

/** The items this upload imported, in stored order — the results screen's rows. */
export function getUploadItems(uploadId: string): ItemRow[] {
  return getDb()
    .select()
    .from(items)
    .where(eq(items.uploadId, uploadId))
    .all()
    .sort((a, b) => a.itemId.localeCompare(b.itemId))
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === 'SQLITE_CONSTRAINT_UNIQUE' || (error instanceof Error && /UNIQUE constraint failed/.test(error.message))
}
