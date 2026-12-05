/**
 * Operational data model. Mirrors the workbook's provenance machinery —
 * exposure flags, supersede chains, verbatim probe turns — instead of
 * inventing new shapes. Items come only from a validated taxonomy release.
 *
 * DDL (including immutability triggers and check constraints) lives in
 * bootstrap.ts; these definitions are the typed surface over it. A test
 * round-trips every table so drift between the two cannot pass CI.
 */
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  /** Null after deletion; the identifier survives only encrypted. */
  alias: text('alias'),
  aliasEncrypted: text('alias_encrypted'),
  ageBand: text('age_band').notNull(),
  consentVersion: text('consent_version').notNull(),
  consentGrantedAt: text('consent_granted_at').notNull(),
  deletedAt: text('deleted_at'),
  createdAt: text('created_at').notNull(),
})

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  /** The alias the student picked at consent, shown back to them in the loop. */
  aliasDisplay: text('alias_display'),
  /** Null while the alias is live; after deletion only ciphertext remains. */
  aliasEncrypted: text('alias_encrypted'),
  createdAt: text('created_at').notNull(),
  lastSeenAt: text('last_seen_at'),
  revokedAt: text('revoked_at'),
})

export const items = sqliteTable('items', {
  itemId: text('item_id').primaryKey(),
  pairId: text('pair_id').notNull(),
  boundaryTested: text('boundary_tested').notNull(),
  stem: text('stem').notNull(),
  stimulus: text('stimulus').notNull(),
  /** JSON array of option strings, exactly as the release carried them. */
  options: text('options').notNull(),
  answerKey: text('answer_key').notNull(),
  focusOption: text('focus_option'),
  rightsStatus: text('rights_status').notNull(),
  rightsStatusVerbatim: text('rights_status_verbatim').notNull(),
  contentSha256: text('content_sha256').notNull(),
  itemVersion: text('item_version').notNull(),
  codingVersion: text('coding_version').notNull(),
  provisionality: text('provisionality').notNull(),
  /** Which release this row came from — the release's semver is the sole version authority. */
  releaseVersion: text('release_version').notNull(),
  /** OD-16: set only on items imported from a student's uploaded test export.
   * Null for release-backed items; a non-null uploadId is the provenance marker. */
  uploadId: text('upload_id'),
})

/**
 * OD-16: one row per uploaded test export. The export's own stamps and labels
 * (source, capturedAt, DragonPrep domain labels) are recorded verbatim as
 * third-party provenance — they are never Orbit clock readings or taxonomy
 * codings, so nothing downstream may read them as either.
 */
export const uploads = sqliteTable('uploads', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  /** The consenting session that made the upload (OD-10 attribution root). */
  sessionId: text('session_id').notNull(),
  /** The exporter's identity, verbatim (e.g. "sat.dragonprep.com"). */
  source: text('source').notNull(),
  /** The export schema version this file validated against ("1.0" today). */
  schemaVersion: text('schema_version').notNull(),
  testName: text('test_name').notNull(),
  /** The export's own capture stamp, verbatim — provenance, not a clock stamp. */
  exportCapturedAt: text('export_captured_at').notNull(),
  /** SHA-256 of the uploaded file's bytes — the re-upload dedupe key. */
  contentSha256: text('content_sha256').notNull(),
  /** The export's own summary, verbatim — accepted and shown, never graded on. */
  summaryTotalQuestions: integer('summary_total_questions').notNull(),
  summaryCorrect: integer('summary_correct').notNull(),
  summaryIncorrect: integer('summary_incorrect').notNull(),
  /** Grading, re-derived server-side over captured ok Reading-and-Writing questions. */
  capturedCount: integer('captured_count').notNull(),
  correctCount: integer('correct_count').notNull(),
  wrongCount: integer('wrong_count').notNull(),
  /** JSON — question numbers where the exporter's isCorrect flag disagrees with the re-derived grade. */
  flagMismatches: text('flag_mismatches').notNull(),
  /** JSON — the export's errors[] verbatim (failed captures). */
  captureErrors: text('capture_errors').notNull(),
  /** JSON — unknown-field paths, tolerated and recorded, never dropped (D2). */
  unknownFields: text('unknown_fields').notNull(),
  /** JSON — per-question display metadata (item id, question number, domain,
   * difficulty) — the join key between the upload's grading and its imported items. */
  questionMetadata: text('question_metadata').notNull(),
  createdAt: text('created_at').notNull(),
})

