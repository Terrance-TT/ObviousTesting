/**
 * DDL authority for the operational store: tables, closed-enum checks, and the
 * immutability triggers on analysis_runs. Runs are never edited or deleted —
 * corrections create a new run with supersedes_run_id (locked decision), so
 * the database refuses UPDATE and DELETE on the table. The one exception is
 * the deletion path's redaction of the student-carried columns: evidence_spans
 * (verbatim quotes) and the adapter's generated free text — steps, hypotheses,
 * feedback, scope_limit — which can echo the student's phrasing.
 */
import type Database from 'better-sqlite3'

const MISSING = "'UNKNOWN', 'NOT_COLLECTED', 'NOT_APPLICABLE'"

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  alias TEXT,
  alias_encrypted TEXT,
  age_band TEXT NOT NULL CHECK (age_band IN ('under-13', '13-17', '18-plus')),
  consent_version TEXT NOT NULL,
  consent_granted_at TEXT NOT NULL,
  deleted_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  alias_display TEXT,
  alias_encrypted TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS items (
  item_id TEXT PRIMARY KEY,
  pair_id TEXT NOT NULL,
  boundary_tested TEXT NOT NULL,
  stem TEXT NOT NULL,
  stimulus TEXT NOT NULL,
  options TEXT NOT NULL,
  answer_key TEXT NOT NULL,
  focus_option TEXT,
  rights_status TEXT NOT NULL,
  rights_status_verbatim TEXT NOT NULL,
  content_sha256 TEXT NOT NULL,
  item_version TEXT NOT NULL,
  coding_version TEXT NOT NULL,
  provisionality TEXT NOT NULL CHECK (provisionality = 'original-unvalidated'),
  release_version TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  session_id TEXT REFERENCES sessions(id),
  item_id TEXT NOT NULL REFERENCES items(item_id),
  selected TEXT,
  started_at TEXT NOT NULL,
  answered_at TEXT,
  is_correct INTEGER,
  CHECK ((answered_at IS NULL) = (is_correct IS NULL))
);

CREATE TABLE IF NOT EXISTS reflections (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES attempts(id),
  text TEXT,
  text_encrypted TEXT,
  elicited_at TEXT NOT NULL,
  answer_exposure TEXT NOT NULL CHECK (answer_exposure IN ('SEEN', 'NOT_SEEN', ${MISSING})),
  feedback_exposure TEXT NOT NULL CHECK (feedback_exposure IN ('SEEN', 'NOT_SEEN', ${MISSING})),
  instruction_exposure TEXT NOT NULL CHECK (instruction_exposure IN ('SEEN', 'NOT_SEEN', ${MISSING}))
);

