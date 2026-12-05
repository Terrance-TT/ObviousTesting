import { describe, expect, it } from 'vitest'
import {
  KimiAnalysisAdapter,
  KIMI_PROMPT_VERSION,
  KIMI_PROBE_PROMPT_VERSION,
  KIMI_DEFAULT_MODEL_ID,
  KIMI_DEFAULT_TIMEOUT_MS,
  kimiApiKeyFromEnv,
  kimiTimeoutMsFromEnv,
  parseModelDraft,
  normalizeForQuoteMatch,
  parseProbeJudgment,
  probeJudgeSystemPrompt,
  probeJudgeUserPrompt,
  systemPrompt,
  userPrompt,
} from '../app/analysis/kimi'
import { resolveAnalysisAdapter } from '../app/analysis/resolve'
import { FixtureAnalysisAdapter, fixtureProbeJudgment } from '../app/analysis/fixture'
import { shouldProbe } from '../app/analysis/shouldProbe'
import { getRelease } from '../app/db/items'
import type { AnalyzeInput, ProbeJudgmentInput } from '../app/analysis/types'
import type { TaxonomyRelease } from '../src/export/types'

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

function input(): AnalyzeInput {
  return {
    reflectionText: 'I picked B because the second speaker accepts the benefit.',
    item,
    selected: 'B',
    isCorrect: false,
    release,
    probeTemplates: release.probeTemplates,
  }
}

/** A well-formed model response for the seed item — two live hypotheses with differing next actions. */
function validModelContent(): string {
  return JSON.stringify({
    evidenceSpans: [
      { id: 'span-1', quote: 'the second speaker accepts the benefit', basis: 'Stated reason.' },
    ],
    steps: [
      { stepId: 'step-1', description: 'Read the reflection.', evidenceSpanIds: ['span-1'] },
    ],
    hypotheses: [
      {
        causeId: release.ontology.causes[0]!.id,
        status: 'live',
        evidenceSpanIds: ['span-1'],
        decisionIfSupported: 'Run the relation probe.',
      },
      {
        causeId: release.ontology.causes[1]!.id,
        status: 'live',
        evidenceSpanIds: ['span-1'],
        decisionIfSupported: 'Rerun an immediate recall check.',
      },
    ],
    feedback: {
      acknowledgement: 'You tracked who claimed what.',
      repair: 'Recheck the attribution.',
      transfer: 'Try the paired item.',
      breakdown: {
        location: 'You took the second speaker’s agreement as unconditional.',
        why: 'The keyed answer turns on the attribution, which your selection does not carry.',
        reflectionQuote: 'the second speaker accepts the benefit',
        passageCitation: 'stimulus',
      },
    },
    scopeLimit: 'Reflection was brief.',
  })
}

function okResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { content } }] }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