export const attempts = sqliteTable('attempts', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  /** The consenting session that made this attempt — the attribution root
   * for shared-link pilots. Null only on rows predating OD-10. */
  sessionId: text('session_id'),
  itemId: text('item_id').notNull(),
  selected: text('selected'),
  startedAt: text('started_at').notNull(),
  answeredAt: text('answered_at'),
  isCorrect: integer('is_correct'),
})

export const reflections = sqliteTable('reflections', {
  id: text('id').primaryKey(),
  attemptId: text('attempt_id').notNull(),
  /** Null after account deletion; the text survives only encrypted. */
  text: text('text'),
  textEncrypted: text('text_encrypted'),
  elicitedAt: text('elicited_at').notNull(),
  answerExposure: text('answer_exposure').notNull(),
  feedbackExposure: text('feedback_exposure').notNull(),
  instructionExposure: text('instruction_exposure').notNull(),
})

export const analysisRuns = sqliteTable('analysis_runs', {
  id: text('id').primaryKey(),
  inputId: text('input_id').notNull(),
  taxonomyRelease: text('taxonomy_release').notNull(),
  modelId: text('model_id').notNull(),
  promptVersion: text('prompt_version').notNull(),
  status: text('status').notNull(),
  /** JSON — evidence spans quoted verbatim from the student's reflection at
   * analysis time; the deletion path redacts the quotes afterwards. */
  evidenceSpans: text('evidence_spans').notNull(),
  /** JSON — the adapter's reasoning steps with evidence span refs; the
   * deletion path redacts each step's generated description afterwards. */
  steps: text('steps').notNull(),
  /** JSON — hypotheses with live/eliminated status and decision-if-supported;
   * the deletion path redacts the generated next action afterwards. */
  hypotheses: text('hypotheses').notNull(),
  /** JSON ObservedErrDraft | null — the adapter's mismatch classification against
   * the release ERR codebook. Ids and span references only, no student prose. */
  observedErr: text('observed_err'),
  /** JSON — the adapter's feedback draft; null on a failed run; the deletion
   * path redacts the generated prose afterwards. */
  feedback: text('feedback'),
  /** The adapter's statement of what this analysis could not determine; the
   * deletion path redacts it afterwards. */
  scopeLimit: text('scope_limit'),
  error: text('error'),
  supersedesRunId: text('supersedes_run_id'),
  createdAt: text('created_at').notNull(),
})

export const probeTurns = sqliteTable('probe_turns', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  probeId: text('probe_id').notNull(),
  templateUsed: text('template_used').notNull(),
  exactQuestion: text('exact_question').notNull(),
  /** Verbatim student response; null exactly when responseState is not 'captured'. */
  exactResponse: text('exact_response'),
  responseState: text('response_state').notNull(),
  /** Null after account deletion; the response survives only encrypted. */
  responseEncrypted: text('response_encrypted'),
  /** JSON array of hypothesis ids this turn was designed to discriminate. */
  targetHypotheses: text('target_hypotheses').notNull(),
  supportsHypothesis: text('supports_hypothesis'),
  exposure: text('exposure').notNull(),
  askedAt: text('asked_at').notNull(),
  respondedAt: text('responded_at'),
})

export const feedbackShown = sqliteTable('feedback_shown', {
  id: text('id').primaryKey(),
  runId: text('run_id').notNull(),
  /** Exactly the text the student saw — a record, not a rendering decision.
   * The deletion path replaces it with the redaction marker afterwards. */
  text: text('text').notNull(),
  deliveredAt: text('delivered_at').notNull(),
  provisional: integer('provisional').notNull(),
})

export const outcomes = sqliteTable('outcomes', {
  id: text('id').primaryKey(),
  baselineAttemptId: text('baseline_attempt_id').notNull(),
  freshAttemptId: text('fresh_attempt_id').notNull(),
  /** Always the baseline's pair — matched-pair design, enforced at write time. */
  pairId: text('pair_id').notNull(),
  baselineCorrect: integer('baseline_correct').notNull(),
  freshCorrect: integer('fresh_correct').notNull(),
  baselineElapsedMs: integer('baseline_elapsed_ms').notNull(),
  freshElapsedMs: integer('fresh_elapsed_ms').notNull(),
  createdAt: text('created_at').notNull(),
})

/**
 * OD-13 (U04): the guided walkthrough's records. guided_sessions is the one
 * row per walkthrough run: its walkthrough-state columns advance in place
 * under session_version compare-and-set, and its structural columns — owner,
 * item, mode, policy version — are immutable by trigger. Restart inserts a
 * new row; history is never overwritten. The three event tables are
 * append-only, protected by the analysis_runs trigger pattern; their
 * redaction channels (which columns the deletion path may touch) are pinned
 * in bootstrap.ts and named in each column's comment below.
 */
