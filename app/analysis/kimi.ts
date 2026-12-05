/**
 * Live Kimi (Moonshot AI) analysis adapter — the pluggable LLM implementation
 * behind AnalysisAdapter (build spec §4).
 *
 * API surface verified against the official docs this session
 * (https://platform.kimi.ai/docs/api/chat, retrieved 2026-12-02):
 *   POST https://api.moonshot.ai/v1/chat/completions
 *   Authorization: Bearer <key>
 *   OpenAI-compatible request/response bodies.
 *
 * Contract with the run record: every draft — including a failed one — carries
 * the exact model id and prompt template version, so a future rerun is a
 * like-for-like comparison and the run records which adapter produced it.
 * This adapter never throws: a validation or HTTP failure is returned as a
 * failed RunDraft, which the persistence layer records immutably.
 */
import type { AnalysisAdapter, AnalyzeInput, RunDraft, EvidenceSpan, TraceStep, HypothesisDraft, FeedbackDraft, FeedbackBreakdown, ObservedErrDraft, ProbeJudgmentInput, ProbeJudgmentResult } from './types'
import type { HypothesisStatus } from '../db/enums'
import { parseOptions } from '../db/items'

/** Bumping this is a human act: it changes what like-for-like reruns compare against. */
export const KIMI_PROMPT_VERSION = 'kimi-analysis-1.2.0'
/** The probe-judgment prompt has its own version constant, separate from run analysis (OD-7). */
export const KIMI_PROBE_PROMPT_VERSION = 'kimi-probe-judgment-1.1.1'
/** Documented chat-completions model; overridable via KIMI_MODEL_ID. */
export const KIMI_DEFAULT_MODEL_ID = 'kimi-k2.6'
const KIMI_DEFAULT_BASE_URL = 'https://api.moonshot.ai/v1'
/** Default ceiling on one chat-completions call (OD-11): a hung provider call must not
 * hold the server-action request open until a proxy cuts it. Overridable via KIMI_TIMEOUT_MS. */
export const KIMI_DEFAULT_TIMEOUT_MS = 90_000

/** KIMI_TIMEOUT_MS override, in milliseconds; null when unset (or logged and ignored when invalid). */
export function kimiTimeoutMsFromEnv(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.KIMI_TIMEOUT_MS
  if (raw === undefined || raw.trim() === '') return null
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.warn(`[kimi] ignoring invalid KIMI_TIMEOUT_MS "${raw}" — using the default`)
    return null
  }
  return parsed
}

/** Which env vars may carry the key — the project secret injects as SECRET_KIMI_API_KEY. */
export function kimiApiKeyFromEnv(env: Record<string, string | undefined> = process.env): string | null {
  const key = env.KIMI_API_KEY ?? env.SECRET_KIMI_API_KEY
  return key && key.trim() !== '' ? key : null
}

export interface KimiAdapterOptions {
  apiKey: string
  modelId?: string
  baseUrl?: string
  /** Per-call timeout in milliseconds; defaults to KIMI_TIMEOUT_MS or KIMI_DEFAULT_TIMEOUT_MS. */
  timeoutMs?: number
  /** Test seam: the HTTP call, replaceable with a mock. Defaults to global fetch. */
  fetchImpl?: typeof fetch
}

export class KimiAnalysisAdapter implements AnalysisAdapter {
  private readonly apiKey: string
  private readonly modelId: string
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(options: KimiAdapterOptions) {
    this.apiKey = options.apiKey
    this.modelId = options.modelId ?? process.env.KIMI_MODEL_ID ?? KIMI_DEFAULT_MODEL_ID
    this.baseUrl = (options.baseUrl ?? process.env.KIMI_BASE_URL ?? KIMI_DEFAULT_BASE_URL).replace(/\/$/, '')
    this.fetchImpl = options.fetchImpl ?? fetch
    this.timeoutMs = options.timeoutMs ?? kimiTimeoutMsFromEnv() ?? KIMI_DEFAULT_TIMEOUT_MS
  }

