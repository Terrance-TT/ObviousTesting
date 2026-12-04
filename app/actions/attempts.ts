'use server'

/**
 * Attempt writes. started_at and answered_at are stamped here, from the
 * server clock, at write time — never supplied by the client, never back-filled.
 */
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { ActionError, expectEnum, expectString, forbidClientTimestamps } from './validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { attempts, items, type ItemRow } from '../db/schema'
import { canDisplay, optionLetters, parseOptions } from '../db/items'

export interface StartAttemptInput {
  userId: string
  /** The consenting session this attempt belongs to (OD-10 D2: the attribution root). */
  sessionId: string
  itemId: string
}

export async function startAttempt(input: StartAttemptInput): Promise<string> {
  forbidClientTimestamps(input, 'startAttempt')
  const userId = expectString(input.userId, 'userId')
  const sessionId = expectString(input.sessionId, 'sessionId')
  const itemId = expectString(input.itemId, 'itemId')
  const db = getDb()

  const item = db.select().from(items).where(eq(items.itemId, itemId)).get()
  if (!item) {
    throw new ActionError(`Unknown item "${itemId}"`)
  }
  if (!canDisplay(item)) {
    throw new ActionError(`Item "${itemId}" is not displayable under its rights status`)
  }

  const id = randomUUID()
  db.insert(attempts).values({ id, userId, sessionId, itemId, startedAt: nowIso() }).run()
  return id
}

export async function answerAttempt(input: { attemptId: string; selected: string; userId: string }): Promise<void> {
  forbidClientTimestamps(input, 'answerAttempt')
  const attemptId = expectString(input.attemptId, 'attemptId')
  const selected = expectString(input.selected, 'selected')
  const userId = expectString(input.userId, 'userId')
  const db = getDb()

  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get()
  if (!attempt) {
    throw new ActionError(`Unknown attempt "${attemptId}"`)
  }
  // Ownership precedes state checks: a foreign student must learn nothing
  // about the attempt's state, including whether it was already answered.
  if (attempt.userId !== userId) {
    throw new ActionError(`Attempt "${attemptId}" does not belong to this student`)
  }
  if (attempt.answeredAt !== null) {
    throw new ActionError(`Attempt "${attemptId}" is already answered`)
  }

  const item = db.select().from(items).where(eq(items.itemId, attempt.itemId)).get() as ItemRow
  const options = parseOptions(item)
  const selectedLetter = expectEnum(selected, optionLetters(options), 'selected')

  db.update(attempts)
    .set({ selected: selectedLetter, answeredAt: nowIso(), isCorrect: selectedLetter === item.answerKey ? 1 : 0 })
    .where(eq(attempts.id, attemptId))
    .run()
}
