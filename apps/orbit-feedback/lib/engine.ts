import {
  contentWords,
  findAnchor,
  quotedSpans,
  splitSentences,
  verbatimOverlap,
} from './text'

/** The seven calibrated feedback moves (OD-20 spec §2; art_VmBmcn4z). */
export type FeedbackMove =
  | 'strength-gap'
  | 'extending-question'
  | 'quote-back'
  | 'options-comparison'
  | 'key-word-zoom'
  | 'claim-and-challenge'
  | 'transferable-habit'

export interface AnswerOption {
  label: string
  text: string
}

export interface FeedbackInput {
  passage: string
  options: AnswerOption[]
  /** Why the correct answer is correct — authored by the teacher. */
  rationale: string
  correctLabel: string
  selectedLabel: string
  reflection: string
}

/** Where the feedback attaches in the passage, for anchored treatments. */
export interface PassageAnchor {
  sentence: string
  index: number
}

export interface FeedbackResult {
  /** 1–3 sentences of warm, specific feedback. */
  feedback: string
  /** One-line version for the collapsed expandable card. */
  summary: string
  move: FeedbackMove
  /** True when no calibrated pattern matched and the honest fallback fired. */
  fallback: boolean
  /** Passage sentence the feedback concerns, or null when not confident. */
  anchor: PassageAnchor | null
  /** Verbatim fragment of the student's reflection the feedback echoes. */
  quotedReflection: string | null
  /** The qualifier word in the correct option the evidence tests. */
  keyWord: string | null
}

interface MoveTemplate {
  feedback: string
  move: FeedbackMove
  fallback?: boolean
  quotedReflection?: string | null
  keyWord?: string | null
}

/** Qualifier words that make an assumption uniquely testable by evidence. */
const QUALIFIER_WORDS = [
  'uniquely', 'only', 'alone', 'solely', 'exclusively', 'always', 'never',
  'none', 'every', 'all',
]

const CONTRAST_PATTERN =
  /\b(but|however|although|though|yet|instead|rather|contradicts?|challenged?|challenges|undercuts?|undermines?|assumption|falsif\w*)\b/

/** Letters A–E standing alone (uppercase), as students cite choices. */
const OPTION_LETTER_PATTERN = /\b[A-E]\b/g

const MIN_MEANINGFUL_CONTENT_WORDS = 4

function optionFor(input: FeedbackInput, label: string): AnswerOption | null {
  return input.options.find((o) => o.label === label) ?? null
}

/** Option text with the trailing period trimmed, ready to quote inline. */
function quoteOption(option: AnswerOption): string {
  return `"${option.text.replace(/\.\s*$/, '')}"`
}

/**
 * The strongest qualifier word in the correct option, earliest in the text —
 * the word the evidence most directly tests.
 */
function findQualifier(correctText: string): string | null {
  const lowered = correctText.toLowerCase()
  const hits: Array<{ word: string; index: number }> = []
  for (const word of QUALIFIER_WORDS) {
    const index = lowered.search(new RegExp(`\\b${word}\\b`))
    if (index >= 0) hits.push({ word, index })
  }
  hits.sort((a, b) => a.index - b.index)
  return hits[0]?.word ?? null
}

function distinctLettersMentioned(reflection: string): number {
  return new Set(reflection.match(OPTION_LETTER_PATTERN) ?? []).size
}

interface ReflectionFeatures {
  meaningful: boolean
  isCorrect: boolean
  quotedSpan: string | null
  contrastMarker: boolean
  distinctLetters: number
  evidenceEngaged: boolean
  qualifier: string | null
  mentionsQualifier: boolean
}

function extractFeatures(input: FeedbackInput): ReflectionFeatures {
  const correct = optionFor(input, input.correctLabel)
  const qualifier = correct ? findQualifier(correct.text) : null
  const loweredReflection = input.reflection.toLowerCase()
  return {
    meaningful: contentWords(input.reflection).length >= MIN_MEANINGFUL_CONTENT_WORDS,
    isCorrect: input.selectedLabel === input.correctLabel,
    quotedSpan:
      quotedSpans(input.reflection)[0] ?? verbatimOverlap(input.reflection, input.passage),
    contrastMarker: CONTRAST_PATTERN.test(loweredReflection),
    distinctLetters: distinctLettersMentioned(input.reflection),
    evidenceEngaged: findAnchor(input.passage, input.reflection) !== null,
    qualifier,
    mentionsQualifier: qualifier !== null && loweredReflection.includes(qualifier),
  }
}

/**
 * Ordered selection rules over reflection features, calibrated on the
 * sports-concussion example (art_VmBmcn4z). First match wins.
 */
