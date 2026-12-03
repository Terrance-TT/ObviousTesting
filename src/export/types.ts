/**
 * Shapes of the taxonomy release file — the app's only source of truth.
 * Mirrors the workbook's own structures (OP/ERR/CAUSE codebooks, PROBE_Templates,
 * Boundary_Items, Decision_Protocol) rather than inventing new ones.
 */

export const PROBE_MODES = [
  'recall_first',
  'retrospective_then_current',
  'retrospective',
  'relation',
  'warrant',
  'task',
  'mapping',
  'clarify',
] as const
export type ProbeMode = (typeof PROBE_MODES)[number]

export const RIGHTS_STATUSES = ['research-original', 'user-provided', 'restricted', 'unknown'] as const
export type RightsStatus = (typeof RIGHTS_STATUSES)[number]

export const CODEBOOK_STATUSES = ['provisional', 'active', 'retired'] as const
export type CodebookStatus = (typeof CODEBOOK_STATUSES)[number]

/** OP/ERR/CAUSE codebook entry, trimmed to what the app consumes. */
export interface CodebookEntry {
  id: string
  kind: 'OP' | 'ERR' | 'CAUSE'
  name: string
  definition: string
  status: CodebookStatus
  /** Workbook provenance, preserved verbatim — never used as version authority. */
  workbookVersion: string | null
}

/** A directed edge between two taxonomy nodes, from the workbook's related_ids/parent_ids. */
export interface TaxonomyEdge {
  from: string
  to: string
  /** Where the edge came from: explicit related_ids or a parent_ids hierarchy link. */
  basis: 'related_ids' | 'parent_ids'
}

export interface Ontology {
  ops: CodebookEntry[]
  errs: CodebookEntry[]
  causes: CodebookEntry[]
  edges: {
    allowed: TaxonomyEdge[]
    /** Edge kinds the taxonomy forbids — e.g. an operation can never be a cause. */
    forbidden: string[]
  }
}

export interface ProbeTemplate {
  probeId: string
  targetId: string
  mode: ProbeMode
  primaryTemplate: string
  optionalTemplate: string | null
  evidenceGoal: string
  cueingGuard: string
}

export interface BoundaryItem {
  itemId: string
  pairId: string
  boundaryTested: string
  stem: string
  stimulus: string
  options: string[]
  key: string
  focusOption: string | null
  rightsStatus: RightsStatus
  /** The workbook's verbatim rights_status sentence, preserved as provenance. */
  rightsStatusVerbatim: string
  contentSha256: string
  itemVersion: string
  codingVersion: string
  provisionality: 'original-unvalidated'
}

/** The decision-first probe rule, embedded as data per the spec. */
export interface DecisionProtocol {
  probeRule:
    | 'only_when_next_actions_differ'
  probeRuleStatement: string
  unknownRule: string
  maxProbesPerLoop: number
}

export interface TaxonomyRelease {
  release: string
  generatedAt: string
  source: {
    workbook: string
    sheetsSha256: string
  }
  ontology: Ontology
  probeTemplates: ProbeTemplate[]
  boundaryItems: BoundaryItem[]
  decisionProtocol: DecisionProtocol
}
