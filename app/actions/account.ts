'use server'

/**
 * The deletion path. Deleting an account encrypts its identifiers at rest —
 * alias, reflection text, probe responses — nulls the plaintext columns, and
 * redacts every stored run's student-carried content: the verbatim quotes in
 * its evidence spans, and the adapter-generated prose that can echo the
 * reflection's phrasing (step descriptions, hypothesis next-actions, feedback,
 * scope limit), plus the composed feedback text stored in feedback_shown.
 * The consent record (version + granted_at) is retained, and anonymized
 * analysis rows remain queryable. Nothing is deleted outright: runs are
 * immutable records, and the database itself refuses to remove them.
 */
import { eq, inArray } from 'drizzle-orm'
import { ActionError, expectString, forbidClientTimestamps } from './validate'
import { getDb } from '../db/client'
import { nowIso } from '../db/clock'
import { encryptForDeletion } from '../db/crypto'
import { redactEvidenceSpansJson, redactFeedbackJson, redactGuidedFeedbackPayloadJson, redactHypothesesJson, redactScopeLimit, redactStepsJson, RUN_FREE_TEXT_REDACTED } from '../analysis/redactEvidenceSpans'
import { analysisRuns, attempts, feedbackShown, guidedFeedbackEvents, guidedSessions, guidedStepEvents, probeTurns, reflections, sessions, users } from '../db/schema'

export async function deleteAccount(input: { userId: string }): Promise<void> {
  forbidClientTimestamps(input, 'deleteAccount')
  const userId = expectString(input.userId, 'userId')
  const db = getDb()

  const user = db.select().from(users).where(eq(users.id, userId)).get()
  if (!user) {
    throw new ActionError(`Unknown user "${userId}"`)
  }

  // The session row carries the student's chosen display alias — an identifier
  // like users.alias — so both get the deletion treatment here, BEFORE the
  // already-deleted early return: a repeated deletion call must not leave a
  // live session behind. The consent linkage (session → user) survives, like
  // the consent record itself.
  for (const session of db.select().from(sessions).where(eq(sessions.userId, userId)).all()) {
    if (session.revokedAt === null) {
      db.update(sessions).set({ revokedAt: nowIso() }).where(eq(sessions.id, session.id)).run()
    }
    if (session.aliasDisplay !== null) {
      db.update(sessions)
        .set({ aliasDisplay: null, aliasEncrypted: encryptForDeletion(session.aliasDisplay) })
        .where(eq(sessions.id, session.id))
        .run()
    }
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

  // U04 guided-flow records (OD-13). The guided-session row itself carries no
  // free text and stays structurally intact, like the run rows. The step
  // events carry the student's own prose (the preserved reflection) and the
  // generated hint/takeaway copy; the feedback events hold the generated
  // coaching payload — all of it redacted here. Revision events store only
  // option letters and provenance labels, so they need no redaction.
  const guidedSessionIds = db
    .select({ id: guidedSessions.id })
    .from(guidedSessions)
    .where(eq(guidedSessions.userId, userId))
    .all()
    .map((g) => g.id)
  for (const guidedSessionId of guidedSessionIds) {
    for (const event of db
      .select()
      .from(guidedStepEvents)
      .where(eq(guidedStepEvents.guidedSessionId, guidedSessionId))
      .all()) {
      db.update(guidedStepEvents)
        .set({
          answerText: null,
          answerTextEncrypted:
            event.answerText !== null ? encryptForDeletion(event.answerText) : event.answerTextEncrypted,
          hintText: event.hintText !== null ? RUN_FREE_TEXT_REDACTED : null,
          takeawayText: event.takeawayText !== null ? RUN_FREE_TEXT_REDACTED : null,
        })
        .where(eq(guidedStepEvents.id, event.id))
        .run()
    }
    for (const feedbackEvent of db
      .select()
      .from(guidedFeedbackEvents)
      .where(eq(guidedFeedbackEvents.guidedSessionId, guidedSessionId))
      .all()) {
      db.update(guidedFeedbackEvents)
        .set({ payload: redactGuidedFeedbackPayloadJson(feedbackEvent.payload) })
        .where(eq(guidedFeedbackEvents.id, feedbackEvent.id))
        .run()
    }
  }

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

  // Evidence spans quote the reflection verbatim, and the adapter's generated
  // prose can echo its phrasing — both are student content — so every run
  // analyzing this student's reflections is redacted here, in full fields.
  // The database permits changes to exactly these free-text columns on a
  // stored run, and nothing else.
  for (const runId of runIds) {
    const run = db.select().from(analysisRuns).where(eq(analysisRuns.id, runId)).get()
    if (!run) {
      continue
    }
    db.update(analysisRuns)
      .set({
        evidenceSpans: redactEvidenceSpansJson(run.evidenceSpans),
        steps: redactStepsJson(run.steps),
        hypotheses: redactHypothesesJson(run.hypotheses),
        feedback: redactFeedbackJson(run.feedback),
        scopeLimit: redactScopeLimit(run.scopeLimit),
      })
      .where(eq(analysisRuns.id, runId))
      .run()
  }

  // feedback_shown holds the composed generated prose the student saw — the
  // same echo risk, redacted with the same marker. The row itself, like every
  // analysis record, is retained.
  for (const shown of db.select().from(feedbackShown).where(inArray(feedbackShown.runId, runIds)).all()) {
    db.update(feedbackShown)
      .set({ text: RUN_FREE_TEXT_REDACTED })
      .where(eq(feedbackShown.id, shown.id))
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
