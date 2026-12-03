import { describe, expect, it } from 'vitest'
import { shouldProbe } from '../app/analysis/shouldProbe'
import { composeFeedbackText } from '../app/analysis/composeFeedback'
import { FixtureAnalysisAdapter } from '../app/analysis/fixture'
import type { HypothesisDraft, RunDraft } from '../app/analysis/types'
import { getRelease } from '../app/db/items'
import type { TaxonomyRelease } from '../src/export/types'

function hypothesis(overrides: Partial<HypothesisDraft> = {}): HypothesisDraft {
  return {
    causeId: 'CAUSE-TRANSIENT-EXECUTION-SLIP',
    status: 'live',
    evidenceSpanIds: ['span-1'],
    decisionIfSupported: 'Run a relation probe.',
    ...overrides,
  }
}

function run(hypotheses: HypothesisDraft[]): RunDraft {
  return {
    status: 'complete',
    modelId: 'test',
    promptVersion: 'test-1',
    evidenceSpans: [],
    steps: [],
    hypotheses,
    feedback: null,
    scopeLimit: null,
    observedErr: null,
    error: null,
  }
}

describe('shouldProbe — the decision-first gate', () => {
  it('is false with one live hypothesis', () => {
    expect(shouldProbe(run([hypothesis()]))).toBe(false)
  })

  it('is false with two live hypotheses whose next actions are identical', () => {
    expect(
      shouldProbe(
        run([
          hypothesis({ causeId: 'A', decisionIfSupported: 'Do X.' }),
          hypothesis({ causeId: 'B', decisionIfSupported: 'Do X.' }),
        ]),
      ),
    ).toBe(false)
  })

  it('is true with two live hypotheses whose next actions differ', () => {
    expect(
      shouldProbe(
        run([
          hypothesis({ causeId: 'A', decisionIfSupported: 'Do X.' }),
          hypothesis({ causeId: 'B', decisionIfSupported: 'Do Y.' }),
        ]),
      ),
    ).toBe(true)
  })

  it('ignores eliminated hypotheses even when next actions differ', () => {
    expect(
      shouldProbe(
        run([
          hypothesis({ causeId: 'A', status: 'eliminated', decisionIfSupported: 'Do X.' }),
          hypothesis({ causeId: 'B', status: 'eliminated', decisionIfSupported: 'Do Y.' }),
          hypothesis(),
        ]),
      ),
    ).toBe(false)
  })
})

describe('fixture adapter — deterministic pre-computed runs', () => {
  const release: TaxonomyRelease = getRelease()
  const item = {
    itemId: 'B01',
    pairId: 'PAIR-VOICE-STANCE-1',
    boundaryTested: 'OP-VOICE vs OP-STANCE',
    stem: 'stem',
    stimulus: 'stimulus',
    options: '["a","b","c","d"]',
    answerKey: 'A',
    focusOption: 'B',
    rightsStatus: 'research-original',
    rightsStatusVerbatim: 'verbatim',
    contentSha256: 'hash',
    itemVersion: '0.3.0',
    codingVersion: '0.1',
    provisionality: 'original-unvalidated',
    releaseVersion: '1.0.0',
  }

  function input(selected: string, isCorrect: boolean, withRelease: TaxonomyRelease = release) {
    return {
      reflectionText: 'I picked B because the second speaker accepts the benefit.',
      item,
      selected,
      isCorrect,
      release: withRelease,
      probeTemplates: withRelease.probeTemplates,
    }
  }

  it('gives a wrong pick two live hypotheses with differing next actions → probe', async () => {
    const draft = await new FixtureAnalysisAdapter().analyze(input('B', false))
    const live = draft.hypotheses.filter((h) => h.status === 'live')
    expect(live.length).toBe(2)
    expect(new Set(live.map((h) => h.decisionIfSupported)).size).toBe(2)
    expect(shouldProbe(draft)).toBe(true)
  })

  it('gives a correct pick one live hypothesis → no probe', async () => {
    const draft = await new FixtureAnalysisAdapter().analyze(input('A', true))
    expect(draft.hypotheses.filter((h) => h.status === 'live').length).toBe(1)
    expect(shouldProbe(draft)).toBe(false)
  })

  it('is deterministic: identical input produces an identical draft', async () => {
    const adapter = new FixtureAnalysisAdapter()
    expect(JSON.stringify(await adapter.analyze(input('B', false)))).toBe(
      JSON.stringify(await adapter.analyze(input('B', false))),
    )
  })

  it('uses only cause ids from the release ontology', async () => {
    const draft = await new FixtureAnalysisAdapter().analyze(input('B', false))
    const causeIds = new Set(release.ontology.causes.map((c) => c.id))
    for (const h of draft.hypotheses) {
      expect(causeIds.has(h.causeId)).toBe(true)
    }
  })

  it('emits a deterministic observed ERR per wrong pick, from the release ontology (OD-6 D1)', async () => {
    const errIds = new Set(release.ontology.errs.map((e) => e.id))
    for (const letter of ['B', 'C', 'D']) {
      const draft = await new FixtureAnalysisAdapter().analyze(input(letter, false))
      expect(draft.observedErr).not.toBeNull()
      expect(errIds.has(draft.observedErr!.errId)).toBe(true)
      // Deterministic: the same pick classifies the same way every time.
      const again = await new FixtureAnalysisAdapter().analyze(input(letter, false))
      expect(again.observedErr).toEqual(draft.observedErr)
    }
  })

  it('emits null for a correct pick and for a release with no ERRs', async () => {
    expect((await new FixtureAnalysisAdapter().analyze(input('A', true))).observedErr).toBeNull()
    const noErrsRelease = { ...release, ontology: { ...release.ontology, errs: [] } } as TaxonomyRelease
    const draft = await new FixtureAnalysisAdapter().analyze(input('B', false, noErrsRelease))
    expect(draft.observedErr).toBeNull()
  })
})

describe('composeFeedbackText', () => {
  it('acknowledges valid reasoning before the correction and carries the provisional label', () => {
    const text = composeFeedbackText({
      acknowledgement: 'You tracked both speakers.',
      repair: 'Recheck the attribution.',
      transfer: 'Try the paired item.',
    })
    expect(text.indexOf('You tracked both speakers.')).toBeLessThan(text.indexOf('Recheck the attribution.'))
    expect(text).toContain('provisional')
  })
})