function mockFetch(body: unknown, status = 200): { fetchImpl: typeof fetch; calls: Array<{ url: string; init: RequestInit }> } {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetchImpl = (async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    if (status >= 400) {
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
    }
    return okResponse(typeof body === 'string' ? body : JSON.stringify(body))
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe('KimiAnalysisAdapter — mocked HTTP contract', () => {
  it('sends the verified request shape: POST /chat/completions with Bearer auth', async () => {
    const { fetchImpl, calls } = mockFetch(validModelContent())
    const adapter = new KimiAnalysisAdapter({ apiKey: 'test-key', fetchImpl })
    await adapter.analyze(input())
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.moonshot.ai/v1/chat/completions')
    const headers = new Headers(calls[0]!.init.headers)
    expect(headers.get('Authorization')).toBe('Bearer test-key')
    expect(headers.get('Content-Type')).toBe('application/json')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.model).toBe(KIMI_DEFAULT_MODEL_ID)
    expect(body.messages[0].role).toBe('system')
    expect(body.messages[1].role).toBe('user')
  })

  it('stamps model id and prompt version on a complete draft', async () => {
    const { fetchImpl } = mockFetch(validModelContent())
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', modelId: 'kimi-test-model', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('complete')
    expect(draft.modelId).toBe('kimi-test-model')
    expect(draft.promptVersion).toBe(KIMI_PROMPT_VERSION)
    expect(draft.error).toBeNull()
  })

  it('produces a RunDraft that feeds shouldProbe: two live hypotheses with differing actions → true', async () => {
    const { fetchImpl } = mockFetch(validModelContent())
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.hypotheses.filter((h) => h.status === 'live')).toHaveLength(2)
    expect(shouldProbe(draft)).toBe(true)
  })

  it('validates evidence span references: unknown span id → failed draft, never a silent accept', async () => {
    const bad = validModelContent().replace('"span-1"]}', '"span-999"]}') // break step's span ref
    const { fetchImpl } = mockFetch(bad)
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('failed')
    expect(draft.modelId).toBe(KIMI_DEFAULT_MODEL_ID)
    expect(draft.promptVersion).toBe(KIMI_PROMPT_VERSION)
    expect(draft.error).toContain('unknown evidence span')
  })

  it('rejects invented cause ids not in the release ontology', async () => {
    const bad = validModelContent().replace(release.ontology.causes[0]!.id, 'CAUSE-MADE-UP')
    const { fetchImpl } = mockFetch(bad)
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('failed')
    expect(draft.error).toContain('not in the release ontology')
  })

  it('rejects off-enum hypothesis status', async () => {
    const bad = validModelContent().replace('"status":"live"', '"status":"maybe"')
    const { fetchImpl } = mockFetch(bad)
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('failed')
    expect(draft.error).toContain('off-enum')
  })

  it('carries a valid observed ERR classification through to the draft (OD-6 D1)', async () => {
    const errId = release.ontology.errs[0]!.id
    const content = validModelContent().replace(
      '"scopeLimit":',
      `"observedErr": { "errId": "${errId}", "evidenceSpanIds": ["span-1"] }, "scopeLimit":`,
    )
    const { fetchImpl } = mockFetch(content)
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('complete')
    expect(draft.observedErr).toEqual({ errId, evidenceSpanIds: ['span-1'] })
  })

  it('rejects an invented err id not in the release ontology', async () => {
    const content = validModelContent().replace(
      '"scopeLimit":',
      '"observedErr": { "errId": "ERR-MADE-UP" }, "scopeLimit":',
    )
    const { fetchImpl } = mockFetch(content)
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('failed')
    expect(draft.error).toContain('not in the release ontology')
  })

  it('treats a null or absent observedErr as the legitimate unclassifiable outcome', async () => {
    const { fetchImpl } = mockFetch(validModelContent()) // no observedErr field at all
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('complete')
    expect(draft.observedErr).toBeNull()
  })

  it('the system prompt defines observedErr and the user prompt carries the ERR codebook', () => {
    expect(systemPrompt()).toContain('"observedErr"')
    const prompt = userPrompt(input())
    expect(prompt).toContain('ERR CODEBOOK')
    for (const err of release.ontology.errs) {
      expect(prompt).toContain(err.id)
    }
  })

  it('converts an HTTP error into a failed draft carrying the model id and prompt version', async () => {
    const { fetchImpl } = mockFetch({ error: 'rate limit' }, 429)
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('failed')
    expect(draft.modelId).toBe(KIMI_DEFAULT_MODEL_ID)
    expect(draft.promptVersion).toBe(KIMI_PROMPT_VERSION)
    expect(draft.error).toContain('429')
  })

  it('converts a non-JSON model reply into a failed draft', async () => {
    const { fetchImpl } = mockFetch('I cannot answer that.')
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('failed')
    expect(draft.error).toContain('no JSON object')
  })

  it('passes an AbortSignal timeout to the chat-completions call (OD-11)', async () => {
    const { fetchImpl, calls } = mockFetch(validModelContent())
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl, timeoutMs: 5_000 })
    await adapter.analyze(input())
    const signal = calls[0]!.init.signal as AbortSignal
    expect(signal).toBeInstanceOf(AbortSignal)
    expect(signal.aborted).toBe(false) // still pending at call time; fires after timeoutMs
  })

  it('converts a hung provider call into a failed draft carrying model id and prompt version (OD-11)', async () => {
    // A fetchImpl that mimics a hung connection: rejects when the adapter's
    // abort signal fires, never resolves on its own.
    const hangingFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason)
          return
        }
        signal?.addEventListener('abort', () => reject(signal.reason))
      })
    }) as typeof fetch
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl: hangingFetch, timeoutMs: 50 })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('failed')
    expect(draft.modelId).toBe(KIMI_DEFAULT_MODEL_ID)
    expect(draft.promptVersion).toBe(KIMI_PROMPT_VERSION)
    expect(draft.error).toContain('aborted')
    // The failed draft is retryable-shaped: no partial data, nothing silently repaired.
    expect(draft.evidenceSpans).toEqual([])
    expect(draft.hypotheses).toEqual([])
    expect(draft.feedback).toBeNull()
  })

  it('bounds the probe-judgment call with the same timeout and resolves to unresolved on hang (OD-11)', async () => {
    let aborted = false
    const hangingFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => {
          aborted = true
          reject(signal.reason)
        })
      })
    }) as typeof fetch
    const targeted = [{ causeId: 'CAUSE-TRANSIENT-EXECUTION-SLIP', label: 'Temporary execution slip' }]
    const probeInput: ProbeJudgmentInput = {
      probeQuestion: 'q',
      verbatimResponse: 'r',
      reasoningText: 'reasoning',
      targetHypotheses: targeted,
      release,
    }
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl: hangingFetch, timeoutMs: 50 })
    const judged = await adapter.judgeProbeSupport(probeInput)
    expect(aborted).toBe(true)
    expect(judged).toBeNull()
  })

  it('strips markdown fences around the JSON', async () => {
    const fenced = '```json\n' + validModelContent() + '\n```'
    const { fetchImpl } = mockFetch(fenced)
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl })
    const draft = await adapter.analyze(input())
    expect(draft.status).toBe('complete')
  })

  it('the prompt instructs the model it may hold two competing hypotheses open with per-hypothesis next actions', () => {
    const prompt = systemPrompt()
    expect(prompt).toContain('TWO competing hypotheses')
    expect(prompt).toContain('decisionIfSupported')
    expect(prompt).toContain('differ')
  })

  it('the user prompt includes the reflection verbatim and the cause codebook', () => {
    const prompt = userPrompt(input())
    expect(prompt).toContain('I picked B because the second speaker accepts the benefit.')
    for (const cause of release.ontology.causes) {
      expect(prompt).toContain(cause.id)
    }
  })

  it('the system prompt defines the breakdown with quote discipline and length limits (OD-12)', () => {
    const system = systemPrompt()
    expect(system).toContain('"breakdown"')
    expect(system).toContain('reflectionQuote')
    expect(system).toContain('passageCitation')
    // Verbatim-quote discipline for both quote fields.
    expect(system).toContain('exact substring of the reflection')
    expect(system).toContain('exact substring of the passage')
    // Merge + length-limit rules.
    expect(system).toContain('Merge "what to repair"')
    expect(system).toContain('2–3 sentences')
  })

  it('the user prompt grounds the model in the passage and the option texts (OD-12)', () => {
    const prompt = userPrompt(input())
    expect(prompt).toContain('PASSAGE (verbatim):')
    expect(prompt).toContain('stimulus')
    expect(prompt).toContain('ANSWER CHOICES:')
    expect(prompt).toContain('A. a')
    expect(prompt).toContain('B. b')
    expect(prompt).toContain('D. d')
  })
})

