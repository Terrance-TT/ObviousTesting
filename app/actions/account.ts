'use server'

/**
 * The deletion path. Deleting an account encrypts its identifiers at rest —
 * alias, reflection text, probe responses — nulls the plaintext columns, and
 * redacts the verbatim student quotes held in stored runs' evidence spans.
 * The consent record (version + granted_at) is retained, and anonymized
 * analysis rows remain queryable. Nothing is deleted outright: runs are
 * immutable records, and the database itself refuses to remove them.
 */
import { eq, inArray } from 'drizzle-orm'
import { ActionError, expectString, forbidClientTimestamps } from './validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { encryptForDeletion } from '../db/crypto'
import { redactEvidenceSpansJson } from '../analysis/redactEvidenceSpans'
import { analysisRuns, attempts, probeTurns, reflections, users } from '../db/schema'

export async function deleteAccount(input: { userId: string }): Promise<void> {
  forbidClientTimestamps(input, 'deleteAccount')
  const userId = expectString(input.userId, 'userId')
  const db = getDb()

  const user = db.select().from(users).where(eq(users.id, userId)).get()
  if (!user) {
    throw new ActionError(`Unknown user "${userId}"`)
  }

  // Consent survives deletion by design: version and granted_at are the study's
  // proof of consent, and neither identifies the student.
  if (user.alias === null) {
    return
  }
  db.update(users)
    .set({ alias: null, aliasEncrypted: encryptForDeletion(user.alias), deletedAt: nowIso() })
    .where(eq(users.id, userId))
    .run()

  const attemptIds = db
    .select({ id: attempts.id })
    .from(attempts)
    .where(eq(attempts.userId, userId))
    .all()
    .map((a) => a.id)
  if (attemptIds.length === 0) {
    return
  }

  // Free-text fields can carry identifying details; they follow the same rule.
  const userReflections = db.select().from(reflections).where(inArray(reflections.attemptId, attemptIds)).all()
  for (const reflection of userReflections) {
    if (reflection.text === null) {
      continue
    }
    db.update(reflections)
      .set({ text: null, textEncrypted: encryptForDeletion(reflection.text) })
      .where(eq(reflections.id, reflection.id))
      .run()
  }

  // Probe responses hang off runs, which analyze this user's reflections.
  const reflectionIds = userReflections.map((r) => r.id)
  if (reflectionIds.length === 0) {
    return
  }
  const runIds = db
    .select({ id: analysisRuns.id })
    .from(analysisRuns)
    .where(inArray(analysisRuns.inputId, reflectionIds))
    .all()
    .map((r) => r.id)
  if (runIds.length === 0) {
    return
  }

  const turns = db.select().from(probeTurns).where(inArray(probeTurns.runId, runIds)).all()

  // Evidence spans quote the reflection verbatim — student content — so every
  // run analyzing this student's reflections is redacted here. The database
  // permits exactly this column change on a stored run, and nothing else.
  for (const runId of runIds) {
    const run = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
    if (!run) {
      continue
    }
    db.update(analysisRuns)
      .set({ evidenceSpans: redactEvidenceSpansJson(run.evidenceSpans) })
      .where(eq(analysisRuns.id, runId))
      .run()
  }

  for (const turn of turns) {
    if (turn.exactResponse === null) {
      continue
    }
    db.update(probeTurns)
      .set({ exactResponse: null, responseState: 'deleted', responseEncrypted: encryptForDeletion(turn.exactResponse) })
      .where(eq(probeTurns.id, turn.id))
      .run()
  }
}
