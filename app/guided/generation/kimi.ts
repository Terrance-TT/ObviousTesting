/**
 * Live Kimi guided-coaching adapter (OD-13 S3) — the guided flow's counterpart
 * of KimiAnalysisAdapter (app/analysis/kimi.ts), over the same chat-completions
 * seam and the same env contract (KIMI_API_KEY/SECRET_KIMI_API_KEY,
 * KIMI_MODEL_ID, KIMI_TIMEOUT_MS). Every call is bounded by AbortSignal.timeout
 * (PR #17) and converted, together with every HTTP or parse failure, into the
 * provider's typed failure shape — the adapter never throws.
 *
 * The student payload carries plain language only: the prompt demands it and
 * the server-side validator enforces shape, evidence references, and quoted
 * text before anything is displayed (A08). A failure here is returned as a
 * typed failure — the guided path has no fixture fallback (A15).
 */
import { KIMI_DEFAULT_MODEL_ID, kimiTimeoutMsFromEnv } from '../../analysis/kimi'
import type { GuidedStepId } from '../types'
import { GuidedValidationError, parseGeneratedStepPayloadJson, type GuidedGenerationRequest } from '../validators'
import type { GuidedProviderResult, GuidedStepProvider } from './provider'
import { failureFrom } from './provider'

/** Bumping this is a human act: it changes what like-for-like records compare against. */
export const KIMI_GUIDED_PROMPT_VERSION = 'kimi-guided-1.0.0'
const KIMI_GUIDED_SYSTEM_PROMPT_VERSION = 1

export interface KimiGuidedProviderOptions {
  apiKey: string
  modelId?: string
  baseUrl?: string
  /** Per-call timeout in milliseconds; defaults to KIMI_TIMEOUT_MS or the 90s default. */
  timeoutMs?: number
  /** Test seam: the HTTP call, replaceable with a mock. Defaults to global fetch. */
  fetchImpl?: typeof fetch
}

export class KimiGuidedProvider implements GuidedStepProvider {
  readonly modelId: string
  readonly promptVersion = KIMI_GUIDED_PROMPT_VERSION

  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(options: KimiGuidedProviderOptions) {
    this.apiKey = options.apiKey
    this.modelId = options.modelId ?? process.env.KIMI_MODEL_ID ?? KIMI_DEFAULT_MODEL_ID
    this.baseUrl = (options.baseUrl ?? process.env.KIMI_BASE_URL ?? 'https://api.moonshot.ai/v1').replace(/\/$/, '')
    this.fetchImpl = options.fetchImpl ?? fetch
    this.timeoutMs = options.timeoutMs ?? kimiTimeoutMsFromEnv() ?? 90_000
  }

  async generate(request: GuidedGenerationRequest, stepId: GuidedStepId): Promise<GuidedProviderResult> {
    try {
      const content = await this.chatCompletion([
        { role: 'system', content: guidedSystemPrompt() },
        { role: 'user', content: guidedUserPrompt(request, stepId) },
      ])
      const payload = parseGeneratedStepPayloadJson(content)
      if (payload.id !== stepId) {
        throw new GuidedValidationError(`Payload id "${payload.id}" does not match the coached step "${stepId}"`, 'payload.id')
      }
      return { ok: true, payload }
    } catch (error) {
      return { ok: false, failure: failureFrom(error, this.modelId, this.promptVersion) }
    }
  }

  /** One chat-completions call over the fetchImpl seam; returns the message content. */
  private async chatCompletion(messages: Array<{ role: string; content: string }>): Promise<string> {
    // AbortSignal.timeout bounds the call (PR #17): a hung provider connection
    // ends in a typed timeout failure here instead of holding the server action
    // open until a proxy cuts it.
    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.modelId, messages }),
      signal: AbortSignal.timeout(this.timeoutMs),
    })

    if (!response.ok) {
      const body = await response.text().catch(() => '')
      throw new Error(`Kimi API returned ${response.status}: ${truncate(body, 300)}`)
    }

    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> }
    const content = payload.choices?.[0]?.message?.content
    if (typeof content !== 'string' || content.trim() === '') {
      throw new Error('Kimi API response carried no message content')
    }
    return content
  }
}

/**
 * The guided-coaching prompt. Student-facing prose only — the internal
 * OP/ERR/CAUSE vocabulary never appears here, and the response contract is
 * one step payload object, not the brief's full steps[] array: the walkthrough
 * generates one reasoning move at a time, against the step the student is on.
 */
function guidedSystemPrompt(): string {
  return [
    `You coach one step of a guided reasoning walkthrough (prompt contract v${KIMI_GUIDED_SYSTEM_PROMPT_VERSION}).`,
    'You receive the question, the student\'s selected answer, and the student\'s own reflection.',
    'Write coaching for exactly one reasoning move: validate what the student\'s reasoning got right BEFORE addressing what to shift; never mark the student wrong cumulatively; keep uncertainty (one reflection never establishes a stable trait).',
    'Quote only exact text from the provided sources, and only when it earns its place. Generate the smallest sufficient feedback.',
    'Reply with a single JSON object and nothing else, shaped exactly like:',
    '{"id":"<step id>","title":"string","body":"student-ready string","evidence_ids":["<id>"],"allowed_actions":["continue"],"correct_target":"<label or null>"}',
    'Every evidence_ids entry must be one of the provided source ids. Plain language only — no internal diagnostic codes.',
  ].join(' ')
}

function guidedUserPrompt(request: GuidedGenerationRequest, stepId: GuidedStepId): string {
  return [
    `Coached step: ${stepId}`,
    `Question: ${request.stem}`,
    `Passage: ${request.passageText}`,
    `Answer choices: ${request.options.map((option) => `${option.label}. ${option.text}`).join(' | ')}`,
    `Student selected: ${request.selectedAnswer}`,
    `Student's reflection: ${request.studentReflection}`,
    'Evidence source ids: passage, stem, option:<label> for each label, reflection.',
  ].join('\n')
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}
