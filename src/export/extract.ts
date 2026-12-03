import { createHash } from 'node:crypto'
import { ExportValidationError, ErrorCodes } from './errors.ts'
import { PROBE_MODES, CODEBOOK_STATUSES } from './types.ts'
import type { SheetData } from './readSheets.ts'
import type {
  BoundaryItem,
  CodebookEntry,
  DecisionProtocol,
  Ontology,
  ProbeTemplate,
  RightsStatus,
  TaxonomyEdge,
  TaxonomyRelease,
} from './types.ts'

const SHA256_RE = /^[0-9a-f]{64}$/
const SEMVER_RE = /^\d+\.\d+\.\d+$/
const KEY_LETTERS = ['A', 'B', 'C', 'D'] as const

export interface ExtractOptions {
  /** The release semver, set deliberately by the operator — never inferred from the workbook. */
  release: string
  /** Workbook identifier recorded in the release's source block. */
  workbookId: string
  /** ISO timestamp for generatedAt; defaults to now. */
  generatedAt?: string
}

/** Extracts and validates the taxonomy release from parsed workbook sheets. */
export function extractRelease(sheets: Map<string, SheetData>, options: ExtractOptions): TaxonomyRelease {
  if (!SEMVER_RE.test(options.release)) {
    throw new ExportValidationError(ErrorCodes.BAD_SEMVER, 'Release version must be semver X.Y.Z', {
      release: options.release,
    })
  }
  const generatedAt = options.generatedAt ?? new Date().toISOString()

  const ops = extractCodebook(sheets.get('OP_Codebook'), 'op_id', 'OP')
  const errs = extractCodebook(sheets.get('ERR_Codebook'), 'err_id', 'ERR')
  const causes = extractCodebook(sheets.get('CAUSE_Codebook'), 'cause_id', 'CAUSE')

  const allIds = new Set([...ops, ...errs, ...causes].map((e) => e.id))
  const edges = extractEdges(sheets, allIds)

  const probeTemplates = extractProbeTemplates(sheets.get('PROBE_Templates'))
  const boundaryItems = extractBoundaryItems(sheets.get('Boundary_Items'))
  validateCrosswalks(sheets, allIds)
  const decisionProtocol = extractDecisionProtocol(sheets.get('Decision_Protocol'))

  const release: TaxonomyRelease = {
    release: options.release,
    generatedAt,
    source: {
      workbook: options.workbookId,
      sheetsSha256: hashSheets(sheets),
    },
    ontology: { ops, errs, causes, edges },
    probeTemplates,
    boundaryItems,
    decisionProtocol,
  }
  validateMatchedPairs(release)
  return release
}

// ---------- codebooks ----------

function extractCodebook(
  sheet: SheetData | undefined,
  idColumn: string,
  kind: 'OP' | 'ERR' | 'CAUSE',
): CodebookEntry[] {
  if (!sheet) {
    throw new ExportValidationError(ErrorCodes.MISSING_SHEET, 'Required codebook sheet is missing', { kind })
  }
  const seen = new Set<string>()
  return sheet.rows.map((row, index) => {
    const id = requireField(row, idColumn, sheet.name, index)
    requireField(row, 'name', sheet.name, index)
    requireField(row, 'one_sentence_operational_definition', sheet.name, index)
    const status = requireEnum(row, 'status', CODEBOOK_STATUSES, sheet.name, index)
    if (seen.has(id)) {
      throw new ExportValidationError(ErrorCodes.DUPLICATE_ID, `Duplicate ${kind} id`, { sheet: sheet.name, id })
    }
    seen.add(id)
    return {
      id,
      kind,
      name: row['name'] as string,
      definition: row['one_sentence_operational_definition'] as string,
      status,
      workbookVersion: row['introduced_version'] ?? null,
    }
  })
}

// ---------- edges ----------

/**
 * Builds the allowed edge list from each codebook's related_ids and parent_ids
 * columns. The workbook separates ids with semicolons in some sheets and
 * commas in others, so both are accepted.
 */
