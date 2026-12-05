import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as XLSX from 'xlsx'
import { readSheets } from '../src/export/readSheets.ts'
import { extractRelease, mapRightsStatus, hashSheets } from '../src/export/extract.ts'
import type { SheetData } from '../src/export/readSheets.ts'

/**
 * Fixture: a minimal workbook with the same banner/header layout as the real
 * SAT taxonomy workbook. Built fresh in a temp dir per suite so tests are
 * hermetic and mutations never leak between tests.
 */

const SHA_A = 'a'.repeat(64)
const SHA_B = 'b'.repeat(64)

interface FixtureRow {
  [key: string]: string | null
}

function banner(title: string, version: string): (string | null)[] {
  return [title, null, null, null, null, null, null, null, version, null, null, null, null, null, null, null]
}

function buildWorkbook(sheets: Record<string, FixtureRow[]>): Buffer {
  const wb = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(sheets)) {
    const aoa = Object.keys(rows[0] ?? { placeholder: null }).map((h) => [h])
    const headers = Object.keys(rows[0] ?? { placeholder: null })
    const matrix: (string | null)[][] = [banner(name, '0.3.1-draft'), headers, ...rows.map((r) => headers.map((h) => r[h] ?? null))]
    void aoa
    const ws = XLSX.utils.aoa_to_sheet(matrix)
    XLSX.utils.book_append_sheet(wb, ws, name)
  }
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

function baseSheets(): Record<string, FixtureRow[]> {
  return {
    OP_Codebook: [
      {
        op_id: 'OP-CLAIM',
        name: 'Identify target proposition',
        one_sentence_operational_definition: 'Isolate the exact proposition being evaluated.',
        status: 'provisional',
        parent_ids: null,
        related_ids: 'OP-EVIDENCE',
        introduced_version: '0.1',
      },
      {
        op_id: 'OP-EVIDENCE',
        name: 'Evaluate claim-evidence fit',
        one_sentence_operational_definition: 'Determine whether a finding bears on the claim.',
        status: 'provisional',
        parent_ids: null,
        related_ids: null,
        introduced_version: '0.1',
      },
    ],
    ERR_Codebook: [
      {
        err_id: 'ERR-TONE-MISMATCH',
        name: 'Incorrect tone',
        one_sentence_operational_definition: 'The option attributes a contradicted tone.',
        status: 'provisional',
        parent_ids: null,
        related_ids: null,
        introduced_version: '0.1',
      },
    ],
    CAUSE_Codebook: [
      {
        cause_id: 'CAUSE-TRANSIENT-EXECUTION-SLIP',
        name: 'Temporary execution slip',
        one_sentence_operational_definition: 'The student maps the opposite answer in the moment.',
        status: 'provisional',
        parent_ids: null,
        related_ids: null,
        introduced_version: '0.1',
      },
    ],
    OP_ID_Crosswalk: [
      {
        source_id: 'OP-FUNCTION-SPAN',
        canonical_primary_op_ids: 'OP-CLAIM',
        canonical_supporting_op_ids: null,
      },
    ],
    ERR_ID_Crosswalk: [
      {
        source_id: 'ERR-OLD-NAME',
        canonical_err_id: 'ERR-TONE-MISMATCH',
      },
    ],
    PROBE_Templates: [
      {
        probe_id: 'PRB-02',
        target_id: 'PRT-02',
        mode: 'retrospective_then_current',
        primary_template: 'When you first read [exact term], what did you think it meant?',
        optional_template: 'What does [exact term] mean to you here now?',
        evidence_goal: 'Separates reported original meaning from present interpretation.',
        cueing_guard: 'No synonym, definition or corrective context before response.',
      },
    ],
    Boundary_Items: [
      {
        item_id: 'B01',
        pair_id: 'PAIR-VOICE-STANCE-1',
        boundary_tested: 'OP-VOICE vs OP-STANCE',
        stimulus: 'Dr. Lee argues X. Dr. Patel agrees but attributes it to Y.',
        stem: 'Which statement best describes Dr. Patel’s view?',
        A: 'Gardening improves health by encouraging shared physical activity.',
        B: 'Gardening improves health by increasing access to fresh produce.',
        C: 'Gardening has no measurable effect on neighborhood health.',
        D: 'Fresh produce is less nutritious than most people assume.',
        key: 'A',
        focus_option: 'B',
        rights_status: 'Original item authored for research; not authorized for commercial reuse without separate review.',
        content_sha256: SHA_A,
        item_version: '0.3.0-original-unvalidated',
        coding_version: '0.3.1-draft',
      },
      {
        item_id: 'B02',
        pair_id: 'PAIR-VOICE-STANCE-1',
        boundary_tested: 'OP-VOICE vs OP-STANCE',
        stimulus: 'Dr. Lee argues X. Dr. Patel agrees but attributes it to Y.',
        stem: 'Which statement best describes how Dr. Patel’s position relates to Dr. Lee’s?',
        A: 'Patel rejects the claim that gardens improve health.',
        B: 'Patel and Lee attribute the benefit to the same cause.',
        C: 'Patel accepts the health benefit but challenges Lee’s proposed explanation.',
        D: 'Patel provides evidence that fresh produce is widely available.',
        key: 'C',
        focus_option: 'B',
        rights_status: 'Original item authored for research; not authorized for commercial reuse without separate review.',
        content_sha256: SHA_B,
        item_version: '0.3.0-original-unvalidated',
        coding_version: '0.3.1-draft',
      },
    ],
    Decision_Protocol: [
      {
        entry_id: 'DEC-G01',
        entry_type: 'global_rule',
        tutoring_question: 'What is the least costly next step that improves the tutoring decision?',
        unknown_rule: 'Leave cause_state=unknown when evidence is missing or outcomes remain mixed.',
      },
      {
        entry_id: 'DEC-G02',
        entry_type: 'global_rule',
        tutoring_question: 'Would different probe outcomes lead to different actions?',
        unknown_rule: null,
      },
    ],
  }
}