function selectMove(f: ReflectionFeatures): FeedbackMove | 'fallback' {
  if (!f.meaningful) return 'fallback'
  const hasQuote = f.quotedSpan !== null
  if (f.isCorrect) {
    if (hasQuote) return 'quote-back'
    if (f.contrastMarker) return 'claim-and-challenge'
    return 'extending-question'
  }
  if (hasQuote) return 'quote-back'
  if (f.qualifier !== null && f.mentionsQualifier) return 'key-word-zoom'
  if (f.evidenceEngaged && f.contrastMarker) return 'strength-gap'
  if (f.distinctLetters >= 2) return 'options-comparison'
  return 'transferable-habit'
}

/**
 * Move-specific feedback bodies. Every quoted fragment is copied verbatim
 * from the student's reflection or the question's own option texts — the
 * engine never invents evidence.
 */
function buildTemplate(input: FeedbackInput, f: ReflectionFeatures, move: FeedbackMove | 'fallback'): MoveTemplate {
  const correct = optionFor(input, input.correctLabel)
  const selected = optionFor(input, input.selectedLabel)
  const correctQuote = correct ? quoteOption(correct) : null
  const correctLabel = input.correctLabel

  switch (move) {
    case 'fallback':
      return {
        move: 'strength-gap',
        fallback: true,
        feedback:
          "I don't have much of your reasoning to work from, so here is a nudge instead of a " +
          'critique: line your answer up against the evidence sentence and ask which claim it ' +
          'makes false. The option stating that claim is the one to pick.',
      }
    case 'strength-gap':
      return {
        move,
        feedback: [
          'Your reading of the evidence is right on target.',
          `The gap is in what that evidence challenges: not ${selected ? quoteOption(selected) : 'your completion'}, but ${correctQuote ?? ''}.`,
          `That's choice ${correctLabel}.`,
        ].join(' '),
      }
    case 'extending-question':
      return {
        move,
        feedback: [
          'You engaged the evidence carefully, and your completion holds up.',
          'Now stress-test it: if the next sentence of the passage had shown the opposite, which option would have collapsed first?',
          'Asking that before you commit is how strong readers check a completion.',
        ].join(' '),
      }
    case 'quote-back':
      return {
        move,
        quotedReflection: f.quotedSpan,
        feedback: f.isCorrect
          ? `You wrote "${f.quotedSpan ?? ''}" — hold onto that line; it is exactly the reasoning choice ${correctLabel} asks for.`
          : `You wrote "${f.quotedSpan ?? ''}" — hold onto that line. Read it back and ask which claim it makes false; the option stating that claim is your target.`,
      }
    case 'options-comparison':
      return {
        move,
        feedback: [
          `Your choice (${input.selectedLabel}) and choice ${correctLabel} answer different questions.`,
          `${correctQuote ?? ''} is the claim the evidence actually tests, while your pick is not tested by the passage.`,
          'When two options both sound plausible, check which one the evidence sentence actually contradicts.',
        ].join(' '),
      }
    case 'key-word-zoom':
      return {
        move,
        keyWord: f.qualifier,
        feedback: [
          `One word does the work in choice ${correctLabel}: "${f.qualifier ?? ''}".`,
          `The evidence is what makes "${f.qualifier ?? ''}" the target — check your completion against that exact claim.`,
        ].join(' '),
      }
    case 'claim-and-challenge':
      return {
        move,
        feedback: [
          'Read every question that asks which assumption the evidence challenges as a pair: the evidence on one side, the claim it falsifies on the other.',
          f.isCorrect
            ? `You did exactly that here — your evidence against the claim it falsifies is choice ${correctLabel}.`
            : `Name the claim your evidence makes false, then pick the option that states it — here, choice ${correctLabel}.`,
        ].join(' '),
      }
    case 'transferable-habit':
      return {
        move,
        feedback: [
          'Here is a habit for next time: the right completion must be falsifiable by the evidence given.',
          'Ask which sentence of the passage proves an option wrong — if you cannot point to one, that option is not the answer.',
        ].join(' '),
      }
  }
}

/**
 * Generate feedback for a student's reflection on a reading-comprehension
 * logical-completion question. Pure: same input, same output; no I/O.
 */
export function generateFeedback(input: FeedbackInput): FeedbackResult {
  const features = extractFeatures(input)
  const move = selectMove(features)
  const template = buildTemplate(input, features, move)
  const sentences = splitSentences(template.feedback)

  return {
    feedback: template.feedback,
    summary: sentences[0] ?? template.feedback,
    move: template.move,
    fallback: template.fallback ?? false,
    anchor: findAnchor(input.passage, input.reflection),
    quotedReflection: template.quotedReflection ?? null,
    keyWord: template.keyWord ?? null,
  }
}