function extractEdges(sheets: Map<string, SheetData>, allIds: Set<string>): Ontology['edges'] {
  const allowed: TaxonomyEdge[] = []
  const seen = new Set<string>()
  const codebooks = [
    { sheet: 'OP_Codebook', idColumn: 'op_id' },
    { sheet: 'ERR_Codebook', idColumn: 'err_id' },
    { sheet: 'CAUSE_Codebook', idColumn: 'cause_id' },
  ] as const
  for (const { sheet: sheetName, idColumn } of codebooks) {
    const data = sheets.get(sheetName)
    if (!data) continue
    for (const [index, row] of data.rows.entries()) {
      const fromId = requireField(row, idColumn, sheetName, index)
      for (const basis of ['related_ids', 'parent_ids'] as const) {
        const raw = row[basis]
        if (!raw) continue
        for (const target of raw.split(/[;,]/).map((s) => s.trim()).filter(Boolean)) {
          if (!allIds.has(target)) {
            throw new ExportValidationError(
              ErrorCodes.UNRESOLVED_REFERENCE,
              'Edge target does not resolve to a known taxonomy id',
              { sheet: sheetName, row: fromId, column: basis, target },
            )
          }
          const edgeKey = `${fromId}->${target}:${basis}`
          if (seen.has(edgeKey)) continue
          seen.add(edgeKey)
          allowed.push({ from: fromId, to: target, basis })
        }
      }
    }
  }
  // The taxonomy's own rule: an operation or an error is never a cause.
  return { allowed, forbidden: ['OP→CAUSE', 'ERR→CAUSE'] }
}

// ---------- probe templates ----------

function extractProbeTemplates(sheet: SheetData | undefined): ProbeTemplate[] {
  if (!sheet) {
    throw new ExportValidationError(ErrorCodes.MISSING_SHEET, 'Required sheet PROBE_Templates is missing', {})
  }
  const seen = new Set<string>()
  return sheet.rows.map((row, index) => {
    const probeId = requireField(row, 'probe_id', sheet.name, index)
    if (seen.has(probeId)) {
      throw new ExportValidationError(ErrorCodes.DUPLICATE_ID, 'Duplicate probe_id', { sheet: sheet.name, id: probeId })
    }
    seen.add(probeId)
    return {
      probeId,
      targetId: requireField(row, 'target_id', sheet.name, index),
      mode: requireEnum(row, 'mode', PROBE_MODES, sheet.name, index),
      primaryTemplate: requireField(row, 'primary_template', sheet.name, index),
      optionalTemplate: row['optional_template'] ?? null,
      evidenceGoal: requireField(row, 'evidence_goal', sheet.name, index),
      cueingGuard: requireField(row, 'cueing_guard', sheet.name, index),
    }
  })
}

// ---------- boundary items ----------

/**
 * Maps the workbook's verbatim rights_status sentence onto the closed enum.
 * The research-original and user-provided wordings are known; anything else
 * maps to 'unknown' and the verbatim text is preserved alongside.
 */
export function mapRightsStatus(verbatim: string): RightsStatus {
  if (verbatim.startsWith('Original item authored for research')) return 'research-original'
  if (verbatim.startsWith('Verbatim question captured from the Dragon Prep practice assessment')) return 'user-provided'
  return 'unknown'
}

function extractBoundaryItems(sheet: SheetData | undefined): BoundaryItem[] {
  if (!sheet) {
    throw new ExportValidationError(ErrorCodes.MISSING_SHEET, 'Required sheet Boundary_Items is missing', {})
  }
  const seen = new Set<string>()
  return sheet.rows.map((row, index) => {
    const itemId = requireField(row, 'item_id', sheet.name, index)
    if (seen.has(itemId)) {
      throw new ExportValidationError(ErrorCodes.DUPLICATE_ID, 'Duplicate item_id', { sheet: sheet.name, id: itemId })
    }
    seen.add(itemId)

    const key = requireField(row, 'key', sheet.name, index)
    if (!KEY_LETTERS.includes(key as (typeof KEY_LETTERS)[number])) {
      throw new ExportValidationError(ErrorCodes.OFF_ENUM, 'Item key must be one of A/B/C/D', {
        sheet: sheet.name, id: itemId, key,
      })
    }
    const focusOption = row['focus_option'] ?? null
    if (focusOption !== null && !KEY_LETTERS.includes(focusOption as (typeof KEY_LETTERS)[number])) {
      throw new ExportValidationError(ErrorCodes.OFF_ENUM, 'focus_option must be one of A/B/C/D when present', {
        sheet: sheet.name, id: itemId, focusOption,
      })
    }
    const rightsVerbatim = requireField(row, 'rights_status', sheet.name, index)
    const contentSha256 = requireField(row, 'content_sha256', sheet.name, index)
    if (!SHA256_RE.test(contentSha256)) {
      throw new ExportValidationError(ErrorCodes.BAD_SHA256, 'content_sha256 must be 64 lowercase hex chars', {
        sheet: sheet.name, id: itemId, contentSha256,
      })
    }
    const options = KEY_LETTERS.map((letter) => requireField(row, letter, sheet.name, index))

    return {
      itemId,
      pairId: requireField(row, 'pair_id', sheet.name, index),
      boundaryTested: requireField(row, 'boundary_tested', sheet.name, index),
      stem: requireField(row, 'stem', sheet.name, index),
      stimulus: requireField(row, 'stimulus', sheet.name, index),
      options,
      key,
      focusOption,
      rightsStatus: mapRightsStatus(rightsVerbatim),
      rightsStatusVerbatim: rightsVerbatim,
      contentSha256,
      itemVersion: requireField(row, 'item_version', sheet.name, index),
      codingVersion: requireField(row, 'coding_version', sheet.name, index),
      provisionality: 'original-unvalidated',
    }
  })
}

