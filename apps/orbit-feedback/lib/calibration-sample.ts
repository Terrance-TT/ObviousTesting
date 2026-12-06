import type { FeedbackInput } from './engine'

/**
 * The calibrated sample question from "Orbit Feedback — 50 Versions
 * (Calibration Example 1)" (art_VmBmcn4z): the student read the evidence
 * correctly but completed the blank with C's assumption instead of A's.
 * Serves as the engine's unit fixture and the UI's prefill.
 */
export const CALIBRATION_SAMPLE: FeedbackInput = {
  passage:
    'Many parents assume tackle football is the most dangerous place for concussions. ' +
    "A recent study, however, found that girls' soccer, a limited-contact sport, has a " +
    "concussion rate roughly 70 percent as high as tackle football's. The finding suggests " +
    'the risk of concussion is not confined to high-contact sports.',
  options: [
    { label: 'A', text: 'High-contact sports are uniquely dangerous.' },
    { label: 'B', text: "Girls' soccer is safer than tackle football." },
    { label: 'C', text: 'Limiting participation in high-contact sports negates the risk of concussions.' },
    { label: 'D', text: 'Concussion rates in youth sports will keep rising.' },
  ],
  rationale:
    "The passage's contrast, a limited-contact sport with a concussion rate near tackle " +
    "football's, undermines the idea that the danger belongs to high-contact sports alone. " +
    'That is choice A. Choice C assumes the passage says something about limiting ' +
    'participation, which it never measures.',
  correctLabel: 'A',
  selectedLabel: 'C',
  reflection:
    'I picked C because soccer is a low contact sport, BUT it still has a high concussion ' +
    'rate. This challenges the assumption.',
}
