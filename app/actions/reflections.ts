'use server'

/**
 * Reflection capture. Exposure state is recorded here, at the source —
 * never reconstructed after the fact. "Blank" exposure means NOT_COLLECTED,
 * never UNKNOWN (locked enum semantics).
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { ActionError, expectEnum, expectString, forbidClientTimestamps } from './validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { attempts, reflections } from '../db/schema'
import { EXPOSURE_STATES, type ExposureState } from '../db/enums'

export interface ExposureFlags {
  answer: ExposureState
  feedback: ExposureState
  instruction: ExposureState
}

export interface SubmitReflectionInput {
  attemptId: string
  /** The reflecting student — verified against the attempt's owner (OD-10 D3). */
  userId: string
  text: string
  exposures: ExposureFlags
}

export async function submitReflection(input: SubmitReflectionInput): Promise<string> {
  forbidClientTimestamps(input, 'submitReflection')
  const attemptId = expectString(input.attemptId, 'attemptId')
  const text = expectString(input.text, 'text')
  const userId = expectString(input.userId, 'userId')
  const answerExposure = expectEnum(input.exposures.answer, EXPOSURE_STATES, 'exposures.answer')
  const feedbackExposure = expectEnum(input.exposures.feedback, EXPOSURE_STATES, 'exposures.feedback')
  const instructionExposure = expectEnum(input.exposures.instruction, EXPOSURE_STATES, 'exposures.instruction')

  const db = getDb()
  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get()
  if (!attempt) {
    throw new ActionError(`Unknown attempt "${attemptId}"`)
  }
  if (attempt.userId !== userId) {
    throw new ActionError(`Attempt "${attemptId}" does not belong to this student`)
  }
  if (attempt.answeredAt === null) {
    throw new ActionError(`Attempt "${attemptId}" is not answered yet; a reflection needs an answer first`)
  }

  const id = randomUUID()
  db.insert(reflections)
    .values({
      id,
      attemptId,
      text,
      elicitedAt: nowIso(),
      answerExposure,
      feedbackExposure,
      instructionExposure,
    })
    .run()
  return id
}