// ---------- crosswalks ----------

/** Crosswalk rows are validated (their canonical ids must resolve) but not exported. */
function validateCrosswalks(sheets: Map<string, SheetData>, allIds: Set<string>): void {
  const opCrosswalk = sheets.get('OP_ID_Crosswalk')
  if (opCrosswalk) {
    for (const [index, row] of opCrosswalk.rows.entries()) {
      const sourceId = requireField(row, 'source_id', opCrosswalk.name, index)
      for (const column of ['canonical_primary_op_ids', 'canonical_supporting_op_ids'] as const) {
        const raw = row[column]
        if (!raw) continue
        for (const target of raw.split(/[;,]/).map((s) => s.trim()).filter(Boolean)) {
          if (!allIds.has(target)) {
            throw new ExportValidationError(ErrorCodes.UNRESOLVED_REFERENCE, 'Crosswalk canonical id does not resolve', {
              sheet: opCrosswalk.name, row: sourceId, column, target,
            })
          }
        }
      }
    }
  }
  const errCrosswalk = sheets.get('ERR_ID_Crosswalk')
  if (errCrosswalk) {
    for (const [index, row] of errCrosswalk.rows.entries()) {
      const sourceId = requireField(row, 'source_id', errCrosswalk.name, index)
      const canonical = requireField(row, 'canonical_err_id', errCrosswalk.name, index)
      if (!allIds.has(canonical)) {
        throw new ExportValidationError(ErrorCodes.UNRESOLVED_REFERENCE, 'Crosswalk canonical id does not resolve', {
          sheet: errCrosswalk.name, row: sourceId, target: canonical,
        })
      }
    }
  }
}

// ---------- decision protocol ----------

function extractDecisionProtocol(sheet: SheetData | undefined): DecisionProtocol {
  if (!sheet) {
    throw new ExportValidationError(ErrorCodes.MISSING_SHEET, 'Required sheet Decision_Protocol is missing', {})
  }
  const decG01 = sheet.rows.find((row) => row['entry_id'] === 'DEC-G01')
  const decG02 = sheet.rows.find((row) => row['entry_id'] === 'DEC-G02')
  if (!decG01 || !decG02) {
    throw new ExportValidationError(
      ErrorCodes.MISSING_FIELD,
      'Decision_Protocol is missing the DEC-G01/DEC-G02 global rules that define the probe rule',
      {},
    )
  }
  return {
    probeRule: 'only_when_next_actions_differ',
    probeRuleStatement: requireField(decG02, 'tutoring_question', sheet.name, -1),
    unknownRule: requireField(decG01, 'unknown_rule', sheet.name, -1),
    maxProbesPerLoop: 1,
  }
}

// ---------- release-level validation ----------

/** Matched-pair design: every pair_id must carry exactly two items. */
function validateMatchedPairs(release: TaxonomyRelease): void {
  const byPair = new Map<string, number>()
  for (const item of release.boundaryItems) {
    byPair.set(item.pairId, (byPair.get(item.pairId) ?? 0) + 1)
  }
  for (const [pairId, count] of byPair) {
    if (count !== 2) {
      throw new ExportValidationError(ErrorCodes.BAD_SHEET_SHAPE, 'Matched pair must have exactly 2 items', {
        pairId, count,
      })
    }
  }
}

/** Stable content hash over the exported sheets' parsed rows, sheet name first. */
export function hashSheets(sheets: Map<string, SheetData>): string {
  const hash = createHash('sha256')
  for (const [name, data] of [...sheets.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    hash.update(name)
    hash.update('\u0000')
    hash.update(JSON.stringify(data.rows))
  }
  return hash.digest('hex')
}

// ---------- field helpers ----------

function requireField(row: Record<string, string | null>, column: string, sheet: string, index: number): string {
  const value = row[column]
  if (value === null || value === undefined || value === '') {
    throw new ExportValidationError(ErrorCodes.MISSING_FIELD, 'Required field is missing', {
      sheet, row: index + 1, column,
    })
  }
  return value
}

function requireEnum<T extends string>(
  row: Record<string, string | null>,
  column: string,
  allowed: readonly T[],
  sheet: string,
  index: number,
): T {
  const value = requireField(row, column, sheet, index)
  if (!allowed.includes(value as T)) {
    throw new ExportValidationError(ErrorCodes.OFF_ENUM, 'Value not in closed enum', {
      sheet, row: index + 1, column, value, allowed: [...allowed],
    })
  }
  return value as T
}
