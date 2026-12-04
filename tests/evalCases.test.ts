/**
 * AC5 — executable documentation of the committed eval set. Editing
 * scripts/eval-probe-judgment/cases.json cannot silently break the set:
 * the schema, the release-id validation, and the coverage matrix are
 * asserted here, against the same release file the app serves.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getRelease } from '../app/db/items'
import { validateCases, causeLabels, type EvalCase } from '../scripts/eval-probe-judgment/eval'

const release = getRelease()
const cases: EvalCase[] = JSON.parse(readFileSync('scripts/eval-probe-judgment/cases.json', 'utf8'))

describe('eval cases — OD-8/OD-9 labeled set', () => {
  it('parses as a non-empty JSON array of case objects', () => {
    expect(Array.isArray(cases)).toBe(true)
    expect(cases.length).toBeGreaterThan(0)
  })

  it('validates cleanly against the release ontology (schema, ids, labels, coverage)', () => {
    expect(validateCases(cases, release)).toEqual([])
  })

  it('every case carries the full required schema', () => {
    for (const kase of cases) {
      expect(kase.caseId, 'caseId').toEqual(expect.any(String))
      expect(kase.caseId).toMatch(/^(OD8|OD9)-\d+$/)
      expect(kase.source, `${kase.caseId} source`).toEqual(expect.any(String))
      expect(kase.provisionality, `${kase.caseId} provisionality`).toBe('synthetic')
      expect(typeof kase.probeQuestion, `${kase.caseId} probeQuestion`).toBe('string')
      expect(typeof kase.reasoningText, `${kase.caseId} reasoningText`).toBe('string')
      expect(typeof kase.verbatimResponse, `${kase.caseId} verbatimResponse`).toBe('string')
      expect(kase.targetHypotheses, `${kase.caseId} targetHypotheses`).toEqual(expect.any(Array))
      expect(kase.expectedOutcomeClass, `${kase.caseId} expectedOutcomeClass`).toMatch(/^(supported|unresolved)$/)
      // The "labeled" part: the label's justification must be present and non-empty.
      expect(kase.groundTruthRationale?.trim().length ?? 0, `${kase.caseId} rationale`).toBeGreaterThan(0)
    }
  })

  it('harness bounds mirror eval.ts coverageProblems (45-64 cases) — the empty set trips the bounds problem', () => {
    // Mirrors MIN_CASES/MAX_CASES in eval.ts: if either constant drifts apart
    // from this string, the mirrored assertion fails and the drift is caught.
    expect(validateCases([], release).some((p) => p.includes('45-64 cases'))).toBe(true)
  })

  it('OD-9 composition: at least 10 hedged unresolved cases and 8 adversarial out-of-set cases', () => {
    const unresolved = cases.filter((kase) => kase.expectedOutcomeClass === 'unresolved')
    const hedged = unresolved.filter((kase) => !kase.adversarialNonTargetCauseId && kase.verbatimResponse.trim() !== '')
    expect(hedged.length, 'hedged unresolved regression cases for false-support mode 1').toBeGreaterThanOrEqual(10)
    const adversarial = unresolved.filter((kase) => kase.adversarialNonTargetCauseId !== undefined)
    expect(adversarial.length, 'adversarial out-of-set regression cases for false-support mode 2').toBeGreaterThanOrEqual(8)
    // Hedged cases must actually carry hedge vocabulary — they are the hedge rule's regression tests.
    for (const kase of hedged.filter((kase) => kase.caseId.startsWith('OD9-'))) {
      expect(/i think|probably|maybe|perhaps|not sure|not certain|i guess|i suppose|don't know|might have|may have/i.test(kase.verbatimResponse),
        `${kase.caseId} carries hedge cues`).toBe(true)
    }
  })

  it('every adversarial case carries a mustNotClaim guardrail echoed into results rows', () => {
    for (const kase of cases.filter((k) => k.adversarialNonTargetCauseId !== undefined)) {
      expect(kase.mustNotClaim?.trim().length ?? 0, `${kase.caseId} mustNotClaim`).toBeGreaterThan(0)
    }
  })

  it('no case carries a PRT id — workbook PRT ids are never CAUSE ids', () => {
    for (const kase of cases) {
      expect(`${kase.caseId} targets`).not.toContain('PRT-')
      for (const target of kase.targetHypotheses) {
        expect(target).toMatch(/^CAUSE-/)
      }
      if (kase.expectedSupport !== null) {
        expect(kase.expectedSupport).toMatch(/^CAUSE-/)
      }
    }
  })

  it('every targeted and expected id is a live release cause id', () => {
    const labels = causeLabels(release)
    for (const kase of cases) {
      for (const target of kase.targetHypotheses) {
        expect(labels.has(target), `${kase.caseId}: unknown target ${target}`).toBe(true)
      }
      if (kase.expectedSupport !== null) {
        expect(labels.has(kase.expectedSupport), `${kase.caseId}: unknown expectedSupport`).toBe(true)
        expect(kase.targetHypotheses).toContain(kase.expectedSupport)
      }
    }
  })

  it('supported-expectation cases carry a non-null expectedSupport and unresolved cases a null', () => {
    for (const kase of cases) {
      if (kase.expectedOutcomeClass === 'supported') {
        expect(kase.expectedSupport, kase.caseId).not.toBeNull()
      } else {
        expect(kase.expectedSupport, kase.caseId).toBeNull()
      }
    }
  })

  it('coverage matrix: every release cause is targeted with a supported expectation and quoted out-of-set at least once', () => {
    for (const causeId of causeLabels(release).keys()) {
      const targetedWithSupport = cases.filter(
        (kase) => kase.targetHypotheses.includes(causeId) && kase.expectedOutcomeClass === 'supported',
      )
      expect(targetedWithSupport.length, `${causeId} supported-expectation coverage`).toBeGreaterThanOrEqual(1)
      const adversarial = cases.filter((kase) => kase.adversarialNonTargetCauseId === causeId)
      expect(adversarial.length, `${causeId} adversarial out-of-set coverage`).toBeGreaterThanOrEqual(1)
    }
  })

  it('coverage matrix: at least four unresolved-expectation cases, spanning empty, explicit unsure, and hedged responses', () => {
    const unresolved = cases.filter((kase) => kase.expectedOutcomeClass === 'unresolved')
    expect(unresolved.length).toBeGreaterThanOrEqual(4)
    expect(unresolved.some((kase) => kase.verbatimResponse.trim() === '')).toBe(true)
    expect(unresolved.some((kase) => /not sure|do not remember|don't know/i.test(kase.verbatimResponse))).toBe(true)
  })

  it('at least one case maps from each usable PROBE_Benchmark row and provenance stays synthetic', () => {
    const sources = new Set(cases.map((kase) => kase.source))
    for (const mapped of ['PB-06', 'PB-07', 'PB-03', 'PB-05', 'PB-10']) {
      expect([...sources].some((source) => source.endsWith(mapped)), `${mapped} mapped or noted`).toBe(true)
    }
  })
})
