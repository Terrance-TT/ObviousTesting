import { describe, expect, it } from 'vitest'
import { generateFeedback } from '@/lib/engine'
import type { FeedbackInput, FeedbackMove } from '@/lib/engine'
import { splitSentences } from '@/lib/text'
import { CALIBRATION_SAMPLE } from '@/lib/calibration-sample'

const ALL_MOVES: FeedbackMove[] = [
  'strength-gap',
  'extending-question',
  'quote-back',
  'options-comparison',
  'key-word-zoom',
  'claim-and-challenge',
  'transferable-habit',
]

/** One reflection per move, over the calibrated question. */
const MOVE_INPUTS: Array<{ move: FeedbackMove; reflection: string; selected: string }> = [
  {
    // Calibrated fixture: right evidence, wrong target assumption.
    move: 'strength-gap',
    selected: 'C',
    reflection:
      'I picked C because soccer is a low contact sport, BUT it still has a high ' +
      'concussion rate. This challenges the assumption.',
  },
  {
    // Correct answer, evidence engaged, no contrast framing.
    move: 'extending-question',
    selected: 'A',
    reflection:
      'I used the numbers about soccer and tackle football to find the completion that ' +
      'fits the passage best.',
  },
  {
    // Own words in quotation marks.
    move: 'quote-back',
    selected: 'C',
    reflection:
      'I think "limited contact does not mean low risk" so that is why I went with C.',
  },
  {
    // Weighing two named options against each other.
    move: 'options-comparison',
    selected: 'C',
    reflection:
      'I was torn between choice C and choice B, since both seemed connected to the study.',
  },
  {
    // Name-checks the qualifier the evidence actually tests.
    move: 'key-word-zoom',
    selected: 'C',
    reflection:
      'I wondered whether any sport is uniquely dangerous, but I still picked C because ' +
      'C matched the message of the passage.',
  },
  {
    // Correct answer framed as an evidence/claim pairing.
    move: 'claim-and-challenge',
    selected: 'A',
    reflection:
      "I looked for the claim that the study's numbers contradict, and choice A states it.",
  },
  {
    // Restates the theme without testing any option against the evidence.
    move: 'transferable-habit',
    selected: 'C',
    reflection:
      'I chose the option that matched the overall message about sports and concussion rates.',
  },
]

function withReflection(reflection: string, selected = CALIBRATION_SAMPLE.selectedLabel): FeedbackInput {
  return { ...CALIBRATION_SAMPLE, reflection, selectedLabel: selected }
}

/** Every quoted fragment in the feedback must exist in the question materials. */
function quotedFragments(feedback: string): string[] {
  return [...feedback.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? '')
}

function sourceHaystack(input: FeedbackInput): string {
  return [
    input.passage,
    input.reflection,
    input.rationale,
    ...input.options.map((o) => o.text),
  ].join(' ')
}

describe('generateFeedback — calibrated fixture (art_VmBmcn4z)', () => {
  it('lands in the strength-gap family and names the uniquely-dangerous assumption', () => {
    const result = generateFeedback(CALIBRATION_SAMPLE)

    expect(result.move).toBe('strength-gap')
    expect(result.fallback).toBe(false)
    expect(result.feedback).toMatch(/uniquely dangerous/i)
    expect(result.feedback).toContain('choice A')
  })

  it('anchors the feedback to the soccer-rate evidence sentence', () => {
    const result = generateFeedback(CALIBRATION_SAMPLE)

    expect(result.anchor).not.toBeNull()
    expect(result.anchor?.sentence).toContain('70 percent')
    expect(result.anchor?.index).toBe(1)
  })
})

describe('generateFeedback — all seven moves are selectable', () => {
  MOVE_INPUTS.forEach(({ move, reflection, selected }) => {
    it(`selects ${move}`, () => {
      const result = generateFeedback(withReflection(reflection, selected))
      expect(result.move).toBe(move)
      expect(result.fallback).toBe(false)
    })
  })

  it('covers every move in the calibrated set', () => {
    const selected = new Set(MOVE_INPUTS.map((m) => m.move))
    for (const move of ALL_MOVES) expect(selected.has(move)).toBe(true)
  })
})

describe('generateFeedback — output contract', () => {
  const inputs = [
    CALIBRATION_SAMPLE,
    ...MOVE_INPUTS.map(({ reflection, selected }) => withReflection(reflection, selected)),
    ...ALL_MOVES.map((move) => {
      const fixture = MOVE_INPUTS.find((m) => m.move === move)
      return fixture
        ? withReflection(`${fixture.reflection} extra sentence. Another one here.`, fixture.selected)
        : CALIBRATION_SAMPLE
    }),
  ]

  it('never exceeds three sentences', () => {
    for (const input of inputs) {
      const { feedback } = generateFeedback(input)
      expect(splitSentences(feedback).length, feedback).toBeLessThanOrEqual(3)
      expect(feedback.length).toBeGreaterThan(0)
    }
  })

  it('never fabricates evidence — quoted text comes from the question materials', () => {
    for (const input of inputs) {
      const result = generateFeedback(input)
      const haystack = sourceHaystack(input)
      for (const fragment of quotedFragments(result.feedback)) {
        expect(haystack.includes(fragment), `fabricated: "${fragment}"`).toBe(true)
      }
    }
  })

  it('is pure — same input, same output', () => {
    const input = MOVE_INPUTS[0]
    if (!input) throw new Error('move fixture missing')
    const first = generateFeedback(withReflection(input.reflection, input.selected))
    const second = generateFeedback(withReflection(input.reflection, input.selected))
    expect(second).toEqual(first)
  })

  it('returns a one-line summary', () => {
    const result = generateFeedback(CALIBRATION_SAMPLE)
    expect(splitSentences(result.summary).length).toBe(1)
  })
})

describe('generateFeedback — honest fallback', () => {
  it('fires on a reflection too thin to match any calibrated pattern', () => {
    const result = generateFeedback(withReflection('idk'))

    expect(result.fallback).toBe(true)
    expect(result.move).toBe('strength-gap')
    expect(result.anchor).toBeNull()
  })

  it('still produces warm, bounded feedback without invented evidence', () => {
    const result = generateFeedback(withReflection('idk'))

    expect(splitSentences(result.feedback).length).toBeLessThanOrEqual(3)
    expect(quotedFragments(result.feedback)).toEqual([])
  })

  it('declines to anchor when the reflection cannot be tied to a passage sentence', () => {
    const result = generateFeedback(withReflection('I guess this one seems right to me'))

    expect(result.anchor).toBeNull()
  })
})

describe('generateFeedback — quote-back echoes the student verbatim', () => {
  it('surfaces the quoted reflection fragment as a structured field', () => {
    const input = MOVE_INPUTS.find((m) => m.move === 'quote-back')
    if (!input) throw new Error('quote-back fixture missing')
    const result = generateFeedback(withReflection(input.reflection, input.selected))

    expect(result.quotedReflection).toBe('limited contact does not mean low risk')
    expect(result.feedback).toContain('limited contact does not mean low risk')
  })
})