  async analyze(input: AnalyzeInput): Promise<RunDraft> {
    try {
      return await this.complete(input)
    } catch (error) {
      return failedDraft(this.modelId, error instanceof Error ? error.message : String(error))
    }
  }

  /**
   * OD-7 probe judgment over the same chat-completions seam. Never throws:
   * every failure — HTTP, parse, an invented or out-of-set id — resolves to
   * unresolved (null). A probe turn has no failed-run shape to record into,
   * and the student's verbatim response is the primary record; the failure is
   * surfaced in the server log so "all probes unresolved" stays diagnosable.
   */
  async judgeProbeSupport(input: ProbeJudgmentInput): Promise<ProbeJudgmentResult> {
    try {
      const content = await this.chatCompletion([
        { role: 'system', content: probeJudgeSystemPrompt() },
        { role: 'user', content: probeJudgeUserPrompt(input) },
      ])
      return parseProbeJudgment(content, input)
    } catch (error) {
      console.error(`[kimi] probe judgment failed — storing unresolved (${KIMI_PROBE_PROMPT_VERSION}):`, error instanceof Error ? error.message : String(error))
      return null
    }
  }

  /** One chat-completions call over the fetchImpl seam; returns the message content. */
  private async chatCompletion(messages: Array<{ role: string; content: string }>): Promise<string> {
    // AbortSignal.timeout bounds the call (OD-11): a hung provider connection ends
    // in an AbortError here instead of holding the server-action request open until
    // the proxy or network cuts it. analyze() and judgeProbeSupport() convert that
    // into their existing never-throw failure shapes.
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.modelId,
        messages,
        // No temperature override: some Kimi models (verified live against
        // kimi-k2.6, 2026-12-02) accept only the default value and reject
        // any other with a 400 invalid_request_error.
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Kimi API returned ${response.status}: ${truncate(body, 300)}`)
    }

    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const content = payload.choices?.[0]?.message?.content
    if (typeof content !== 'string' || content.trim() === '') {
      throw new Error('Kimi API response contained no message content')
    }
    return content
  }

  private async complete(input: AnalyzeInput): Promise<RunDraft> {
    const content = await this.chatCompletion([
      { role: 'system', content: systemPrompt() },
      { role: 'user', content: userPrompt(input) },
    ])
    return parseModelDraft(content, input, this.modelId)
  }
}

/** The versioned prompt template. The model may hold two competing hypotheses open —
 * the decision-first probe gate (shouldProbe) feeds on the differing next actions. */
export function systemPrompt(): string {
  return [
    'You are the TRACE analysis engine for a SAT Reading tutoring research app.',
    'You are given: the item the student answered, the option they selected, whether it was correct,',
    'and the student’s own written reflection. Analyze the student’s reasoning — not just the answer.',
    '',
    'Output STRICT JSON only (no markdown fences, no prose) with exactly this shape:',
    '{',
    '  "evidenceSpans": [{ "id": string, "quote": string, "basis": string }],',
    '  "steps": [{ "stepId": string, "description": string, "evidenceSpanIds": string[] }],',
    '  "hypotheses": [{ "causeId": string, "status": "live" | "eliminated", "evidenceSpanIds": string[], "decisionIfSupported": string }],',
    '  "observedErr": { "errId": string, "evidenceSpanIds": string[] } | null,',
    '  "feedback": { "acknowledgement": string, "repair": string, "transfer": string, "breakdown": { "location": string, "why": string, "reflectionQuote": string | null, "passageCitation": string | null } | null },',
    '  "scopeLimit": string | null',
    '}',
    '',
    'Rules:',
    '- Every "quote" must be a verbatim substring of the student’s reflection.',
    '- Every "causeId" must be one of the CAUSE ids provided in the taxonomy list. Never invent ids.',
    '- "observedErr": classify the mismatch between the option the student selected and the correct key',
    '  against the ERR codebook provided in the taxonomy list — the TYPE of error the chosen option embodies.',
    '  Every "errId" must be one of the ERR ids provided. Never invent ids. Use null when the answer was',
    '  correct or when the mismatch is not classifiable against the ERR codebook.',
    '- You MAY hold up to TWO competing hypotheses open (status "live") when the evidence genuinely',
    '  supports both — do not force a single explanation. Eliminate the rest.',
    '- Each live hypothesis MUST carry a "decisionIfSupported": the concrete next tutoring action you',
    '  would take if that hypothesis were confirmed. When two hypotheses stay live, their next actions',
    '  should differ when the tutoring response would genuinely differ — a downstream decision-first',
    '  gate shows the student a discriminating probe only when the actions differ.',
    '- Feedback acknowledges valid reasoning BEFORE any correction; never claim the diagnosis is',
    '  validated; never claim the tutoring is proven to work.',
    '- "breakdown" names WHERE the student\'s reasoning started to diverge. When naming the error, quote',
    '  the student\'s own words verbatim in "reflectionQuote" — an exact substring of the reflection.',
    '  When explaining why the keyed answer is right and the selection is wrong, cite the decisive',
    '  passage wording verbatim in "passageCitation" — an exact substring of the passage. Either field',
    '  is null when you cannot quote exactly; never paraphrase inside a quote field, and keep',
    '  "location" and "why" phrased so they stand on their own when the quotes are null.',
    '- Merge "what to repair" into "breakdown" when the two would restate each other; keep "repair"',
    '  for the concrete corrected path only. When evidence is insufficient for a breakdown, use',
    '  "breakdown": null rather than guessing.',
    '- Length discipline: each feedback section is 2–3 sentences, and the whole feedback must read',
    '  SHORTER than a three-paragraph essay. Be specific, not thorough.',
    '- "scopeLimit" states honestly what this analysis could not determine.',
  ].join('\n')
}

export function userPrompt(input: AnalyzeInput): string {
  const causes = input.release.ontology.causes
    .map((c) => `- ${c.id}: ${c.name} — ${c.definition}`)
    .join('\n')
  const errs = input.release.ontology.errs
    .map((e) => `- ${e.id}: ${e.name} — ${e.definition}`)
    .join('\n')
  return [
    `ITEM (id ${input.item.itemId}, pair ${input.item.pairId}, boundary tested: ${input.item.boundaryTested}):`,
    input.item.stem,
    '',
    'PASSAGE (verbatim):',
    input.item.stimulus,
    '',
    'ANSWER CHOICES:',
    ...optionLines(input.item),
    '',
    `STUDENT SELECTED: ${input.selected} (correct answer: ${input.item.answerKey}; answer was ${input.isCorrect ? 'correct' : 'incorrect'})`,
    '',
    'STUDENT REFLECTION (verbatim):',
    input.reflectionText,
    '',
    'CAUSE CODEBOOK (the only allowed hypothesis ids):',
    causes,
    '',
    'ERR CODEBOOK (the only allowed observed-error ids):',
    errs,
  ].join('\n')
}

/** Lettered option lines for the prompt, so the model can cite the option texts.
 * Malformed stored options throw — the caller records that as a failed draft, never a silent accept. */
function optionLines(item: AnalyzeInput['item']): string[] {
  return parseOptions(item).map((option, index) => `${String.fromCharCode(65 + index)}. ${option}`)
}

/** Parse the optional feedback.breakdown. A null or absent field is the legitimate
 * "insufficient evidence" outcome (the prompt asks for null rather than a guess);
 * a present-but-malformed one is a shape violation and throws, like every other
 * classification field. */
function parseBreakdown(raw: unknown, input: AnalyzeInput): FeedbackBreakdown | null {
  if (raw === null || raw === undefined) {
    return null
  }
  const breakdown = raw as Record<string, unknown>
  return {
    location: expectString(breakdown.location, 'feedback.breakdown.location'),
    why: expectString(breakdown.why, 'feedback.breakdown.why'),
    reflectionQuote: verifyQuote(breakdown.reflectionQuote, input.reflectionText),
    passageCitation: verifyQuote(breakdown.passageCitation, input.item.stimulus),
  }
}

/** Case-fold and collapse whitespace, so a quote still verifies across case and
 * line-wrapping differences between the model's output and the source text. */
export function normalizeForQuoteMatch(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim()
}

/** Drop-and-replace quote verification (OD-12) — a deliberate, commented exception
 * to this file's reject-never-repair philosophy (see the invented-causeId throw above).
 * Classification data stays reject-never-repair: a bad id corrupts research data, so it
 * fails the whole draft. A presentation quote is different: failing the run would lose
 * good feedback over a cosmetic citation, while an unverified quote must never masquerade
 * as a citation — so it degrades to null and the surrounding prose reads unknown-safe. */
function verifyQuote(value: unknown, source: string): string | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return null
  }
  const normalized = normalizeForQuoteMatch(value)
  return normalized !== '' && normalizeForQuoteMatch(source).includes(normalized) ? value : null
}

/** Parse and validate the model's JSON into a RunDraft. Throws on any shape violation —
 * the caller converts that into a failed draft, so a bad model output is recorded, never silently accepted. */
export function parseModelDraft(content: string, input: AnalyzeInput, modelId: string): RunDraft {
  const raw = extractJson(content)
  const parsed = JSON.parse(raw) as Record<string, unknown>

  const evidenceSpans = expectArray(parsed.evidenceSpans, 'evidenceSpans').map((e, i) => {
    const span = e as Record<string, unknown>
    return {
      id: expectString(span.id, `evidenceSpans[${i}].id`),
      quote: expectString(span.quote, `evidenceSpans[${i}].quote`),
      basis: expectString(span.basis, `evidenceSpans[${i}].basis`),
    }
  }) as EvidenceSpan[]
  const spanIds = new Set(evidenceSpans.map((s) => s.id))

  const steps = expectArray(parsed.steps, 'steps').map((s, i) => {
    const step = s as Record<string, unknown>
    return {
      stepId: expectString(step.stepId, `steps[${i}].stepId`),
      description: expectString(step.description, `steps[${i}].description`),
      evidenceSpanIds: expectArray(step.evidenceSpanIds, `steps[${i}].evidenceSpanIds`).map(String),
    }
  }) as TraceStep[]

  const allowedCauses = new Set(input.release.ontology.causes.map((c) => c.id))
  const allowedStatuses = new Set<HypothesisStatus>(['live', 'eliminated'])
  const hypotheses = expectArray(parsed.hypotheses, 'hypotheses').map((h, i) => {
    const hyp = h as Record<string, unknown>
    const causeId = expectString(hyp.causeId, `hypotheses[${i}].causeId`)
    if (!allowedCauses.has(causeId)) {
      throw new Error(`Model invented cause id "${causeId}" — not in the release ontology`)
    }
    const status = hyp.status as HypothesisStatus
    if (!allowedStatuses.has(status)) {
      throw new Error(`Hypothesis ${causeId} has off-enum status "${String(hyp.status)}"`)
    }
    const evidenceSpanIds = expectArray(hyp.evidenceSpanIds, `hypotheses[${i}].evidenceSpanIds`).map(String)
    for (const spanId of evidenceSpanIds) {
      if (!spanIds.has(spanId)) {
        throw new Error(`Hypothesis ${causeId} references unknown evidence span "${spanId}"`)
      }
    }
    return {
      causeId,
      status,
      evidenceSpanIds,
      decisionIfSupported: expectString(hyp.decisionIfSupported, `hypotheses[${i}].decisionIfSupported`),
    }
  }) as HypothesisDraft[]

  // The observed ERR is validated like a causeId: an invented id is a rejected
  // draft (recorded as a failed run), never silently repaired — the mismatch
  // classification is research data, and a guess would corrupt it. A null or
  // absent field is the legitimate "correct or unclassifiable" outcome.
  let observedErr: ObservedErrDraft | null = null
  const rawObservedErr = parsed.observedErr
  if (rawObservedErr !== null && rawObservedErr !== undefined) {
    const observed = rawObservedErr as Record<string, unknown>
    const allowedErrs = new Set(input.release.ontology.errs.map((e) => e.id))
    const errId = expectString(observed.errId, 'observedErr.errId')
    if (!allowedErrs.has(errId)) {
      throw new Error(`Model invented err id "${errId}" — not in the release ontology`)
    }
    const observedSpanIds = observed.evidenceSpanIds === undefined ? [] : expectArray(observed.evidenceSpanIds, 'observedErr.evidenceSpanIds').map(String)
    for (const spanId of observedSpanIds) {
      if (!spanIds.has(spanId)) {
        throw new Error(`Observed ERR "${errId}" references unknown evidence span "${spanId}"`)
      }
    }
    observedErr = { errId, evidenceSpanIds: observedSpanIds }
  }

  const feedbackRaw = parsed.feedback as Record<string, unknown> | null | undefined
  const feedback: FeedbackDraft | null = feedbackRaw
    ? {
        acknowledgement: expectString(feedbackRaw.acknowledgement, 'feedback.acknowledgement'),
        repair: expectString(feedbackRaw.repair, 'feedback.repair'),
        transfer: expectString(feedbackRaw.transfer, 'feedback.transfer'),
        breakdown: parseBreakdown(feedbackRaw.breakdown, input),
      }
    : null

  for (const step of steps) {
    for (const spanId of step.evidenceSpanIds) {
      if (!spanIds.has(spanId)) {
        throw new Error(`Step ${step.stepId} references unknown evidence span "${spanId}"`)
      }
    }
  }

  return {
    status: 'complete',
    modelId,
    promptVersion: KIMI_PROMPT_VERSION,
    evidenceSpans,
    steps,
    hypotheses,
    observedErr,
    feedback,
    scopeLimit: typeof parsed.scopeLimit === 'string' ? parsed.scopeLimit : null,
    error: null,
  }
}

/** The versioned probe-judgment prompt (OD-7, hardened in OD-9): one targeted cause id, or null — never a guess. */
export function probeJudgeSystemPrompt(): string {
  return [
    'You are the TRACE probe judge for a SAT Reading tutoring research app.',
    'You are given a probe question, the student\'s verbatim probe response, and the reasoning text',
    'the student wrote earlier (their reflection). Decide which ONE of the targeted explanations —',
    'if any — the response and reasoning support.',
    '',
    'Output STRICT JSON only (no markdown fences, no prose) with exactly this shape:',
    '{ "supportsHypothesis": string | null }',
    '',
    'Rules:',
    '- "supportsHypothesis" must be exactly one of the targeted cause ids provided, or null.',
    '  Never invent an id, and never substitute or "nearest-match" one.',
    '- HEDGE RULE: a response that names or echoes a targeted cause\'s vocabulary while hedging,',
    '  speculating, expressing uncertainty, or framing retrospectively without commitment',
    '  ("I think I probably…", "maybe it was…", "I\'m not sure", "I guess…") is NOT support —',
    '  return null. Support requires committed, specific reasoning tied to the cause\'s content,',
    '  not topical vocabulary. A keyword match inside a hedge is not evidence.',
    '- OUT-OF-SET RULE: if the response argues fluently and confidently for an explanation that is',
    '  not among the targeted hypotheses, return null — never map that argument onto the nearest',
    '  targeted id. A well-argued non-targeted cause is still non-targeted.',
    '- MECHANISM-MATCH RULE: support requires the response\'s committed mistake-mechanism to match',
    '  the targeted cause\'s definition. Targeted-cause vocabulary (e.g. mentioning that a comparison',
    '  was absent) is NOT support when it appears inside reasoning whose actual claimed mechanism',
    '  belongs to a different cause. If the committed mechanism matches none of the targeted causes,',
    '  return null — even though the response discusses errors generally.',
    '- Use null also when the response is empty, ambiguous, or explicitly unsure. Never guess.',
    '- This is a research classification, not a validated diagnosis.',
    '',
    'Calibration examples (suppose the targeted set holds a slip cause and a direction cause):',
    '- "Honestly I think I probably slipped again, maybe — I\'m not sure." → null (hedged speculation;',
    '  echoing the cause\'s vocabulary is not committed support).',
    '- "I knew the relationship ran one way, but I picked the opposite option while rushing." → the slip',
    '  id (a committed, specific report of an isolated execution error).',
    '- "My direction model keeps running backwards across items — it isn\'t a one-off." → the direction id',
    '  (committed, recurring, specific) when the direction cause is targeted.',
    '- A fluent, confident account of a recurring reversal aimed at a targeted set holding NEITHER a slip',
    '  nor a direction cause → null (out-of-set: never fold it into the nearest targeted id).',
    '- "I remember my reasoning exactly: support rose after the program launched, and I let that rise',
    '  carry the whole argument. To me, a movement in the numbers after an intervention was itself the',
    '  demonstration that the intervention worked — no comparison with schools outside the program',
    '  entered my answer." with a targeted set of a term-misinterpretation cause and a',
    '  comparison-omission cause → null (the committed mistake-mechanism is the outcome-change error,',
    '  which is not targeted; the missing-comparison mention is an aside describing that same',
    '  outcome-change reasoning, not a committed diagnosis of it).',
    '- "" or "I do not remember." → null.',
  ].join('\n')
}

export function probeJudgeUserPrompt(input: ProbeJudgmentInput): string {
  const targets = input.targetHypotheses
    .map((t) => `- ${t.causeId}: ${t.label}`)
    .join('\n')
  return [
    `PROBE QUESTION: ${input.probeQuestion}`,
    '',
    'STUDENT RESPONSE (verbatim):',
    input.verbatimResponse,
    '',
    "STUDENT'S REASONING (the reflection the run analyzed, verbatim):",
    input.reasoningText,
    '',
    'TARGETED HYPOTHESES (the only allowed support ids — the list is exhaustive):',
    targets,
    '',
    'Return a targeted id only when the response commits to that explanation with specific reasoning;',
    'hedged speculation or an argument for a non-targeted explanation resolves to null.',
  ].join('\n')
}

/** Parse and validate the model's judgment JSON. Throws on any violation —
 * the caller converts that into unresolved (null), so a bad or invented id is
 * rejected, never silently repaired. */
export function parseProbeJudgment(content: string, input: ProbeJudgmentInput): ProbeJudgmentResult {
  const raw = extractJson(content)
  const parsed = JSON.parse(raw) as Record<string, unknown>
  const support = parsed.supportsHypothesis
  // A null or absent field is the legitimate unresolved outcome.
  if (support === null || support === undefined) {
    return null
  }
  if (typeof support !== 'string' || support.trim() === '') {
    throw new Error('Model output field "supportsHypothesis" is neither a targeted cause id nor null')
  }
  // Reject-never-repair, exactly like an invented causeId: a judged support
  // outside the targeted set would corrupt pattern evidence downstream —
  // the judgment is rejected here and the caller stores unresolved.
  const allowed = new Set(input.targetHypotheses.map((t) => t.causeId))
  const id = support.trim()
  if (!allowed.has(id)) {
    throw new Error(`Model invented probe support id "${id}" — not among the targeted hypotheses`)
  }
  return id
}

function failedDraft(modelId: string, error: string): RunDraft {
  return {
    status: 'failed',
    modelId,
    promptVersion: KIMI_PROMPT_VERSION,
    evidenceSpans: [],
    steps: [],
    hypotheses: [],
    observedErr: null,
    feedback: null,
    scopeLimit: null,
    error,
  }
}

/** Strip markdown fences if the model added them despite instructions, and take the outermost JSON object. */
function extractJson(content: string): string {
  const start = content.indexOf('{')
  const end = content.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Model response contained no JSON object')
  }
  return content.slice(start, end + 1)
}

function expectArray(value: unknown, field: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`Model output field "${field}" is not an array`)
  return value
}

function expectString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Model output field "${field}" is not a non-empty string`)
  }
  return value
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}