function writeFixture(sheets: Record<string, FixtureRow[]>): string {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-fixture-'))
  const path = join(dir, 'fixture.xlsx')
  writeFileSync(path, buildWorkbook(sheets))
  return path
}

const SHEET_NAMES = [
  'OP_Codebook',
  'ERR_Codebook',
  'CAUSE_Codebook',
  'OP_ID_Crosswalk',
  'ERR_ID_Crosswalk',
  'PROBE_Templates',
  'Boundary_Items',
  'Decision_Protocol',
]

const BASE_OPTIONS = { release: '1.0.0', workbookId: 'fl_danV4ZRt' } as const

function loadFixture(path: string): Map<string, SheetData> {
  return readSheets(path, SHEET_NAMES)
}

// ---------- happy path ----------

describe('extractRelease on a valid fixture workbook', () => {
  const path = writeFixture(baseSheets())
  const release = extractRelease(loadFixture(path), BASE_OPTIONS)

  it('produces a semver release field', () => {
    expect(release.release).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('records the workbook id and a sheets hash', () => {
    expect(release.source.workbook).toBe('fl_danV4ZRt')
    expect(release.source.sheetsSha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('extracts the ontology with all three kinds and edges', () => {
    expect(release.ontology.ops.map((e) => e.id)).toEqual(['OP-CLAIM', 'OP-EVIDENCE'])
    expect(release.ontology.errs.map((e) => e.id)).toEqual(['ERR-TONE-MISMATCH'])
    expect(release.ontology.causes.map((e) => e.id)).toEqual(['CAUSE-TRANSIENT-EXECUTION-SLIP'])
    expect(release.ontology.edges.allowed).toContainEqual({ from: 'OP-CLAIM', to: 'OP-EVIDENCE', basis: 'related_ids' })
    expect(release.ontology.edges.forbidden).toContain('OP→CAUSE')
  })

  it('extracts probe templates with closed modes and cueing guards', () => {
    expect(release.probeTemplates).toHaveLength(1)
    expect(release.probeTemplates[0]!.probeId).toBe('PRB-02')
    expect(release.probeTemplates[0]!.mode).toBe('retrospective_then_current')
  })

  it('extracts boundary items with content hashes and rights provenance', () => {
    expect(release.boundaryItems).toHaveLength(2)
    for (const item of release.boundaryItems) {
      expect(item.contentSha256).toMatch(/^[0-9a-f]{64}$/)
      expect(item.rightsStatus).toBe('research-original')
      expect(item.rightsStatusVerbatim).toMatch(/^Original item authored for research/)
      expect(item.provisionality).toBe('original-unvalidated')
    }
  })

  it('embeds the decision-first probe rule as data', () => {
    expect(release.decisionProtocol.probeRule).toBe('only_when_next_actions_differ')
    expect(release.decisionProtocol.maxProbesPerLoop).toBe(1)
    expect(release.decisionProtocol.probeRuleStatement).toBe('Would different probe outcomes lead to different actions?')
  })

  it('is deterministic given the same sheets and generatedAt', () => {
    const again = extractRelease(loadFixture(path), { ...BASE_OPTIONS, generatedAt: release.generatedAt })
    expect(again).toEqual(release)
  })
})

// ---------- rejection cases (spec: fails loudly with named errors) ----------

describe('extractRelease validation failures', () => {
  function withSheets(mutate: (sheets: Record<string, FixtureRow[]>) => void): Map<string, SheetData> {
    const copy = baseSheets()
    mutate(copy)
    return loadFixture(writeFixture(copy))
  }

  /** Non-null accessor for fixture sheets — a missing key is a test bug. */
  function sheet(sheets: Record<string, FixtureRow[]>, name: string): FixtureRow[] {
    const rows = sheets[name]
    if (!rows) throw new Error(`fixture sheet ${name} missing`)
    return rows
  }

  it('rejects a missing required field with MISSING_FIELD', () => {
    const mutated = withSheets((s) => {
      sheet(s, 'OP_Codebook')[0]!['name'] = null
    })
    expect(() => extractRelease(mutated, BASE_OPTIONS)).toThrowError(/MISSING_FIELD/)
  })

  it('rejects a duplicate id with DUPLICATE_ID', () => {
    const mutated = withSheets((s) => {
      const ops = sheet(s, 'OP_Codebook')
      ops.push({ ...ops[0]! })
    })
    expect(() => extractRelease(mutated, BASE_OPTIONS)).toThrowError(/DUPLICATE_ID/)
  })

  it('rejects an off-enum value with OFF_ENUM', () => {
    const mutated = withSheets((s) => {
      sheet(s, 'PROBE_Templates')[0]!['mode'] = 'interrogate'
    })
    expect(() => extractRelease(mutated, BASE_OPTIONS)).toThrowError(/OFF_ENUM/)
  })

  it('rejects a bad content hash with BAD_SHA256', () => {
    const mutated = withSheets((s) => {
      sheet(s, 'Boundary_Items')[0]!['content_sha256'] = 'deadbeef'
    })
    expect(() => extractRelease(mutated, BASE_OPTIONS)).toThrowError(/BAD_SHA256/)
  })

  it('rejects an unresolvable crosswalk reference with UNRESOLVED_REFERENCE', () => {
    const mutated = withSheets((s) => {
      sheet(s, 'OP_ID_Crosswalk')[0]!['canonical_primary_op_ids'] = 'OP-DOES-NOT-EXIST'
    })
    expect(() => extractRelease(mutated, BASE_OPTIONS)).toThrowError(/UNRESOLVED_REFERENCE/)
  })

  it('rejects a non-semver release version with BAD_SEMVER', () => {
    expect(() => extractRelease(loadFixture(writeFixture(baseSheets())), { ...BASE_OPTIONS, release: 'v1' })).toThrowError(/BAD_SEMVER/)
  })

  it('rejects a workbook missing a required sheet with MISSING_SHEET', () => {
    const sheets = baseSheets()
    delete sheets.PROBE_Templates
    const path = writeFixture(sheets)
    expect(() => readSheets(path, SHEET_NAMES)).toThrowError(/MISSING_SHEET/)
  })

  it('rejects an unbalanced matched pair', () => {
    const mutated = withSheets((s) => {
      s.Boundary_Items = sheet(s, 'Boundary_Items').filter((r) => r['item_id'] !== 'B02')
    })
    expect(() => extractRelease(mutated, BASE_OPTIONS)).toThrowError(/exactly 2 items/)
  })
})

// ---------- rights-status mapping ----------

describe('mapRightsStatus', () => {
  it('maps the research-original wording', () => {
    expect(mapRightsStatus('Original item authored for research; not authorized for commercial reuse without separate review.')).toBe('research-original')
  })
  it('maps the user-provided wording', () => {
    expect(mapRightsStatus('Verbatim question captured from the Dragon Prep practice assessment of 2026-11-11 (sat.dragonprep.com); displayed as user-provided test-bank content.')).toBe('user-provided')
  })
  it('maps unknown wording to unknown', () => {
    expect(mapRightsStatus('Some other sentence')).toBe('unknown')
  })
})

// ---------- readSheets shape detection ----------

describe('readSheets', () => {
  it('parses banner rows and finds the snake_case header row', () => {
    const parsed = loadFixture(writeFixture(baseSheets()))
    const op = parsed.get('OP_Codebook')!
    expect(op.headers).toContain('op_id')
    expect(op.rows.length).toBe(2)
  })
})

// ---------- integration: the real workbook ----------

// The real workbook lives in the project mirror when present; this test is
// skipped when it is not, so CI stays hermetic.
const REAL_WORKBOOK = '/home/user/project/files/SAT_Reading_Diagnostic_Taxonomy_v0.5.0_PROBE_draft.fl_danV4ZRt.xlsx'

describe('extractRelease on the real workbook', () => {
  const real = existsSync(REAL_WORKBOOK)

  it('extracts a valid release with all expected content', () => {
    if (!real) return
    const release = extractRelease(readSheets(REAL_WORKBOOK, SHEET_NAMES), BASE_OPTIONS)
    expect(release.release).toBe('1.0.0')
    expect(release.ontology.ops.length).toBeGreaterThanOrEqual(13)
    expect(release.ontology.errs.length).toBeGreaterThanOrEqual(14)
    expect(release.ontology.causes.length).toBeGreaterThanOrEqual(6)
    expect(release.probeTemplates.length).toBeGreaterThanOrEqual(6)
    expect(release.boundaryItems.length).toBeGreaterThanOrEqual(2)
    const b01 = release.boundaryItems.find((i) => i.itemId === 'B01')
    expect(b01?.pairId).toBe('PAIR-VOICE-STANCE-1')
    expect(b01?.contentSha256).toBe('5b024cc0941dadb49256d4006700b6d65eff03d987ff67a5fda4829a1fc8d14f')
    expect(release.decisionProtocol.probeRule).toBe('only_when_next_actions_differ')
  })

  it('hashes the real workbook sheets stably', () => {
    if (!real) return
    const sheets = readSheets(REAL_WORKBOOK, SHEET_NAMES)
    expect(hashSheets(sheets)).toBe(hashSheets(readSheets(REAL_WORKBOOK, SHEET_NAMES)))
  })
})

// ---------- seed script ----------

describe('seed', () => {
  it('loads the B01/B02 pair from the release into the seed file', () => {
    const release = extractRelease(loadFixture(writeFixture(baseSheets())), BASE_OPTIONS)
    const dir = mkdtempSync(join(tmpdir(), 'orbit-seed-'))
    const releasePath = join(dir, 'taxonomy-v1.0.0.json')
    const seedPath = join(dir, 'boundary-items.json')
    writeFileSync(releasePath, JSON.stringify(release))

    execSync(`npx tsx scripts/seed/seed.ts ${JSON.stringify(releasePath)} ${JSON.stringify(seedPath)}`)

    const seed = JSON.parse(readFileSync(seedPath, 'utf8')) as {
      sourceRelease: string
      items: Array<{ itemId: string; pairId: string; rightsStatus: string; provisionality: string; contentSha256: string }>
    }
    expect(seed.sourceRelease).toBe('1.0.0')
    const b01 = seed.items.find((i) => i.itemId === 'B01')
    const b02 = seed.items.find((i) => i.itemId === 'B02')
    expect(b01).toBeDefined()
    expect(b02).toBeDefined()
    expect(b01!.pairId).toBe('PAIR-VOICE-STANCE-1')
    expect(b02!.pairId).toBe('PAIR-VOICE-STANCE-1')
    expect(b01!.rightsStatus).toBe('research-original')
    expect(b01!.provisionality).toBe('original-unvalidated')
    expect(b01!.contentSha256).toMatch(/^[0-9a-f]{64}$/)
  })
})
