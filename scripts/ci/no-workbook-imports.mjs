#!/usr/bin/env node
/**
 * Workbook isolation check: no module under app/ may import or open the
 * workbook — the app consumes only the validated release file. Grep-level
 * check run in CI (spec deliverable: "a hotfix reads a sheet directly 'just
 * this once'" must be impossible to sneak in).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const APP_DIR = 'app'
const FORBIDDEN = [
  /from\s+['"]xlsx['"]/, // the workbook reader library
  /require\(['"]xlsx['"]\)/,
  /\.xlsx/i, // workbook files by extension
  /art_rDU1EzIf/, // the workbook's artifact id
  /SAT_Reading_Diagnostic_Taxonomy/i, // the workbook by name
]

function walk(dir) {
  return statSync(dir).isDirectory()
    ? readdirSync(dir).flatMap((entry) => walk(join(dir, entry)))
    : [dir]
}

const offenders = walk(APP_DIR)
  .filter((file) => /\.(ts|tsx|js|jsx|mjs)$/.test(file))
  .filter((file) => {
    const content = readFileSync(file, 'utf8')
    return FORBIDDEN.some((pattern) => pattern.test(content))
  })

if (offenders.length > 0) {
  console.error('Workbook isolation violated — these app modules reference the workbook:')
  for (const file of offenders) {
    console.error(`  ${file}`)
  }
  process.exit(1)
}
console.log('Workbook isolation check passed: app/ references no workbook source.')
