/**
 * Pattern-layer tests (OD-6 D3) — synthetic run sets over the pure
 * aggregation module, plus the boot-time migration and immutability carve-out
 * for the observed-ERR column (D1 storage).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { Database as SqliteDatabase } from 'better-sqlite3'
import { aggregatePatterns, patternThresholdFromEnv, DEFAULT_PATTERN_THRESHOLD, PATTERN_THRESHOLD_ENV_VAR, type PatternRunInput } from '../app/analysis/patterns'
import { createDb } from '../app/db/client'
import { RUN_FREE_TEXT_REDACTED } from '../app/analysis/redactEvidenceSpans'
import { analysisRuns } from '../app/db/schema'
import { freshStore } from './helpers'
import type { AnalysisRunRow, ProbeTurnRow } from '../app/db/schema'
import type { OrbitDatabase } from '../app/db/client'

const CAUSE_A = 'CAUSE-UNSTABLE-DIRECTION-MODEL'
const CAUSE_B = 'CAUSE-TRANSIENT-EXECUTION-SLIP'
const ERR_X = 'ERR-OVERLOOK-QUALIFIER'
const RELEASE = '1.1.0'

/** A minimal but valid complete run row. All JSON columns well-formed. */
function makeRun(overrides: Partial<AnalysisRunRow> = {}): AnalysisRunRow {
  return {
    id: 'run-1',
    inputId: 'refl-1',
    taxonomyRelease: RELEASE,
    modelId: 'fixture-deterministic-v1',
    promptVersion: 'fixture-1.0.0',
    status: 'complete',
    evidenceSpans: JSON.stringify([{ id: 'span-1', quote: 'q', basis: 'Stated reason.' }]),
    steps: '[]',
    hypotheses: JSON.stringify([{ causeId: CAUSE_A, status: 'live', evidenceSpanIds: ['span-1'], decisionIfSupported: 'Do X.' }]),
    feedback: null,
    scopeLimit: null,
    error: null,
    supersedesRunId: null,
    observedErr: null,
    createdAt: '2026-12-02T00:00:00Z',
    ...overrides,
  }
}

function input(run: AnalysisRunRow, overrides: Partial<PatternRunInput> = {}): PatternRunInput {
  return { run, item: { itemId: 'B01', pairId: 'P1', boundaryTested: 'OP-VOICE vs OP-STANCE' }, probeTurns: [], ...overrides }
}

function capturedTurn(overrides: Partial<ProbeTurnRow> = {}): ProbeTurnRow {
  return {
    id: 'turn-1',
    runId: 'run-1',
    probeId: 'PRB-03',
    templateUsed: 'primary',
    exactQuestion: 'q',
    exactResponse: 'r',
    responseEncrypted: null,
    responseState: 'captured',
    targetHypotheses: JSON.stringify([CAUSE_A, CAUSE_B]),
    supportsHypothesis: null,
    exposure: 'SEEN',
    askedAt: '2026-12-02T00:00:00Z',
    respondedAt: null,
    ...overrides,
  }
}

describe('patternThresholdFromEnv', () => {
  afterEach(() => {
    delete process.env[PATTERN_THRESHOLD_ENV_VAR]
  })

  it('defaults to 2 when the env var is unset or blank', () => {
    expect(patternThresholdFromEnv({})).toBe(DEFAULT_PATTERN_THRESHOLD)
    expect(patternThresholdFromEnv({ [PATTERN_THRESHOLD_ENV_VAR]: '   ' })).toBe(DEFAULT_PATTERN_THRESHOLD)
    expect(DEFAULT_PATTERN_THRESHOLD).toBe(2)
  })

  it('parses the configured value and floors it at 1', () => {
    expect(patternThresholdFromEnv({ [PATTERN_THRESHOLD_ENV_VAR]: '3' })).toBe(3)
    expect(patternThresholdFromEnv({ [PATTERN_THRESHOLD_ENV_VAR]: '0' })).toBe(1)
    expect(patternThresholdFromEnv({ [PATTERN_THRESHOLD_ENV_VAR]: '-5' })).toBe(1)
  })

  it('falls back to the default on garbage input', () => {
    expect(patternThresholdFromEnv({ [PATTERN_THRESHOLD_ENV_VAR]: 'two' })).toBe(DEFAULT_PATTERN_THRESHOLD)
  })
})