CREATE TABLE IF NOT EXISTS analysis_runs (
  id TEXT PRIMARY KEY,
  input_id TEXT NOT NULL REFERENCES reflections(id),
  taxonomy_release TEXT NOT NULL,
  model_id TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'complete', 'failed')),
  evidence_spans TEXT NOT NULL,
  steps TEXT NOT NULL,
  hypotheses TEXT NOT NULL,
  observed_err TEXT,
  feedback TEXT,
  scope_limit TEXT,
  error TEXT,
  supersedes_run_id TEXT REFERENCES analysis_runs(id),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS probe_turns (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES analysis_runs(id),
  probe_id TEXT NOT NULL,
  template_used TEXT NOT NULL CHECK (template_used IN ('primary', 'optional')),
  exact_question TEXT NOT NULL,
  exact_response TEXT,
  response_state TEXT NOT NULL CHECK (response_state IN ('captured', 'skipped', 'deleted', ${MISSING})),
  response_encrypted TEXT,
  target_hypotheses TEXT NOT NULL,
  supports_hypothesis TEXT,
  exposure TEXT NOT NULL CHECK (exposure IN ('SEEN', 'NOT_SEEN', ${MISSING})),
  asked_at TEXT NOT NULL,
  responded_at TEXT,
  CHECK ((response_state = 'captured') = (exact_response IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS feedback_shown (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES analysis_runs(id),
  text TEXT NOT NULL,
  delivered_at TEXT NOT NULL,
  provisional INTEGER NOT NULL CHECK (provisional = 1)
);

CREATE TABLE IF NOT EXISTS outcomes (
  id TEXT PRIMARY KEY,
  baseline_attempt_id TEXT NOT NULL REFERENCES attempts(id),
  fresh_attempt_id TEXT NOT NULL REFERENCES attempts(id),
  pair_id TEXT NOT NULL,
  baseline_correct INTEGER NOT NULL CHECK (baseline_correct IN (0, 1)),
  fresh_correct INTEGER NOT NULL CHECK (fresh_correct IN (0, 1)),
  baseline_elapsed_ms INTEGER NOT NULL,
  fresh_elapsed_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
-- Immutability has exactly one carve-out: the deletion path redacting the
-- student-carried columns — evidence_spans (verbatim quotes) and the adapter's
-- generated free text (steps, hypotheses, feedback, scope_limit), which can
-- echo the student's phrasing. The trigger aborts every update EXCEPT one that
-- leaves every other column untouched; a redaction bundled with any other
-- change aborts too. observed_err is carve-out-adjacent: it stores only
-- taxonomy ids and span references (no prose), so the deletion path leaves it
-- alone today — but it is deliberately NOT pinned here, so if a future
-- adapter ever carries student prose in it, deletion can redact it without a
-- new trigger semantic.
-- The no-update trigger's definition changes with the redaction scope, and
-- SQLite has no ALTER TRIGGER: recreate it on every boot so databases that
-- already carry an older definition (e.g. the deployed volume) pick up the
-- extended carve-out instead of aborting the deletion path's redaction.
DROP TRIGGER IF EXISTS analysis_runs_no_update;
CREATE TRIGGER IF NOT EXISTS analysis_runs_no_update
BEFORE UPDATE ON analysis_runs
WHEN NOT (
   NEW.id IS OLD.id
   AND NEW.input_id IS OLD.input_id
   AND NEW.taxonomy_release IS OLD.taxonomy_release
   AND NEW.model_id IS OLD.model_id
   AND NEW.prompt_version IS OLD.prompt_version
   AND NEW.status IS OLD.status
   AND NEW.error IS OLD.error
   AND NEW.supersedes_run_id IS OLD.supersedes_run_id
   AND NEW.created_at IS OLD.created_at
)
BEGIN
  SELECT RAISE(ABORT, 'analysis_runs is immutable; the only permitted changes are the deletion path redacting evidence_spans and the adapter-generated free text (steps, hypotheses, feedback, scope_limit, and observed_err if it ever carries prose) — anything else inserts a superseding run with supersedes_run_id instead');
END;

CREATE TRIGGER IF NOT EXISTS analysis_runs_no_delete
BEFORE DELETE ON analysis_runs
BEGIN
  SELECT RAISE(ABORT, 'analysis_runs is immutable; records are never deleted');
END;

-- OD-7: probe turns are insert-once too — the signed rule "no reclassification
-- of existing probe turns" is structural, not convention. Pinned (never
-- updatable): every structural column including supports_hypothesis — neither
-- the student-chosen values of pre-OD-7 turns nor the adapter-judged values
-- after it may be rewritten. Deliberately NOT pinned: the student-carried
-- response columns (exact_response, response_encrypted, response_state) — the
-- deletion path's only redaction channel. Like analysis_runs_no_update,
-- recreated on every boot: SQLite has no ALTER TRIGGER, and this definition
-- may tighten.
DROP TRIGGER IF EXISTS probe_turns_no_update;
CREATE TRIGGER IF NOT EXISTS probe_turns_no_update
BEFORE UPDATE ON probe_turns
WHEN NOT (
   NEW.id IS OLD.id
   AND NEW.run_id IS OLD.run_id
   AND NEW.probe_id IS OLD.probe_id
   AND NEW.template_used IS OLD.template_used
   AND NEW.exact_question IS OLD.exact_question
   AND NEW.target_hypotheses IS OLD.target_hypotheses
   AND NEW.supports_hypothesis IS OLD.supports_hypothesis
   AND NEW.exposure IS OLD.exposure
   AND NEW.asked_at IS OLD.asked_at
   AND NEW.responded_at IS OLD.responded_at
)
BEGIN
  SELECT RAISE(ABORT, 'probe_turns are immutable; no reclassification of existing probe turns — the only permitted changes are the deletion path redacting exact_response, response_encrypted and response_state');
END;
`

/**
 * Columns added after a table's first release. The deployed Railway volume was
 * created by an older SCHEMA_SQL whose CREATE TABLE (applied with IF NOT
 * EXISTS) will never grow the new columns — so on every boot each missing
 * column is added with an idempotent ALTER. New databases get the column from
 * the CREATE TABLE above and skip the ALTER.
 */
const MIGRATED_COLUMNS: Array<{ table: string; name: string; ddl: string }> = [
  { table: 'analysis_runs', name: 'observed_err', ddl: 'TEXT' },
  { table: 'attempts', name: 'session_id', ddl: 'TEXT REFERENCES sessions(id)' },
]

function applyMigratedColumns(sqlite: Database.Database): void {
  for (const { table, name, ddl } of MIGRATED_COLUMNS) {
    const columns = (sqlite.pragma(`table_info(${table})`) as Array<{ name: string }>).map((c) => c.name)
    if (!columns.includes(name)) {
      sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`)
    }
  }
}

