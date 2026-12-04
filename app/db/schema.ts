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

export type UserRow = typeof users.$inferSelect
export type SessionRow = typeof sessions.$inferSelect
export type ItemRow = typeof items.$inferSelect
export type AttemptRow = typeof attempts.$inferSelect
export type ReflectionRow = typeof reflections.$inferSelect
export type AnalysisRunRow = typeof analysisRuns.$inferSelect
export type ProbeTurnRow = typeof probeTurns.$inferSelect
export type FeedbackShownRow = typeof feedbackShown.$inferSelect
export type OutcomeRow = typeof outcomes.$inferSelect
