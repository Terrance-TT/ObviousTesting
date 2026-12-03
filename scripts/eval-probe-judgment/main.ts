/**
 * OD-8: labeled evaluation of Kimi's probe-judgment accuracy.
 *
 * Runs the committed labeled eval set (cases.json) through a selected
 * AnalysisAdapter and writes one results row per case plus a console summary.
 * This script never touches the database: it imports no DB module, opens no
 * store, and writes no rows — the eval produces research rows only, and the
 * probe_turns_no_update trigger is never in play. The release file is read
 * directly (the seed.ts pattern) rather than via getRelease(), because that
 * accessor lives in the DB layer's import graph.
 *
 * Contract (matches the production caller, probeRespond.ts): for each case the
 * targeted set and student-facing labels come from the release ontology, the
 * adapter's never-throw judgment is classified against the case's label, and
 * every failure — HTTP, parse, an out-of-set id — is a recorded row with a
 * failure reason, never a crash. HTTP 429 is retried once with backoff.
 *
 * Usage:
 *   npm run eval:probe-judgment [-- --adapter=kimi|fixture] [-- --cases=<path>] [-- --out=<path>]
 *
 * With no --adapter flag, the adapter resolves from the environment: a Kimi
 * key (KIMI_API_KEY or SECRET_KIMI_API_KEY) selects the live Kimi adapter;
 * with no key the script refuses rather than silently substituting the
 * deterministic fixture (that control runs only when asked for).
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { KimiAnalysisAdapter, kimiApiKeyFromEnv, KIMI_PROBE_PROMPT_VERSION } from '../../app/analysis/kimi.ts'
import { FixtureAnalysisAdapter, FIXTURE_PROBE_JUDGMENT_VERSION } from '../../app/analysis/fixture.ts'
import type { AnalysisAdapter } from '../../app/analysis/types.ts'
import type { TaxonomyRelease } from '../../src/export/types.ts'
import { judgeCase, summarize, formatSummary, validateCases, type AdapterKind, type EvalCase, type EvalRow, type ResponseCapture } from './eval.ts'

const DEFAULT_CASES_PATH = 'scripts/eval-probe-judgment/cases.json'
const DEFAULT_RELEASE_PATH = 'releases/taxonomy-v1.1.0.json'
const DEFAULT_OUT_PATH = 'scripts/eval-probe-judgment/results-kimi.json'
const KIMI_MODEL_ID = 'kimi-k2.6'

function parseFlags(argv: string[]): { cases: string; adapter: 'kimi' | 'fixture' | null; out: string } {
  let cases = DEFAULT_CASES_PATH
  let adapter: 'kimi' | 'fixture' | null = null
  let out = DEFAULT_OUT_PATH
  for (const arg of argv) {
    if (arg.startsWith('--cases=')) cases = arg.slice('--cases='.length)
    else if (arg.startsWith('--out=')) out = arg.slice('--out='.length)
    else if (arg.startsWith('--adapter=')) {
      const value = arg.slice('--adapter='.length)
      if (value !== 'kimi' && value !== 'fixture') {
        console.error(`Refusing to run: unknown --adapter value "${value}" (expected kimi or fixture).`)
        process.exit(1)
      }
      adapter = value
    } else {
      console.error(`Refusing to run: unrecognized argument "${arg}".`)
      process.exit(1)
    }
  }
  return { cases, adapter, out }
}

function loadRelease(): TaxonomyRelease {
  const path = resolve(process.env.ORBIT_TAXONOMY_RELEASE ?? DEFAULT_RELEASE_PATH)
  const release = JSON.parse(readFileSync(path, 'utf8')) as TaxonomyRelease
  if (!release.release || !Array.isArray(release.ontology?.causes)) {
    console.error(`Refusing to run: ${path} is not a taxonomy release file.`)
    process.exit(1)
  }
  return release
}

interface ResolvedAdapter {
  adapter: AnalysisAdapter
  kind: AdapterKind
  modelId: string
  promptVersion: string
  /** When set, wraps the adapter's fetch to capture each response for row annotation. */
  capture?: ResponseCapture
}