/**
 * The concurrency indexes (OD-10 D4): exactly one complete run per reflection,
 * and exactly one feedback delivery per run. Both are created after the data
 * migration step so a pre-existing volume is brought up to the constraint
 * rather than failing it: duplicate feedback deliveries collapse to their
 * earliest row; duplicate complete runs cannot be reconciled here (runs are
 * immutable and never deleted), so that case fails the boot with a named
 * message instead of silently leaving the race open.
 */
function applyUniqueIndexes(sqlite: Database.Database): void {
  const duplicatedRuns = sqlite
    .prepare('SELECT run_id FROM feedback_shown GROUP BY run_id HAVING COUNT(*) > 1')
    .all() as Array<{ run_id: string }>
  for (const { run_id } of duplicatedRuns) {
    sqlite
      .prepare(
        `DELETE FROM feedback_shown
         WHERE run_id = ?
           AND id NOT IN (SELECT id FROM feedback_shown WHERE run_id = ? ORDER BY delivered_at, id LIMIT 1)`,
      )
      .run(run_id, run_id)
  }
  if (duplicatedRuns.length > 0) {
    console.warn(
      `[bootstrap] feedback_shown: collapsed duplicate deliveries on ${duplicatedRuns.length} run(s) to the earliest row each`,
    )
  }
  sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS feedback_shown_one_per_run ON feedback_shown(run_id)')

  try {
    // OD-10 D4: at most one *initial* complete run per reflection. Superseding
    // runs (retries) carry supersedes_run_id and stay outside the index — a
    // retry chain legitimately holds several complete runs.
    sqlite.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS analysis_runs_one_complete_per_reflection ON analysis_runs(input_id) WHERE status = 'complete' AND supersedes_run_id IS NULL",
    )
  } catch {
    throw new Error(
      'analysis_runs holds more than one initial complete run for some reflection — reconcile the duplicates by hand; the one-run-per-reflection index cannot be created over them',
    )
  }
}

/** Applies the DDL to a connection. Safe to call more than once. */
export function initializeSchema(sqlite: Database.Database): void {
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(SCHEMA_SQL)
  applyMigratedColumns(sqlite)
  applyUniqueIndexes(sqlite)
}
