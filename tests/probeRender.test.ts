/** Tests for the deterministic probe renderer (template selection + slot filling). */
import { describe, expect, it } from 'vitest'
import { selectProbeTemplate, fillSlots, renderProbeQuestion } from '../app/loop/probeRender'
import type { ProbeTemplate } from '../src/export/types'
import type { RunDraft } from '../app/analysis/types'
import { getRelease } from '../app/db/items'
import { freshStore } from './helpers'

const relationTemplate: ProbeTemplate = {
  probeId: 'PRB-05',
  targetId: 'PRT-05',
  mode: 'relation',
  primaryTemplate: 'How did you understand [student-reported statement 1] and [student-reported statement 2] to relate?',
  optionalTemplate: 'What connection, if any, did you see between those two parts?',
  evidenceGoal: 'Records the relation as the student recalls it.',
  cueingGuard: 'No synonym, definition or corrective context before response.',
}

const retroTemplate: ProbeTemplate = {
  probeId: 'PRB-02',
  targetId: 'PRT-02',
  mode: 'retrospective_then_current',
  primaryTemplate: 'When you first read [exact term], what did you think it meant?',
  optionalTemplate: null,
  evidenceGoal: 'Records the first reading.',
  cueingGuard: 'No definition given before response.',
}

const templates: ProbeTemplate[] = [relationTemplate, retroTemplate]

function runWithActions(actions: string[]): RunDraft {
  return {
    status: 'complete',
    modelId: 'm',
    promptVersion: 'p',
    evidenceSpans: [],
    steps: [],
    hypotheses: actions.map((decisionIfSupported, i) => ({
      causeId: `C${i}`,
      status: 'live' as const,
      evidenceSpanIds: [],
      decisionIfSupported,
    })),
    feedback: null,
    scopeLimit: null,
    observedErr: null,
    error: null,
  }
}

const context = {
  itemStimulus: 'Dr. Lee argues one thing. Dr. Patel agrees but attributes it differently.',
  selectedOptionText: 'Gardening improves health by increasing access to fresh produce.',
  evidenceQuotes: ['I picked B because of the produce line. I was unsure about the rest.'],
}

describe('selectProbeTemplate', () => {
  it('picks the relation template when a next action names a relation probe', () => {
    const run = runWithActions(['Run the relation probe to separate the two readings.', 'Rerun an immediate recall check.'])
    expect(selectProbeTemplate(run, templates)?.probeId).toBe('PRB-05')
  })

  it('falls back to the first retrospective_then_current template when no mode is named', () => {
    const run = runWithActions(['Do something unnamed.', 'Do something else unnamed.'])
    expect(selectProbeTemplate(run, templates)?.probeId).toBe('PRB-02')
  })

  it('returns null when the release carries no templates', () => {
    expect(selectProbeTemplate(runWithActions(['a']), [])).toBeNull()
  })

  it('selects from the real release for the fixture adapter’s two-hypothesis run', () => {
    freshStore()
    const release = getRelease()
    const run = runWithActions([
      'Run the relation probe to separate the two readings before any practice.',
      'Rerun an immediate recall check before any practice.',
    ])
    expect(selectProbeTemplate(run, release.probeTemplates)?.mode).toBe('relation')
  })
})

describe('fillSlots', () => {
  it('fills student-reported statement slots with the reflection’s sentences in order', () => {
    const filled = fillSlots(relationTemplate.primaryTemplate, context)
    expect(filled).toContain('“I picked B because of the produce line.”')
    expect(filled).toContain('“I was unsure about the rest.”')
  })

  it('fills passage slots with the item’s first stimulus sentence', () => {
    expect(fillSlots(retroTemplate.primaryTemplate, context)).toContain('“Dr. Lee argues one thing.”')
  })

  it('fills option slots with the selected option’s text', () => {
    expect(fillSlots('You chose [selected option phrase].', context)).toBe(
      'You chose Gardening improves health by increasing access to fresh produce..',
    )
  })

  it('is deterministic: same context, same output', () => {
    expect(fillSlots(relationTemplate.primaryTemplate, context)).toEqual(fillSlots(relationTemplate.primaryTemplate, context))
  })

  it('throws on an unknown slot rather than filling a silent blank', () => {
    expect(() => fillSlots('What about [mystery slot]?', context)).toThrow(/Unknown probe slot/)
  })

  it('reuses the first reflection sentence when a later student-reported slot has none', () => {
    // Deterministic fallback, not a blank: the template never renders empty.
    const filled = fillSlots(relationTemplate.primaryTemplate, { ...context, evidenceQuotes: ['One sentence only.'] })
    expect(filled).toContain('“One sentence only.”')
  })
})

describe('renderProbeQuestion (real release templates)', () => {
  it('fills every release template without error on a rich context', () => {
    freshStore()
    const release = getRelease()
    for (const template of release.probeTemplates) {
      expect(renderProbeQuestion(template, context)).not.toMatch(/\[[a-z]/)
    }
  })
})