function resolveAdapter(kindFlag: 'kimi' | 'fixture' | null): ResolvedAdapter {
  if (kindFlag === 'fixture') {
    return {
      adapter: new FixtureAnalysisAdapter(),
      kind: 'fixture',
      modelId: 'fixture-deterministic-v1',
      promptVersion: FIXTURE_PROBE_JUDGMENT_VERSION,
    }
  }
  const key = kimiApiKeyFromEnv()
  if (!key) {
    console.error(
      kindFlag === 'kimi'
        ? 'Refusing to run: --adapter=kimi was requested but no Kimi API key is set. Set KIMI_API_KEY (or SECRET_KIMI_API_KEY).'
        : 'Refusing to run: no Kimi API key found (set KIMI_API_KEY, or SECRET_KIMI_API_KEY), or pass --adapter=fixture explicitly for the offline control. The deterministic fixture is never substituted silently.',
    )
    process.exit(1)
  }
  // The adapter's fetchImpl seam doubles as the eval's observation point: every
  // response status and body is captured so a null judgment can be explained.
  // The response is cloned before reading — the adapter needs the original body.
  const capture: ResponseCapture = { status: null, body: null }
  const fetchImpl: typeof fetch = async (url, init) => {
    const response = await fetch(url, init)
    const clone = response.clone()
    capture.status = response.status
    capture.body = await clone.text().catch(() => null)
    return response
  }
  return { adapter: new KimiAnalysisAdapter({ apiKey: key, fetchImpl }), kind: 'kimi', modelId: KIMI_MODEL_ID, promptVersion: KIMI_PROBE_PROMPT_VERSION, capture }
}

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2))
  const release = loadRelease()

  const casesPath = resolve(flags.cases)
  if (!existsSync(casesPath)) {
    console.error(`Refusing to run: cases file not found at ${casesPath}.`)
    process.exit(1)
  }
  let cases: unknown
  try {
    cases = JSON.parse(readFileSync(casesPath, 'utf8'))
  } catch (error) {
    console.error(`Refusing to run: cases file at ${casesPath} is not valid JSON (${error instanceof Error ? error.message : String(error)}).`)
    process.exit(1)
  }
  const problems = validateCases(cases, release)
  if (problems.length > 0) {
    console.error(`Refusing to run: ${casesPath} failed validation against the release ontology:`)
    for (const problem of problems) console.error(`  - ${problem}`)
    process.exit(1)
  }
  const evalCases = cases as EvalCase[]

  const resolved = resolveAdapter(flags.adapter)
  console.log(`Eval set: ${evalCases.length} cases from ${casesPath}`)
  console.log(`Adapter: ${resolved.kind} (${resolved.modelId}), prompt ${resolved.promptVersion}`)

  const rows: EvalRow[] = []
  for (const [index, kase] of evalCases.entries()) {
    const row = await judgeCase({
      adapter: resolved.adapter,
      kase,
      release,
      adapterKind: resolved.kind,
      modelId: resolved.modelId,
      promptVersion: resolved.promptVersion,
      capture: resolved.capture,
    })
    rows.push(row)
    console.log(`  [${index + 1}/${evalCases.length}] ${row.caseId}: ${row.outcomeClass}${row.failureReason ? ` (${row.failureReason})` : ''}`)
  }

  const summary = summarize(rows, release)
  const report = {
    adapterKind: resolved.kind,
    modelId: resolved.modelId,
    promptVersion: resolved.promptVersion,
    casesPath: casesPath,
    releaseVersion: release.release,
    ranAt: new Date().toISOString(),
    summary,
    sampleSizeCaveat: formatSummary(summary, { adapterKind: resolved.kind, modelId: resolved.modelId, promptVersion: resolved.promptVersion }).split('\n').slice(-2)[0],
    rows,
  }
  const outPath = resolve(flags.out)
  mkdirSync(resolve(outPath, '..'), { recursive: true })
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n')

  console.log('')
  console.log(formatSummary(summary, { adapterKind: resolved.kind, modelId: resolved.modelId, promptVersion: resolved.promptVersion }))
  console.log(`Results written: ${outPath}`)
}

main().catch((error) => {
  console.error('Eval run failed:', error instanceof Error ? error.message : String(error))
  process.exit(1)
})
