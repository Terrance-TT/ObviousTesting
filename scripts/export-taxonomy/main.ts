import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { extractRelease } from '../../src/export/extract.ts'
import { readSheets } from '../../src/export/readSheets.ts'

/**
 * One-way taxonomy export: reads the workbook, validates, emits the release
 * file. Never writes back to the workbook. The release version is set
 * deliberately here — bumping it is a human act.
 */

const RELEASE_VERSION = '1.0.0'
const WORKBOOK_ID = 'fl_danV4ZRt'

const workbookPath = process.argv[2]
if (!workbookPath) {
  console.error('Usage: tsx scripts/export-taxonomy/main.ts <workbook.xlsx>')
  console.error(`Emits releases/taxonomy-v${RELEASE_VERSION}.json`)
  process.exit(1)
}

const sheets = readSheets(resolve(workbookPath), [
  'OP_Codebook',
  'ERR_Codebook',
  'CAUSE_Codebook',
  'OP_ID_Crosswalk',
  'ERR_ID_Crosswalk',
  'PROBE_Templates',
  'Boundary_Items',
  'Decision_Protocol',
])

const release = extractRelease(sheets, { release: RELEASE_VERSION, workbookId: WORKBOOK_ID })

const outPath = resolve('releases', `taxonomy-v${RELEASE_VERSION}.json`)
mkdirSync(dirname(outPath), { recursive: true })
writeFileSync(outPath, JSON.stringify(release, null, 2) + '\n')

const fileSha = createHash('sha256').update(readFileSync(outPath)).digest('hex')
console.log(`Release written: ${outPath}`)
console.log(`  release:      ${release.release}`)
console.log(`  sheetsSha256: ${release.source.sheetsSha256}`)
console.log(`  fileSha256:   ${fileSha}`)
console.log(
  `  ops=${release.ontology.ops.length} errs=${release.ontology.errs.length} causes=${release.ontology.causes.length} edges=${release.ontology.edges.allowed.length} probes=${release.probeTemplates.length} items=${release.boundaryItems.length}`,
)