describe('aggregatePatterns — observed ERR layer', () => {
  it('keeps a below-threshold ERR type out and admits it once the count crosses the threshold', () => {
    const one = [input(makeRun({ id: 'r1', observedErr: JSON.stringify({ errId: ERR_X }) }))]
    const atThreshold = [
      ...one,
      input(makeRun({ id: 'r2', observedErr: JSON.stringify({ errId: ERR_X }) })),
    ]
    expect(aggregatePatterns(one, 2).errPatterns).toHaveLength(0)
    const patterns = aggregatePatterns(atThreshold, 2)
    expect(patterns.errPatterns).toHaveLength(1)
    expect(patterns.errPatterns[0]).toMatchObject({
      layer: 'observed-err',
      status: 'observed',
      signalId: ERR_X,
      count: 2,
      supportingRunIds: ['r1', 'r2'],
    })
  })

  it('counts distinct ERR types separately and carries instance context', () => {
    const patterns = aggregatePatterns(
      [
        input(makeRun({ id: 'r1', observedErr: JSON.stringify({ errId: ERR_X }), scopeLimit: 'Reflection was brief.' }), {
          item: { itemId: 'B01', pairId: 'P1', boundaryTested: 'OP-VOICE vs OP-STANCE' },
        }),
        input(makeRun({ id: 'r2', observedErr: JSON.stringify({ errId: 'ERR-WRONG-DIRECTION' }) })),
        input(makeRun({ id: 'r3', observedErr: JSON.stringify({ errId: ERR_X }) }), {
          item: { itemId: 'B03', pairId: 'P2', boundaryTested: 'OP-VOICE vs OP-VOICE' },
        }),
      ],
      2,
    )
    expect(patterns.errPatterns.map((p) => p.signalId)).toEqual([ERR_X])
    const pattern = patterns.errPatterns[0]!
    expect(pattern.count).toBe(2)
    expect(pattern.instances.map((i) => i.runId)).toEqual(['r1', 'r3'])
    expect(pattern.instances[0]!.opIds).toEqual(['OP-VOICE', 'OP-STANCE'])
    expect(pattern.instances[0]!.scopeLimit).toBe('Reflection was brief.')
    expect(pattern.opBreakdown).toEqual({ 'OP-VOICE': 3, 'OP-STANCE': 1 })
  })
})