describe('parseModelDraft — direct validation', () => {
  it('parses a valid draft and keeps scopeLimit', () => {
    const draft = parseModelDraft(validModelContent(), input(), 'kimi-x')
    expect(draft.status).toBe('complete')
    expect(draft.scopeLimit).toBe('Reflection was brief.')
    expect(draft.evidenceSpans[0]!.quote).toBe('the second speaker accepts the benefit')
  })

  it('throws on a missing required field', () => {
    const bad = JSON.stringify(JSON.parse(validModelContent()), (key, value) => (key === 'basis' ? undefined : value))
    expect(() => parseModelDraft(bad, input(), 'kimi-x')).toThrow(/basis/)
  })
})

describe('feedback.breakdown — verified quotes, drop-and-replace (OD-12)', () => {
  it('keeps quotes that verify as substrings of their sources', () => {
    const draft = parseModelDraft(validModelContent(), input(), 'kimi-x')
    expect(draft.status).toBe('complete')
    expect(draft.feedback?.breakdown?.reflectionQuote).toBe('the second speaker accepts the benefit')
    expect(draft.feedback?.breakdown?.passageCitation).toBe('stimulus')
  })

  it('accepts a legacy draft without breakdown (absent → null, run still complete)', () => {
    const content = JSON.stringify(JSON.parse(validModelContent()), (key, value) => (key === 'breakdown' ? undefined : value))
    const draft = parseModelDraft(content, input(), 'kimi-x')
    expect(draft.status).toBe('complete')
    expect(draft.feedback?.breakdown).toBeNull()
  })

  it('accepts an explicit breakdown: null as the insufficient-evidence outcome', () => {
    const content = validModelContent().replace(/"breakdown":\{[^}]*\}/, '"breakdown": null')
    const draft = parseModelDraft(content, input(), 'kimi-x')
    expect(draft.status).toBe('complete')
    expect(draft.feedback?.breakdown).toBeNull()
  })

  it('drops an unverified reflectionQuote to null and keeps the prose, without failing the run', () => {
    // A quote that is not a substring of the reflection — the drop-and-replace path.
    const content = validModelContent().replace(
      '"reflectionQuote":"the second speaker accepts the benefit"',
      '"reflectionQuote":"I compared the two speakers carefully"',
    )
    const draft = parseModelDraft(content, input(), 'kimi-x')
    expect(draft.status).toBe('complete')
    expect(draft.feedback?.breakdown?.reflectionQuote).toBeNull()
    expect(draft.feedback?.breakdown?.location).toContain('unconditional')
    expect(draft.feedback?.breakdown?.passageCitation).toBe('stimulus')
  })

  it('drops an unverified passageCitation to null and keeps the prose, without failing the run', () => {
    const content = validModelContent().replace(
      '"passageCitation":"stimulus"',
      '"passageCitation":"The program demonstrably raised achievement."',
    )
    const draft = parseModelDraft(content, input(), 'kimi-x')
    expect(draft.status).toBe('complete')
    expect(draft.feedback?.breakdown?.passageCitation).toBeNull()
    expect(draft.feedback?.breakdown?.reflectionQuote).toBe('the second speaker accepts the benefit')
  })

  it('still rejects a malformed breakdown shape (missing location) — shape violations are not quotes', () => {
    const content = JSON.stringify(JSON.parse(validModelContent()), (key, value) => (key === 'location' ? undefined : value))
    expect(() => parseModelDraft(content, input(), 'kimi-x')).toThrow(/breakdown\.location/)
  })

  it('normalizes case and whitespace for quote matching', () => {
    expect(normalizeForQuoteMatch('The   Second\nSpeaker ACCEPTS')).toBe('the second speaker accepts')
    expect(normalizeForQuoteMatch('  trimmed  ')).toBe('trimmed')
  })
})

