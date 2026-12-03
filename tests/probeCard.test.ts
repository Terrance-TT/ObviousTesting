/** OD-7: the probe card renders no student support choice — the rendered server markup is the proof. */
import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ProbeCard } from '../app/components/ProbeCard'

function renderCard(): string {
  return renderToStaticMarkup(
    createElement(ProbeCard, {
      question: 'When you first read “the produce line”, what did you think it meant?',
      optionalPrompt: null,
      cueingGuard: 'No definition given before response.',
    }),
  )
}

describe('ProbeCard (OD-7 app-judged support)', () => {
  it('renders no probe-support-* test ids and no support fieldset', () => {
    const markup = renderCard()
    expect(markup).not.toContain('probe-support-')
    expect(markup).not.toContain('<fieldset')
    expect(markup).not.toContain('Which of these does your answer support?')
  })

  it('keeps the unchanged answer surface', () => {
    const markup = renderCard()
    expect(markup).toContain('data-testid="probe-card"')
    expect(markup).toContain('data-testid="probe-response"')
    expect(markup).toContain('data-testid="probe-response-submit"')
    expect(markup).toContain('data-testid="probe-skip"')
  })
})
