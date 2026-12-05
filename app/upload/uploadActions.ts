/**
 * OD-16 — the record-level upload flow, split out of the page's server action
 * (feedbackEntry.ts precedent) so every invariant is testable without cookies:
 *
 *  - the wrong-only gate: correct questions produce no reflections and no runs,
 *    enforced here, server-side — the UI's gating mirrors it, never carries it;
 *  - the all-answered gate: analysis unlocks only when every wrong question
 *    holds one reflection;
 *  - exposure stamping: uploaded reflections were never elicited in the loop,
 *    so all three exposures are NOT_COLLECTED — the honest enum value
 *    (reflections.ts's locked semantics: blank means NOT_COLLECTED);
 *  - per-question run dedupe (getLatestRunForReflection) so a refresh or a
 *    double-submit cannot mint duplicate runs;
 *  - idempotent import via importUpload's keyed dedupe.
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { ActionError, expectString } from '../actions/validate'
import { submitReflection } from '../actions/reflections'
import { runAnalysis } from '../actions/runs'
import { getDb } from '../db/client'
import { attempts, reflections } from '../db/schema'
import { getLatestRunForReflection } from '../loop/queries'
import { readingRelevanceOf, isReadingScope, type ReadingRelevance } from './readingRelevance'
import { importUpload, getUpload, getUploadItems, type ImportUploadResult } from './uploadImport'
import { validateUpload, type ValidatedUpload } from './validateUpload'

/**
 * The exposure record for a reflection on a question answered outside Orbit:
 * the loop never elicited it, so nothing was collected — blank means
 * NOT_COLLECTED, never UNKNOWN (the locked enum semantics).
 */
export const UPLOAD_REFLECTION_EXPOSURES = {
  answer: 'NOT_COLLECTED',
  feedback: 'NOT_COLLECTED',
  instruction: 'NOT_COLLECTED',
} as const

export interface ProcessUploadInput {
  userId: string
  sessionId: string
  fileBytes: Buffer
  fileName: string
}

export type ProcessUploadResult =
  | { kind: 'imported'; uploadId: string; rejoined: boolean; validated: ValidatedUpload }
  | { kind: 'rejected'; message: string }

/**
 * Validate + grade + import one uploaded export. A rejected file returns the
 * validator's message (question number and field named) instead of throwing —
 * the upload page renders it inline and lets the student retry.
 */
export async function processUpload(input: ProcessUploadInput): Promise<ProcessUploadResult> {
  const validated = validateUpload(input.fileBytes, input.fileName)
  if ('kind' in validated) {
    return { kind: 'rejected', message: validated.message }
  }
  const imported: ImportUploadResult = await importUpload({
    userId: input.userId,
    sessionId: input.sessionId,
    validated,
    fileBytes: input.fileBytes,
  })
  return { kind: 'imported', uploadId: imported.uploadId, rejoined: imported.rejoined, validated }
}

/** True when every wrong question of this upload holds a reflection. */
export function allWrongQuestionsReflected(uploadId: string): boolean {
  return unreflectedWrongQuestions(uploadId).length === 0
}

/** The wrong questions of this upload that still lack a reflection, by question number. */
export function unreflectedWrongQuestions(uploadId: string): number[] {
  const db = getDb()
  const wrongItemIds = wrongItemIdsOf(uploadId)
  const missing: number[] = []
  for (const [questionNumber, itemId] of wrongItemIds) {
    const attempt = db.select().from(attempts).where(eq(attempts.itemId, itemId)).get()
    if (!attempt) {
      missing.push(questionNumber)
      continue
    }
    const reflection = db.select().from(reflections).where(eq(reflections.attemptId, attempt.id)).get()
    if (!reflection || reflection.text === null || reflection.text.trim().length === 0) {
      missing.push(questionNumber)
    }
  }
  return missing.sort((a, b) => a - b)
}

/**
 * Stores one wrong question's reflection through submitReflection — the same
 * action the live loop uses, with the upload's NOT_COLLECTED exposures. The
 * attempt must belong to the upload (wrong-only, ownership-checked): a correct
 * question's attempt can never reach this, whichever id is posted.
 */