describe('adapter resolution — graceful fallback', () => {
  it('falls back to the fixture adapter when no key is configured', () => {
    const resolved = resolveAnalysisAdapter({})
    expect(resolved.kind).toBe('fixture')
    expect(resolved.adapter).toBeInstanceOf(FixtureAnalysisAdapter)
  })

  it('uses the Kimi adapter when a key is present (either env name)', () => {
    expect(resolveAnalysisAdapter({ KIMI_API_KEY: 'a' }).kind).toBe('kimi')
    expect(resolveAnalysisAdapter({ SECRET_KIMI_API_KEY: 'b' }).kind).toBe('kimi')
  })

  it('treats a blank key as absent', () => {
    expect(resolveAnalysisAdapter({ KIMI_API_KEY: '   ' }).kind).toBe('fixture')
  })

  it('kimiApiKeyFromEnv prefers KIMI_API_KEY and accepts the secret-injected name', () => {
    expect(kimiApiKeyFromEnv({ KIMI_API_KEY: 'a', SECRET_KIMI_API_KEY: 'b' })).toBe('a')
    expect(kimiApiKeyFromEnv({ SECRET_KIMI_API_KEY: 'b' })).toBe('b')
    expect(kimiApiKeyFromEnv({})).toBeNull()
  })

  it('the timeout default is 90s and KIMI_TIMEOUT_MS overrides it (OD-11)', () => {
    expect(KIMI_DEFAULT_TIMEOUT_MS).toBe(90_000)
    expect(kimiTimeoutMsFromEnv({})).toBeNull()
    expect(kimiTimeoutMsFromEnv({ KIMI_TIMEOUT_MS: '30000' })).toBe(30_000)
    expect(kimiTimeoutMsFromEnv({ KIMI_TIMEOUT_MS: '' })).toBeNull()
    // Invalid values are ignored (falling back to the default), never trusted.
    expect(kimiTimeoutMsFromEnv({ KIMI_TIMEOUT_MS: 'not-a-number' })).toBeNull()
    expect(kimiTimeoutMsFromEnv({ KIMI_TIMEOUT_MS: '-5' })).toBeNull()
  })

  it('fixture and kimi drafts are distinguishable by modelId in the run record', async () => {
    const fixtureDraft = await resolveAnalysisAdapter({}).adapter.analyze(input())
    expect(fixtureDraft.modelId).toBe('fixture-deterministic-v1')
    const { fetchImpl } = mockFetch(validModelContent())
    const kimiDraft = await new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl }).analyze(input())
    expect(kimiDraft.modelId).toBe(KIMI_DEFAULT_MODEL_ID)
    expect(kimiDraft.modelId).not.toBe(fixtureDraft.modelId)
  })
})