export const guidedSessions = sqliteTable('guided_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  /** The consenting session that opened this walkthrough (attempts.session_id precedent). */
  sessionId: text('session_id').notNull(),
  /**
   * OD-14: the analysis run this walkthrough was derived from — set at insert
   * and immutable by trigger, like every other structural column. Null for
   * demo sessions, which derive from the U04 fixture instead of a run.
   */
  runId: text('run_id'),
  /** The served item — B23 for the U04 walkthrough; never rewritten per item identity. */
  itemId: text('item_id').notNull(),
  /** The brief's contract id, stamped alongside the stored item (D1: alias, not a rewrite). */
  itemAlias: text('item_alias').notNull(),
  /** demo = scripted fixture; live = Kimi. Chosen explicitly at entry (D2), never inferred. */
  mode: text('mode').notNull(),
  /** The five steps plus completion; restored verbatim on refresh/reopen (A07). */
  currentStep: text('current_step').notNull(),
  /** JSON arrays of step ids — the step map's history, distinct for skipped and visited. */
  visitedSteps: text('visited_steps').notNull(),
  skippedSteps: text('skipped_steps').notNull(),
  /** Compare-and-set guard: a stale writer's version no longer matches and is rejected (A10). */
  sessionVersion: integer('session_version').notNull(),
  /** Stamped onto every guided record; 'U04-1.0' today (D4). */
  policyVersion: text('policy_version').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const guidedStepEvents = sqliteTable('guided_step_events', {
  id: text('id').primaryKey(),
  guidedSessionId: text('guided_session_id').notNull(),
  stepId: text('step_id').notNull(),
  /** visited | answered | hint_served | skipped | revisited — the append-only per-step history. */
  eventKind: text('event_kind').notNull(),
  /** The option letter an answered step chose, when the answer was a choice. */
  selectedOption: text('selected_option'),
  /** Student-carried prose (e.g. the preserved reflection). Null after deletion;
   * the words survive only encrypted (deletion channel). */
  answerText: text('answer_text'),
  answerTextEncrypted: text('answer_text_encrypted'),
  /** Generated hint copy served on "Not sure" (deletion channel). */
  hintText: text('hint_text'),
  /** Generated takeaway copy revealed when the step is skipped (deletion channel). */
  takeawayText: text('takeaway_text'),
  createdAt: text('created_at').notNull(),
})

export const guidedFeedbackEvents = sqliteTable('guided_feedback_events', {
  id: text('id').primaryKey(),
  guidedSessionId: text('guided_session_id').notNull(),
  stepId: text('step_id').notNull(),
  modelId: text('model_id').notNull(),
  promptVersion: text('prompt_version').notNull(),
  /** JSON GuidedFeedbackStepPayload — the validated, student-facing coaching
   * exactly as shown. One per step per session (unique index); the deletion
   * path redacts the generated prose in it afterwards. */
  payload: text('payload').notNull(),
  error: text('error'),
  createdAt: text('created_at').notNull(),
})

export const guidedRevisionEvents = sqliteTable('guided_revision_events', {
  id: text('id').primaryKey(),
  guidedSessionId: text('guided_session_id').notNull(),
  /** Groups the original/revised pair of one revision; a retry reuses it. */
  revisionId: text('revision_id').notNull(),
  /** original | revised — two rows, separate forever (A06). */
  role: text('role').notNull(),
  selectedOption: text('selected_option').notNull(),
  /** inferred_from_reflection for the original, confirmed for the revision. */
  provenance: text('provenance').notNull(),
  recordedAt: text('recorded_at').notNull(),
})

export type UserRow = typeof users.$inferSelect
export type SessionRow = typeof sessions.$inferSelect
export type UploadRow = typeof uploads.$inferSelect
export type ItemRow = typeof items.$inferSelect
export type AttemptRow = typeof attempts.$inferSelect
export type ReflectionRow = typeof reflections.$inferSelect
export type AnalysisRunRow = typeof analysisRuns.$inferSelect
export type ProbeTurnRow = typeof probeTurns.$inferSelect
export type FeedbackShownRow = typeof feedbackShown.$inferSelect
export type OutcomeRow = typeof outcomes.$inferSelect
export type GuidedSessionRow = typeof guidedSessions.$inferSelect
export type GuidedStepEventRow = typeof guidedStepEvents.$inferSelect
export type GuidedFeedbackEventRow = typeof guidedFeedbackEvents.$inferSelect
export type GuidedRevisionEventRow = typeof guidedRevisionEvents.$inferSelect