describe('aggregatePatterns — live CAUSE layer', () => {
  it('counts live hypotheses across all analyzed questions regardless of answer correctness, and never eliminated ones', () => {
    const patterns = aggregatePatterns(
      [
        // correct answer, still a live hypothesis — counts
        input(makeRun({ id: 'r1', hypotheses: JSON.stringify([{ causeId: CAUSE_A, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do X.' }]) })),
        // wrong answer, live
        input(makeRun({ id: 'r2', hypotheses: JSON.stringify([{ causeId: CAUSE_A, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do Y.' }]) })),
        // eliminated — never counts
        input(makeRun({ id: 'r3', hypotheses: JSON.stringify([{ causeId: CAUSE_A, status: 'eliminated', evidenceSpanIds: [], decisionIfSupported: 'Do Z.' }]) })),
      ],
      2,
    )
    expect(patterns.causePatterns).toHaveLength(1)
    const pattern = patterns.causePatterns[0]!
    expect(pattern).toMatchObject({ layer: 'live-cause', status: 'provisional inference', signalId: CAUSE_A, count: 2 })
    expect(pattern.supportingRunIds).toEqual(['r1', 'r2'])
    expect(pattern.decisionsIfSupported).toEqual(['Do X.', 'Do Y.'])
  })

  it('at threshold 1 every live CAUSE and every observed ERR type is a candidate (regression)', () => {
    const patterns = aggregatePatterns(
      [
        input(makeRun({ id: 'r1', observedErr: JSON.stringify({ errId: ERR_X }), hypotheses: JSON.stringify([
          { causeId: CAUSE_A, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do X.' },
          { causeId: CAUSE_B, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do Y.' },
        ]) })),
        input(makeRun({ id: 'r2', observedErr: JSON.stringify({ errId: 'ERR-WRONG-DIRECTION' }), hypotheses: JSON.stringify([
          { causeId: CAUSE_B, status: 'eliminated', evidenceSpanIds: [], decisionIfSupported: 'Do Z.' },
        ]) })),
      ],
      1,
    )
    expect(patterns.errPatterns.map((p) => p.signalId).sort()).toEqual([ERR_X, 'ERR-WRONG-DIRECTION'].sort())
    // CAUSE_A is live once; CAUSE_B is live once (in r1) — both are candidates.
    // Elimination only matters when the hypothesis never appears live.
    expect(patterns.causePatterns.map((p) => p.signalId).sort()).toEqual([CAUSE_A, CAUSE_B].sort())
  })
})

describe('aggregatePatterns — co-occurrence elevation', () => {
  it('elevates the CAUSEs live in the same runs, labeled observed co-occurrence with the release version', () => {
    const patterns = aggregatePatterns(
      [
        input(makeRun({ id: 'r1', observedErr: JSON.stringify({ errId: ERR_X }), hypotheses: JSON.stringify([
          { causeId: CAUSE_A, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do X.' },
        ]) })),
        input(makeRun({ id: 'r2', observedErr: JSON.stringify({ errId: ERR_X }), hypotheses: JSON.stringify([
          { causeId: CAUSE_A, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do X.' },
          { causeId: CAUSE_B, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do Y.' },
        ]) })),
        // CAUSE_A also live in a run that did NOT observe ERR_X — not part of the elevation count
        input(makeRun({ id: 'r3', observedErr: JSON.stringify({ errId: 'ERR-WRONG-DIRECTION' }), hypotheses: JSON.stringify([
          { causeId: CAUSE_A, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do X.' },
        ]) })),
      ],
      2,
    )
    const errPattern = patterns.errPatterns.find((p) => p.signalId === ERR_X)!
    expect(errPattern.elevatedCauses).toHaveLength(2)
    expect(errPattern.elevatedCauses[0]).toMatchObject({
      causeId: CAUSE_A,
      liveCount: 2,
      label: 'observed co-occurrence',
      releaseVersion: RELEASE,
    })
    expect(errPattern.elevatedCauses.map((c) => c.causeId)).toContain(CAUSE_B)
  })

  it('elevates nothing when the ERR layer never crosses the threshold', () => {
    const patterns = aggregatePatterns(
      [input(makeRun({ id: 'r1', observedErr: JSON.stringify({ errId: ERR_X }) }))],
      2,
    )
    expect(patterns.errPatterns).toHaveLength(0)
  })
})

describe('aggregatePatterns — probe evidence', () => {
  it('classifies supported, eliminated and unresolved per targeted cause, including threshold-1 patterns', () => {
    const patterns = aggregatePatterns(
      [
        input(makeRun({ id: 'r1', hypotheses: JSON.stringify([
          { causeId: CAUSE_A, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do X.' },
          { causeId: CAUSE_B, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do Y.' },
        ]) }), {
          probeTurns: [
            // supports CAUSE_A → CAUSE_A supported, CAUSE_B eliminated
            capturedTurn({ id: 't1', supportsHypothesis: CAUSE_A }),
            // no support recorded → unresolved for both
            capturedTurn({ id: 't2', responseState: 'skipped', supportsHypothesis: null, exactResponse: null, respondedAt: null }),
          ],
        }),
        input(makeRun({ id: 'r2' }), {
          probeTurns: [
            // targets only CAUSE_A; supports CAUSE_B — not a target, so unresolved
            capturedTurn({ id: 't3', runId: 'r2', targetHypotheses: JSON.stringify([CAUSE_A]), supportsHypothesis: CAUSE_B }),
          ],
        }),
      ],
      1,
    )
    const a = patterns.causePatterns.find((p) => p.signalId === CAUSE_A)!
    // t1 supports A; t2 records nothing; t3 records support for a different hypothesis → eliminated.
    expect(a.probeEvidence).toEqual({ supported: 1, eliminated: 1, unresolved: 1 })
    const b = patterns.causePatterns.find((p) => p.signalId === CAUSE_B)!
    // t1 supports A instead; t2 records nothing; t3 does not target B.
    expect(b.probeEvidence).toEqual({ supported: 0, eliminated: 1, unresolved: 1 })
  })

  it('computes the per-student probe rate over complete analyses', () => {
    const patterns = aggregatePatterns(
      [
        input(makeRun({ id: 'r1' }), { probeTurns: [capturedTurn({ runId: 'r1' })] }),
        input(makeRun({ id: 'r2' })),
        input(makeRun({ id: 'r3', status: 'failed' }), { probeTurns: [capturedTurn({ runId: 'r3' })] }),
      ],
      2,
    )
    expect(patterns.completeAnalyses).toBe(2)
    expect(patterns.probesTriggered).toBe(1)
    expect(patterns.probeRate).toBe(0.5)
  })

  it('reports a null probe rate with no complete analyses', () => {
    const patterns = aggregatePatterns([input(makeRun({ id: 'r1', status: 'failed' }))], 2)
    expect(patterns.completeAnalyses).toBe(0)
    expect(patterns.probeRate).toBeNull()
  })
})

describe('aggregatePatterns — deletion safety', () => {
  it('degrades gracefully on redacted runs: markers surface, ids and counts survive', () => {
    const patterns = aggregatePatterns(
      [
        input(makeRun({
          id: 'r1',
          evidenceSpans: JSON.stringify([{ id: 'span-1', quote: RUN_FREE_TEXT_REDACTED, basis: RUN_FREE_TEXT_REDACTED }]),
          hypotheses: JSON.stringify([{ causeId: CAUSE_A, status: 'live', evidenceSpanIds: ['span-1'], decisionIfSupported: 'Do X.' }]),
          observedErr: JSON.stringify({ errId: ERR_X }),
          scopeLimit: RUN_FREE_TEXT_REDACTED,
        })),
        input(makeRun({ id: 'r2', observedErr: JSON.stringify({ errId: ERR_X }) })),
      ],
      2,
    )
    const errPattern = patterns.errPatterns[0]!
    expect(errPattern.count).toBe(2)
    expect(errPattern.instances[0]!.evidenceBases).toEqual([RUN_FREE_TEXT_REDACTED])
    expect(errPattern.instances[0]!.scopeLimit).toBe(RUN_FREE_TEXT_REDACTED)
    expect(errPattern.elevatedCauses.map((c) => c.causeId)).toEqual([CAUSE_A])
    const causePattern = patterns.causePatterns[0]!
    expect(causePattern.signalId).toBe(CAUSE_A)
    expect(causePattern.decisionsIfSupported).toEqual(['Do X.'])
  })
})

describe('observed_err storage — boot migration and immutability carve-out', () => {
  let sqlite: SqliteDatabase
  let db: OrbitDatabase
  let path: string

  beforeEach(() => {
    path = freshStore()
  })

  afterEach(() => {
    sqlite?.close()
  })

  /** The deployed volume's old shape: no observed_err column, an existing row, the old trigger. */
  function createOldSchemaStore(store: string): void {
    mkdirSync(join(store, '..'), { recursive: true })
    const raw = new Database(store)
    raw.exec(`
      CREATE TABLE analysis_runs (
        id TEXT PRIMARY KEY NOT NULL,
        input_id TEXT NOT NULL,
        taxonomy_release TEXT NOT NULL,
        model_id TEXT NOT NULL,
        prompt_version TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'complete', 'failed')),
        evidence_spans TEXT NOT NULL,
        steps TEXT NOT NULL,
        hypotheses TEXT NOT NULL,
        feedback TEXT,
        scope_limit TEXT,
        error TEXT,
        supersedes_run_id TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO analysis_runs (id, input_id, taxonomy_release, model_id, prompt_version, status, evidence_spans, steps, hypotheses, created_at)
        VALUES ('old-run', 'refl-x', '1.0.0', 'fixture-deterministic-v1', 'fixture-1.0.0', 'complete', '[]', '[]', '[]', '2026-12-01T00:00:00Z');
    `)
    raw.close()
  }

  it('adds observed_err on boot to an old-schema database, idempotent on re-boot, old rows read back as null', () => {
    createOldSchemaStore(path)
    const columns = (): string[] =>
      (new Database(path).prepare('PRAGMA table_info(analysis_runs)').all() as Array<{ name: string }>).map((c) => c.name)

    const first = createDb(path)
    sqlite = first.sqlite
    db = first.db
    expect(columns()).toContain('observed_err')
    const oldRow = db.select().from(analysisRuns).all()[0]
    expect(oldRow?.observedErr).toBeNull()

    // Second boot over the migrated store must not fail or duplicate the column.
    sqlite.close()
    const second = createDb(path)
    sqlite = second.sqlite
    db = second.db
    expect(columns().filter((name) => name === 'observed_err')).toHaveLength(1)
  })

  it('lets deletion redact observed_err but keeps every other column immutable', () => {
    const opened = createDb(path)
    sqlite = opened.sqlite
    db = opened.db
    // This test exercises the immutability trigger, not FK integrity; the
    // synthetic run needs no real reflection chain behind it.
    sqlite.exec('PRAGMA foreign_keys = OFF')
    sqlite
      .prepare(
        `INSERT INTO analysis_runs (id, input_id, taxonomy_release, model_id, prompt_version, status, evidence_spans, steps, hypotheses, observed_err, created_at)
         VALUES ('run-1', 'refl-x', '1.1.0', 'fixture-deterministic-v1', 'kimi-analysis-1.1.0', 'complete', '[]', '[]', '[]', '{"errId":"ERR-X"}', '2026-12-02T00:00:00Z')`,
      )
      .run()

    // The carve-out: redaction of the new column is permitted.
    expect(() => sqlite.prepare(`UPDATE analysis_runs SET observed_err = NULL WHERE id = 'run-1'`).run()).not.toThrow()
    // Everything else stays immutable.
    expect(() => sqlite.prepare(`UPDATE analysis_runs SET model_id = 'tampered' WHERE id = 'run-1'`).run()).toThrow()
    expect(() => sqlite.prepare(`DELETE FROM analysis_runs WHERE id = 'run-1'`).run()).toThrow()
  })
})

describe('adapter-judged probe evidence (OD-7)', () => {
  // Aggregation is input-source-agnostic: a judged support id aggregates
  // exactly like a student-chosen one — supporting one targeted cause counts
  // as eliminating its targeted competitors, and an adapter failure (stored
  // null) stays unresolved.
  it('reads a judged support id as supported/eliminated per cause', () => {
    const run = makeRun({ id: 'r1', hypotheses: JSON.stringify([
      { causeId: CAUSE_A, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do X.' },
      { causeId: CAUSE_B, status: 'live', evidenceSpanIds: [], decisionIfSupported: 'Do Y.' },
    ]) })
    const turns = [
      capturedTurn({ id: 't1', runId: run.id, supportsHypothesis: CAUSE_A }),
      capturedTurn({ id: 't2', runId: run.id, supportsHypothesis: CAUSE_B }),
      capturedTurn({ id: 't3', runId: run.id, supportsHypothesis: null }),
    ]
    const judged = aggregatePatterns([input(run, { probeTurns: turns })], 1)
    expect(judged.causePatterns.find((p) => p.signalId === CAUSE_A)?.probeEvidence).toEqual({
      supported: 1,
      eliminated: 1,
      unresolved: 1,
    })
    expect(judged.causePatterns.find((p) => p.signalId === CAUSE_B)?.probeEvidence).toEqual({
      supported: 1,
      eliminated: 1,
      unresolved: 1,
    })
  })
})