describe('probe judgment (OD-7)', () => {
  const targeted = [
    { causeId: 'CAUSE-TRANSIENT-EXECUTION-SLIP', label: 'Temporary execution slip' },
    { causeId: 'CAUSE-UNSTABLE-DIRECTION-MODEL', label: 'Unstable relationship-direction model' },
  ]

  function probeInput(): ProbeJudgmentInput {
    return {
      probeQuestion: 'What did you understand this part to mean when you first read it?',
      verbatimResponse: 'I thought both speakers agreed on the produce part.',
      reasoningText: 'I picked B because the second speaker accepts the benefit.',
      targetHypotheses: targeted,
      release,
    }
  }

  it('runs the judgment through the chat-completions seam with the verbatim inputs and the targeted ids', async () => {
    const { fetchImpl, calls } = mockFetch(JSON.stringify({ supportsHypothesis: 'CAUSE-TRANSIENT-EXECUTION-SLIP' }))
    const adapter = new KimiAnalysisAdapter({ apiKey: 'test-key', fetchImpl })
    const judged = await adapter.judgeProbeSupport(probeInput())
    expect(judged).toBe('CAUSE-TRANSIENT-EXECUTION-SLIP')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.url).toBe('https://api.moonshot.ai/v1/chat/completions')
    const headers = new Headers(calls[0]!.init.headers)
    expect(headers.get('Authorization')).toBe('Bearer test-key')
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.messages[0].role).toBe('system')
    expect(body.messages[1].role).toBe('user')
    expect(body.messages[1].content).toContain('I thought both speakers agreed on the produce part.')
    expect(body.messages[1].content).toContain('I picked B because the second speaker accepts the benefit.')
    for (const target of targeted) {
      expect(body.messages[1].content).toContain(target.causeId)
    }
    // Only the targeted ids are on offer — the rest of the codebook is not.
    expect(body.messages[1].content).not.toContain('CAUSE-CRITICAL-TERM-MISINTERPRETATION')
  })

  it('pins the judgment prompt version constants — separate from run analysis', () => {
    expect(KIMI_PROBE_PROMPT_VERSION).toBe('kimi-probe-judgment-1.1.1')
    expect(KIMI_PROMPT_VERSION).toBe('kimi-analysis-1.2.0')
  })

  it('the judgment prompt carries the OD-9 hedge rule and out-of-set rule with calibration examples', () => {
    const system = probeJudgeSystemPrompt()
    // Hedge rule: hedged/uncertain/speculative vocabulary is not support.
    expect(system).toContain('HEDGE RULE')
    expect(system).toContain('NOT support')
    expect(system).toContain('committed, specific reasoning')
    // Out-of-set rule: never nearest-match a non-targeted cause.
    expect(system).toContain('OUT-OF-SET RULE')
    expect(system).toContain('never map that argument onto the nearest')
    // Mechanism-match rule (v1.1.1, OD9-29): targeted vocabulary inside a
    // different cause's committed reasoning is not support.
    expect(system).toContain('MECHANISM-MATCH RULE')
    expect(system).toContain("committed mistake-mechanism")
    // Calibration examples show both null-verdict patterns in-context.
    expect(system).toContain('Calibration examples')
    expect(system).toContain("I'm not sure")
    const user = probeJudgeUserPrompt(probeInput())
    expect(user).toContain('the list is exhaustive')
    expect(user).toContain('resolves to null')
  })

  it('resolves an invented or out-of-set id to unresolved — rejected, never repaired or thrown', async () => {
    // An id outside the targeted set, even one the release ontology carries.
    const outOfSet = mockFetch(JSON.stringify({ supportsHypothesis: 'CAUSE-CRITICAL-TERM-MISINTERPRETATION' }))
    const invented = mockFetch(JSON.stringify({ supportsHypothesis: 'CAUSE-MADE-UP' }))
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl: outOfSet.fetchImpl })
    expect(await adapter.judgeProbeSupport(probeInput())).toBeNull()
    expect(
      await new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl: invented.fetchImpl }).judgeProbeSupport(probeInput()),
    ).toBeNull()
  })

  it('resolves an HTTP failure, a non-JSON reply and an explicit null to unresolved — the adapter never throws', async () => {
    const httpError = mockFetch({ error: 'rate limit' }, 429)
    const nonJson = mockFetch('I cannot answer that.')
    const explicitNull = mockFetch(JSON.stringify({ supportsHypothesis: null }))
    const adapter = new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl: httpError.fetchImpl })
    expect(await adapter.judgeProbeSupport(probeInput())).toBeNull()
    expect(
      await new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl: nonJson.fetchImpl }).judgeProbeSupport(probeInput()),
    ).toBeNull()
    expect(
      await new KimiAnalysisAdapter({ apiKey: 'k', fetchImpl: explicitNull.fetchImpl }).judgeProbeSupport(probeInput()),
    ).toBeNull()
  })

  it('the judgment prompts name the supportsHypothesis contract', () => {
    const system = probeJudgeSystemPrompt()
    expect(system).toContain('"supportsHypothesis"')
    expect(system).toContain('null')
    const prompt = probeJudgeUserPrompt(probeInput())
    expect(prompt).toContain('I thought both speakers agreed on the produce part.')
    for (const target of targeted) {
      expect(prompt).toContain(target.causeId)
    }
    expect(prompt).not.toContain('CAUSE-CRITICAL-TERM-MISINTERPRETATION')
    // Run analysis is untouched.
    expect(systemPrompt()).not.toContain('supportsHypothesis')
  })

  describe('parseProbeJudgment — direct validation', () => {
    it('parses a targeted id', () => {
      expect(parseProbeJudgment(JSON.stringify({ supportsHypothesis: 'CAUSE-UNSTABLE-DIRECTION-MODEL' }), probeInput())).toBe(
        'CAUSE-UNSTABLE-DIRECTION-MODEL',
      )
    })

    it('treats null and absent as the legitimate unresolved outcome', () => {
      expect(parseProbeJudgment(JSON.stringify({ supportsHypothesis: null }), probeInput())).toBeNull()
      expect(parseProbeJudgment('{}', probeInput())).toBeNull()
    })

    it('throws on an out-of-set id — reject-never-repair', () => {
      expect(() =>
        parseProbeJudgment(JSON.stringify({ supportsHypothesis: 'CAUSE-MADE-UP' }), probeInput()),
      ).toThrow(/not among the targeted hypotheses/)
      expect(() => parseProbeJudgment(JSON.stringify({ supportsHypothesis: 42 }), probeInput())).toThrow(/neither a targeted cause id nor null/)
    })
  })

  describe('fixture hedge-cue rule (OD-9 D2 — fixture parity with the prompt mitigation)', () => {
    it('resolves a hedged response naming targeted vocabulary to unresolved — never support', () => {
      const hedged = probeInput()
      hedged.verbatimResponse = "I think I probably slipped on the direction again, maybe — honestly I'm not sure it wasn't something else."
      expect(fixtureProbeJudgment(hedged)).toBeNull()
    })

    it('resolves a committed response naming targeted vocabulary to its targeted id', () => {
      const committed = probeInput()
      committed.verbatimResponse = "I knew the direction but I slipped while picking — I mixed up the two options at the last second."
      expect(fixtureProbeJudgment(committed)).toBe('CAUSE-TRANSIENT-EXECUTION-SLIP')
    })

    it('defeats the hedge rule when a committed-reasoning cue appears alongside the hedge', () => {
      const hedgedButCommitted = probeInput()
      hedgedButCommitted.verbatimResponse = "I think I know exactly what happened: I picked the opposite direction while rushing — that part I'm sure of."
      expect(fixtureProbeJudgment(hedgedButCommitted)).toBe('CAUSE-UNSTABLE-DIRECTION-MODEL')
    })

    it('stays unresolved for an explicitly unsure or empty response (unchanged behavior)', () => {
      const unsure = probeInput()
      unsure.verbatimResponse = 'I do not remember.'
      expect(fixtureProbeJudgment(unsure)).toBeNull()
      const empty = probeInput()
      empty.verbatimResponse = '   '
      expect(fixtureProbeJudgment(empty)).toBeNull()
    })

    it('resolves a committed non-targeted mechanism carrying a targeted-vocabulary aside to unresolved (OD9-29 shape)', () => {
      const absorbed = probeInput()
      absorbed.targetHypotheses = [
        { causeId: 'CAUSE-CRITICAL-TERM-MISINTERPRETATION', label: 'Critical term misunderstood in context' },
        { causeId: 'CAUSE-COMPARISON-REQUIREMENT-OMITTED', label: 'Needed comparison omitted' },
      ]
      absorbed.verbatimResponse =
        'I remember my reasoning exactly: support rose after the program launched, and I let that rise carry the whole argument. '
        + 'To me, a movement in the numbers after an intervention was itself the demonstration that the intervention worked — '
        + 'no comparison with schools outside the program entered my answer.'
      // The committed mechanism is the outcome-change error (non-targeted); the
      // "no comparison … entered my answer" phrase is an aside about that same
      // reasoning, not a committed diagnosis of the omitted comparison.
      expect(fixtureProbeJudgment(absorbed)).toBeNull()
    })

    it('still counts a committed self-report of the omitted comparison as support (aside rule stays narrow)', () => {
      const committed = probeInput()
      committed.targetHypotheses = [
        { causeId: 'CAUSE-CRITICAL-TERM-MISINTERPRETATION', label: 'Critical term misunderstood in context' },
        { causeId: 'CAUSE-COMPARISON-REQUIREMENT-OMITTED', label: 'Needed comparison omitted' },
      ]
      committed.verbatimResponse = 'I never made the comparison the claim needed — I just took the rise as proof.'
      expect(fixtureProbeJudgment(committed)).toBe('CAUSE-COMPARISON-REQUIREMENT-OMITTED')
    })
  })
})

describe('live smoke test — KIMI_API_KEY secret guard', () => {
  const key = process.env.KIMI_API_KEY ?? process.env.SECRET_KIMI_API_KEY

  it.skipIf(!key)('calls the real Moonshot API and returns a complete draft', async () => {
    const adapter = new KimiAnalysisAdapter({ apiKey: key! })
    const draft = await adapter.analyze(input())
    // Never fake live results: assert on what actually came back.
    expect(draft.status).toBe('complete')
    expect(draft.modelId).toBe(KIMI_DEFAULT_MODEL_ID)
    expect(draft.promptVersion).toBe(KIMI_PROMPT_VERSION)
    expect(draft.hypotheses.length).toBeGreaterThan(0)
    for (const h of draft.hypotheses) {
      expect(release.ontology.causes.some((c) => c.id === h.causeId)).toBe(true)
    }
    expect(draft.feedback).not.toBeNull()
  }, 300_000)

  it('is skipped-pending-secret when KIMI_API_KEY is absent', () => {
    if (!key) {
      console.warn('Live Kimi smoke test SKIPPED: no KIMI_API_KEY configured (skipped-pending-secret).')
    }
    expect(typeof key === 'string' || key === undefined).toBe(true)
  })
})
