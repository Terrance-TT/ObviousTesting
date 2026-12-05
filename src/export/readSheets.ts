import { createRequire } from 'node:module'
import type * as XLSXNS from 'xlsx'
import { ExportValidationError, ErrorCodes } from './errors.ts'

// xlsx ships as CommonJS; require it explicitly so both tsx and vitest
// resolve it the same way.
const XLSX = createRequire(import.meta.url)('xlsx') as typeof XLSXNS

/** A parsed worksheet: header row plus data rows keyed by header name. */
export interface SheetData {
  name: string
  headers: string[]
  rows: Record<string, string | null>[]
}

/**
 * Reads a workbook and extracts the named sheets as header+rows.
 * The workbook's first two rows are title/version banners and the third is
 * often blank; the header row is the first row whose cells are all
 * non-empty snake_case identifiers.
 */
export function readSheets(filePath: string, sheetNames: string[]): Map<string, SheetData> {
  const workbook = XLSX.readFile(filePath, { dense: false })
  const result = new Map<string, SheetData>()
  for (const sheetName of sheetNames) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) {
      throw new ExportValidationError(ErrorCodes.MISSING_SHEET, `Workbook is missing required sheet`, {
        sheet: sheetName,
      })
    }
    result.set(sheetName, parseSheet(sheetName, sheet))
  }
  return result
}

function parseSheet(name: string, sheet: XLSXNS.WorkSheet): SheetData {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, blankrows: false, defval: null })
  const headerRowIndex = rows.findIndex((row) => isHeaderRow(row))
  if (headerRowIndex === -1) {
    throw new ExportValidationError(ErrorCodes.BAD_SHEET_SHAPE, `No header row found in sheet`, { sheet: name })
  }
  const headerRow = rows[headerRowIndex] as unknown[]
  const headers = headerRow.map((cell) => String(cell ?? '').trim())
  const dataRows: Record<string, string | null>[] = []
  for (let i = headerRowIndex + 1; i < rows.length; i++) {
    const raw = rows[i] as unknown[]
    if (!raw || raw.every((cell) => cell === null || String(cell).trim() === '')) continue
    const record: Record<string, string | null> = {}
    headers.forEach((header, col) => {
      const cell = raw[col]
      record[header] = cell === null || cell === undefined ? null : String(cell).trim()
    })
    dataRows.push(record)
  }
  return { name, headers, rows: dataRows }
}

function isHeaderRow(row: unknown): boolean {
  if (!Array.isArray(row)) return false
  const cells = row.filter((cell) => cell !== null && String(cell).trim() !== '')
  if (cells.length === 0) return false
  // Header cells are snake_case identifiers; the workbook also uses bare
  // option letters A–D as column headers.
  return cells.every((cell) => /^[a-z][a-z0-9_]*$/.test(String(cell).trim()) || /^[A-D]$/.test(String(cell).trim()))
}
