import { describe, expect, it } from 'vitest'
import { shouldProbe } from '../app/analysis/shouldProbe'
import { composeFeedbackText } from '../app/analysis/composeFeedback'
import { FixtureAnalysisAdapter, FIXTURE_PROBE_JUDGMENT_VERSION, fixtureProbeJudgment } from '../app/analysis/fixture'
import type { HypothesisDraft, RunDraft, ProbeJudgmentInput, AnalyzeInput } from '../app/analysis/types'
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

describe('fixture probe judgment (OD-7)', () => {
  const release: TaxonomyRelease = getRelease()
  const adapter = new FixtureAnalysisAdapter()
  const targets = [
    { causeId: 'CAUSE-TRANSIENT-EXECUTION-SLIP', label: 'Temporary execution slip' },
    { causeId: 'CAUSE-UNSTABLE-DIRECTION-MODEL', label: 'Unstable relationship-direction model' },
  ]

  function probeInput(response: string): ProbeJudgmentInput {
    return {
      probeQuestion: 'What did you understand this part to mean when you first read it?',
      verbatimResponse: response,
      reasoningText: 'I picked B because the second speaker accepts the benefit.',
      targetHypotheses: targets,
      release,
    }
  }

  it('exports its judgment version constant', () => {
    expect(FIXTURE_PROBE_JUDGMENT_VERSION).toBe('fixture-probe-1.1.1')
  })

  it('supports the targeted cause the response names by a label keyword', async () => {
    expect(await adapter.judgeProbeSupport(probeInput('I had the direction of the relationship backwards.'))).toBe(
      'CAUSE-UNSTABLE-DIRECTION-MODEL',
    )
    expect(await adapter.judgeProbeSupport(probeInput('It was just a slip in the moment.'))).toBe(
      'CAUSE-TRANSIENT-EXECUTION-SLIP',
    )
  })

  it('names a cause by its id too', async () => {
    expect(
      await adapter.judgeProbeSupport(probeInput('I think this matches CAUSE-TRANSIENT-EXECUTION-SLIP.')),
    ).toBe('CAUSE-TRANSIENT-EXECUTION-SLIP')
  })

  it('stays unresolved on an empty, ambiguous or off-topic response', async () => {
    expect(await adapter.judgeProbeSupport(probeInput('   '))).toBeNull()
    expect(await adapter.judgeProbeSupport(probeInput('I thought both speakers agreed on the produce part.'))).toBeNull()
    expect(await adapter.judgeProbeSupport(probeInput('Not sure, honestly.'))).toBeNull()
  })

  it('is deterministic: same input, same judgment', async () => {
    for (const response of ['I had the direction wrong.', 'A slip in the moment.', 'No idea.']) {
      const once = await adapter.judgeProbeSupport(probeInput(response))
      const again = await adapter.judgeProbeSupport(probeInput(response))
      expect(again).toBe(once)
    }
    expect(fixtureProbeJudgment(probeInput('I had the direction wrong.'))).toBe('CAUSE-UNSTABLE-DIRECTION-MODEL')
  })

  it('never emits an id outside the targeted set', async () => {
    const inSet = new Set(targets.map((t) => t.causeId))
    for (const response of ['direction', 'slip', 'execution', 'unstable model', 'frequency treated as proof', '']) {
      const judged = await adapter.judgeProbeSupport(probeInput(response))
      expect(judged === null || inSet.has(judged)).toBe(true)
    }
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
    uploadId: null,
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

  it('renders the breakdown between got-right and repair, with quotes when present (OD-12)', () => {
    const text = composeFeedbackText({
      acknowledgement: 'You tracked both speakers.',
      repair: 'Recheck the attribution.',
      transfer: 'Try the paired item.',
      breakdown: {
        location: 'You took the agreement as unconditional.',
        why: 'The keyed answer turns on the attribution.',
        reflectionQuote: 'I picked B.',
        passageCitation: 'the second speaker',
      },
    })
    const order = [
      'You tracked both speakers.',
      'started to break down',
      'Why it fails',
      'You wrote',
      'The passage',
      'Recheck the attribution.',
      'Carry this forward',
      'provisional',
    ].map((needle) => text.indexOf(needle))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(text).toContain('provisional')
  })

  it('renders an unverified breakdown unknown-safe: prose stays, quotes drop out', () => {
    const text = composeFeedbackText({
      acknowledgement: 'You tracked both speakers.',
      repair: 'Recheck the attribution.',
      transfer: 'Try the paired item.',
      breakdown: {
        location: 'You took the agreement as unconditional.',
        why: 'The keyed answer turns on the attribution.',
        reflectionQuote: null,
        passageCitation: null,
      },
    })
    expect(text).toContain('You took the agreement as unconditional.')
    expect(text).not.toContain('You wrote:')
    expect(text).not.toContain('The passage:')
    expect(text).toContain('provisional')
  })

  it('always carries the provisional disclaimer, breakdown or not', () => {
    const withBreakdown = composeFeedbackText({
      acknowledgement: 'a',
      repair: 'r',
      transfer: 't',
      breakdown: { location: 'l', why: 'w', reflectionQuote: null, passageCitation: null },
    })
    const legacy = composeFeedbackText({ acknowledgement: 'a', repair: 'r', transfer: 't' })
    expect(withBreakdown).toContain('provisional')
    expect(legacy).toContain('provisional')
  })
})

describe('fixture adapter — breakdown reference case (OD-12)', () => {
  const release: TaxonomyRelease = getRelease()

  function input(letter: string, isCorrect: boolean, releaseOverride?: TaxonomyRelease): AnalyzeInput {
    return {
      reflectionText: 'I picked B because the second speaker accepts the benefit.',
      item: {
        itemId: 'B01',
        pairId: 'PAIR-VOICE-STANCE-1',
        boundaryTested: 'OP-VOICE vs OP-STANCE',
        stem: 'stem',
        stimulus: 'The second speaker credits exercise for the benefit the first speaker describes.',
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
        uploadId: null,
      },
      selected: letter,
      isCorrect,
      release: releaseOverride ?? release,
      probeTemplates: release.probeTemplates,
    }
  }

  it('emits a breakdown with verified quotes on a wrong pick', async () => {
    const draft = await new FixtureAnalysisAdapter().analyze(input('B', false))
    const breakdown = draft.feedback?.breakdown
    expect(breakdown).not.toBeNull()
    // Verified by construction: each quote is a verbatim substring of its source.
    expect(input('B', false).reflectionText).toContain(breakdown!.reflectionQuote ?? '')
    expect(input('B', false).item.stimulus).toContain(breakdown!.passageCitation ?? '')
  })

  it('emits no breakdown for a correct pick (nothing diverged)', async () => {
    const draft = await new FixtureAnalysisAdapter().analyze(input('A', true))
    expect(draft.feedback?.breakdown).toBeNull()
  })

  it('pins the fixture prompt version at 1.1.0 (shape changed with OD-12)', async () => {
    const draft = await new FixtureAnalysisAdapter().analyze(input('B', false))
    expect(draft.promptVersion).toBe('fixture-1.1.0')
  })
})
