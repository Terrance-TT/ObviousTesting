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

export async function startAttempt(input: { userId: string; itemId: string }): Promise<string> {
  forbidClientTimestamps(input, 'startAttempt')
  const userId = expectString(input.userId, 'userId')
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
  db.insert(attempts).values({ id, userId, itemId, startedAt: nowIso() }).run()
  return id
}

export async function answerAttempt(input: { attemptId: string; selected: string }): Promise<void> {
  forbidClientTimestamps(input, 'answerAttempt')
  const attemptId = expectString(input.attemptId, 'attemptId')
  const selected = expectString(input.selected, 'selected')
  const db = getDb()

  const attempt = db.select().from(attempts).where(eq(attempts.id, attemptId)).get()
  if (!attempt) {
    throw new ActionError(`Unknown attempt "${attemptId}"`)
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