export async function reflectUploadedQuestion(input: {
  uploadId: string
  itemId: string
  userId: string
  text: string
}): Promise<string> {
  const text = expectString(input.text, 'text')
  const wrongItemIds = wrongItemIdsOf(input.uploadId)
  const questionNumber = [...wrongItemIds.entries()].find(([, itemId]) => itemId === input.itemId)?.[0]
  if (questionNumber === undefined) {
    throw new ActionError(`Item "${input.itemId}" is not a wrong question of upload "${input.uploadId}"`)
  }
  const attempt = getDb().select().from(attempts).where(eq(attempts.itemId, input.itemId)).get()
  if (!attempt) {
    throw new ActionError(`Item "${input.itemId}" has no imported attempt`)
  }
  return submitReflection({ attemptId: attempt.id, userId: input.userId, text, exposures: UPLOAD_REFLECTION_EXPOSURES })
}

/**
 * The wrong-only analysis gate, server-side: runs the analysis spine for one
 * wrong question's reflection — but only when the question is a wrong one of
 * this upload, every wrong question has a reflection, and no run exists yet
 * (the same once-per-reflection dedupe ensureRunAction applies).
 */
export async function analyzeUploadedQuestion(input: {
  uploadId: string
  itemId: string
  userId: string
}): Promise<{ runId: string; alreadyRan: boolean }> {
  const wrongItemIds = wrongItemIdsOf(input.uploadId)
  const questionNumber = [...wrongItemIds.entries()].find(([, itemId]) => itemId === input.itemId)?.[0]
  if (questionNumber === undefined) {
    throw new ActionError(`Item "${input.itemId}" is not a wrong question of upload "${input.uploadId}"`)
  }
  if (!allWrongQuestionsReflected(input.uploadId)) {
    throw new ActionError('Every wrong question needs a reflection before analysis unlocks')
  }
  const attempt = getDb().select().from(attempts).where(eq(attempts.itemId, input.itemId)).get()
  if (!attempt) {
    throw new ActionError(`Item "${input.itemId}" has no imported attempt`)
  }
  const reflection = getDb().select().from(reflections).where(eq(reflections.attemptId, attempt.id)).get()
  if (!reflection) {
    throw new ActionError(`Item "${input.itemId}" has no reflection to analyze`)
  }
  const existing = getLatestRunForReflection(reflection.id)
  if (existing) {
    return { runId: existing.id, alreadyRan: true }
  }
  const runId = await runAnalysis({ reflectionId: reflection.id })
  return { runId, alreadyRan: false }
}

/** Fresh reflection id for a wrong question's attempt, when one exists. */
export function getReflectionForUploadItem(itemId: string): string | undefined {
  const attempt = getDb().select().from(attempts).where(eq(attempts.itemId, itemId)).get()
  if (!attempt) {
    return undefined
  }
  return getDb().select().from(reflections).where(eq(reflections.attemptId, attempt.id)).get()?.id
}

/** The wrong question's attempt for an item, when one exists. */
export function getAttemptForUploadItem(itemId: string) {
  return getDb().select().from(attempts).where(eq(attempts.itemId, itemId)).get()
}

/** A new upload row id, namespaced like its items. Test seam for callers that pre-allocate. */
export function newUploadId(): string {
  return `upld_${randomUUID()}`
}

/** Question number → imported item id for the upload's WRONG READING questions
 * (OD-18: excluded questions — vocabulary and other non-reading domains —
 * are graded and shown, but never require reflection and never enter
 * analysis). The wrong set is read off the stored rows — the upload's
 * imported items whose attempt recorded is_correct = 0 — so the gate can
 * never be talked into reflecting on a correct question by a posted id: an
 * item absent from this map (or from the upload entirely) is refused. */
function wrongItemIdsOf(uploadId: string): Map<number, string> {
  const upload = getUpload(uploadId)
  const map = new Map<number, string>()
  if (!upload) {
    return map
  }
  const metadata = JSON.parse(upload.questionMetadata) as Array<{
    itemId: string
    questionNumber: number
    domain: string
    readingRelevance?: ReadingRelevance
  }>
  const metaByItemId = new Map(metadata.map((m) => [m.itemId, m]))
  const db = getDb()
  for (const item of getUploadItems(uploadId)) {
    const meta = metaByItemId.get(item.itemId)
    if (meta === undefined) {
      continue
    }
    // Reading-scope only: an excluded question is out of the gate even when
    // wrong; an unknown domain stays in and is flagged on the results screen.
    if (!isReadingScope(readingRelevanceOf(meta))) {
      continue
    }
    const attempt = db.select().from(attempts).where(eq(attempts.itemId, item.itemId)).get()
    if (attempt?.isCorrect === 0) {
      map.set(meta.questionNumber, item.itemId)
    }
  }
  return map
}
