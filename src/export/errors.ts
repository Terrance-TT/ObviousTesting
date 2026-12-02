/**
 * Named validation errors. The export pipeline fails loudly: every rejection
 * carries a code, the sheet/row it came from, and a human-readable detail.
 */
export class ExportValidationError extends Error {
  readonly code: string
  readonly context: Record<string, unknown>

  constructor(code: string, message: string, context: Record<string, unknown> = {}) {
    super(`[${code}] ${message} ${JSON.stringify(context)}`)
    this.name = 'ExportValidationError'
    this.code = code
    this.context = context
  }
}

export const ErrorCodes = {
  MISSING_FIELD: 'MISSING_FIELD',
  DUPLICATE_ID: 'DUPLICATE_ID',
  OFF_ENUM: 'OFF_ENUM',
  UNRESOLVED_REFERENCE: 'UNRESOLVED_REFERENCE',
  BAD_SEMVER: 'BAD_SEMVER',
  BAD_SHA256: 'BAD_SHA256',
  BAD_SHEET_SHAPE: 'BAD_SHEET_SHAPE',
  MISSING_SHEET: 'MISSING_SHEET',
  EMPTY_SHEET: 'EMPTY_SHEET',
  FORBIDDEN_EDGE: 'FORBIDDEN_EDGE',
} as const
