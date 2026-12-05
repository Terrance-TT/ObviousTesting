/**
 * OD-16 — the upload validator: the first bulk-shape validator in the app,
 * hand-written per field in the validate.ts pattern (no schema library, per
 * the codebase's convention). Unknown input leaves with a type: required
 * fields are validated strictly and rejections name the question number and
 * field; unknown fields are tolerated and recorded, never silently dropped.
 *
 * Pure: bytes and metadata in, a discriminated result out — no database, no
 * clock. Grading and the import writer live in uploadImport.ts.
 */
import { ActionError } from '../actions/validate'

/** The file-size ceiling for one upload, in bytes (900 KB). */
export const UPLOAD_MAX_BYTES = 900 * 1024

/** The exporter whose schema this validator speaks. A second producer reopens D2. */
export const EXPECTED_SOURCE = 'sat.dragonprep.com'

/** The DragonPrep export schema this build validates and imports. */
export const EXPECTED_SCHEMA_VERSION = '1.0'

/** The only section this build grades and imports (locked: reading questions). */
export const GRADEABLE_SECTION = 'Reading and Writing'

export interface UploadOption {
  label: string
  text: string
}

export interface UploadQuestion {
  section: string
  moduleIndex: number
  questionNumber: number
  /** The exporter's own domain label — stored verbatim, never mapped (locked risk decision). */
  domain: string
  studentAnswer: string
  correctAnswer: string
  /** The exporter's own flag. Recorded and cross-checked; re-derivation wins. */
  isCorrect: boolean
  passageText: string
  stem: string
  options: UploadOption[]
  captureStatus: string
  rationaleText?: string
  difficulty?: string
  /** Unknown top-level question fields, tolerated and recorded (D2). */
  unknownFields: string[]
}

export interface UploadCaptureError {
  /** The export's errors[] entry, verbatim. */
  [key: string]: unknown
}

export interface ValidatedUpload {
  schemaVersion: string
  capturedAt: string
  source: string
  test: {
    name: string
    /** Verbatim from the export — provenance, never a clock stamp. */
    takenAt: string | null
    summary: {
      totalQuestions: number
      correct: number
      incorrect: number
    }
  }
  questions: UploadQuestion[]
  /** The export's errors[] reconciled against questions[] (D2). */
  errors: UploadCaptureError[]
  /** Unknown top-level fields, tolerated and recorded (D2). */
  unknownFields: string[]
}

export interface UploadRejection {
  /** The validator's rejection class — one message shape per failure mode. */
  kind:
    | 'not-json'
    | 'too-large'
    | 'empty'
    | 'missing-field'
    | 'bad-type'
    | 'duplicate-question'
    | 'empty-questions'
    | 'unsupported-version'
    | 'unsupported-source'
  /** A student-facing message; names the question number and field when one applies. */
  message: string
}

/**
 * Validates a `.json` upload in the DragonPrep 1.0 export shape.
 * Rejects with the question number and field named; tolerates and records
 * unknown fields; reconciles errors[] against questions[].
 */
export function validateUpload(bytes: Buffer, _fileName: string): ValidatedUpload | UploadRejection {
  if (bytes.length === 0) {
    return { kind: 'empty', message: 'The file is empty. Upload the JSON file your DragonPrep test page exported.' }
  }
  if (bytes.length > UPLOAD_MAX_BYTES) {
    return {
      kind: 'too-large',
      message: `That file is ${(bytes.length / 1024).toFixed(0)} KB, over the ${(UPLOAD_MAX_BYTES / 1024).toFixed(0)} KB limit. Upload the test's JSON export file.`,
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(bytes.toString('utf8'))
  } catch {
    return {
      kind: 'not-json',
      message: 'That file is not valid JSON. Upload the JSON file your DragonPrep test page exported (usually named orbit-capture-*.json).',
    }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { kind: 'not-json', message: 'That file is not a DragonPrep test export (expected a JSON object).' }
  }
  const doc = parsed as Record<string, unknown>

  // Documented superset (D2): the schema version and source are read when
  // present and checked against the only producer this build speaks; absent
  // ones pass — the required-field contract below is per-question strictness.
  if (doc.schemaVersion !== undefined && doc.schemaVersion !== EXPECTED_SCHEMA_VERSION) {
    return {
      kind: 'unsupported-version',
      message: `This export's schema version ("${String(doc.schemaVersion)}") is not one this app reads (expected "${EXPECTED_SCHEMA_VERSION}").`,
    }
  }
  if (doc.source !== undefined && doc.source !== EXPECTED_SOURCE) {
    return {
      kind: 'unsupported-source',
      message: `This export came from "${String(doc.source)}"; this app reads DragonPrep (${EXPECTED_SOURCE}) exports.`,
    }
  }

  const capturedAt = doc.capturedAt
  if (typeof capturedAt !== 'string' || capturedAt.length === 0) {
    return { kind: 'missing-field', message: 'The export is missing "capturedAt" at the top level.' }
  }

  const test = doc.test
  if (typeof test !== 'object' || test === null || Array.isArray(test)) {
    return { kind: 'missing-field', message: 'The export is missing the "test" section.' }
  }
  const testObj = test as Record<string, unknown>
  const testName = testObj.name
  if (typeof testName !== 'string' || testName.length === 0) {
    return { kind: 'missing-field', message: 'The export is missing "test.name".' }
  }
  const summary = testObj.summary
  if (typeof summary !== 'object' || summary === null || Array.isArray(summary)) {
    return { kind: 'missing-field', message: 'The export is missing "test.summary".' }
  }
  const summaryObj = summary as Record<string, unknown>
  const summaryFields: Array<[unknown, string]> = [
    [summaryObj.totalQuestions, 'test.summary.totalQuestions'],
    [summaryObj.correct, 'test.summary.correct'],
    [summaryObj.incorrect, 'test.summary.incorrect'],
  ]
  for (const [value, field] of summaryFields) {
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      return { kind: 'bad-type', message: `"${field}" must be a whole number.` }
    }
  }
  // The export's own capture stamp, recorded verbatim — never a client-supplied
  // clock reading (forbidClientTimestamps' philosophy: this is provenance).
  const takenAt = testObj.takenAt
  if (takenAt !== null && takenAt !== undefined && typeof takenAt !== 'string') {
    return { kind: 'bad-type', message: '"test.takenAt" must be a string or null.' }
  }

  const rawQuestions = doc.questions
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    return { kind: 'empty-questions', message: 'The export holds no questions. Upload the JSON file your DragonPrep test page exported.' }
  }

  const unknownTop = recordUnknownFields(doc, ['(top level)'], ['schemaVersion', 'capturedAt', 'source', 'test', 'questions', 'errors'])
  const testUnknown = recordUnknownFields(testObj, ['test'], ['name', 'takenAt', 'summary'])

  const summaryTyped = {
    totalQuestions: summaryObj.totalQuestions as number,
    correct: summaryObj.correct as number,
    incorrect: summaryObj.incorrect as number,
  }

  const questions: UploadQuestion[] = []
  const seenNumbers = new Set<number>()
  for (let index = 0; index < rawQuestions.length; index += 1) {
    const raw = rawQuestions[index]
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return {
        kind: 'bad-type',
        message: `Question at position ${index + 1} is not an object. Fix the export and upload it again.`,
      }
    }
    const questionObj = raw as Record<string, unknown>
    const number = questionObj.questionNumber
    if (typeof number !== 'number' || !Number.isInteger(number)) {
      return { kind: 'missing-field', message: `Question at position ${index + 1}: "questionNumber" must be a whole number.` }
    }
    const where = `question ${String(number)}`
    if (seenNumbers.has(number)) {
      return { kind: 'duplicate-question', message: `${cap(where)} appears more than once in the export. Fix the export and upload it again.` }
    }
    seenNumbers.add(number)

    const requiredStrings: Array<[string, string]> = [
      ['section', 'section'],
      ['studentAnswer', 'studentAnswer'],
      ['correctAnswer', 'correctAnswer'],
      ['passageText', 'passageText'],
      ['stem', 'stem'],
      ['captureStatus', 'captureStatus'],
    ]
    for (const [field, label] of requiredStrings) {
      const value = questionObj[field]
      if (typeof value !== 'string' || value.length === 0) {
        return { kind: 'missing-field', message: `${cap(where)}: "${label}" is missing or empty.` }
      }
    }
    if (typeof questionObj.domain !== 'string' || questionObj.domain.length === 0) {
      return { kind: 'missing-field', message: `${cap(where)}: "domain" is missing or empty.` }
    }
    if (typeof questionObj.isCorrect !== 'boolean') {
      return { kind: 'bad-type', message: `${cap(where)}: "isCorrect" must be true or false.` }
    }
    if (!Number.isInteger(questionObj.moduleIndex)) {
      return { kind: 'missing-field', message: `${cap(where)}: "moduleIndex" must be a whole number.` }
    }

    const rawOptions = questionObj.options
    if (!Array.isArray(rawOptions) || rawOptions.length < 2) {
      return { kind: 'missing-field', message: `${cap(where)}: "options" must list at least two choices.` }
    }
    const options: UploadOption[] = []
    for (let optionIndex = 0; optionIndex < rawOptions.length; optionIndex += 1) {
      const option = rawOptions[optionIndex]
      if (typeof option !== 'object' || option === null || Array.isArray(option)) {
        return { kind: 'bad-type', message: `${cap(where)}: option ${optionIndex + 1} is not an object with "label" and "text".` }
      }
      const optionObj = option as Record<string, unknown>
      if (typeof optionObj.label !== 'string' || optionObj.label.length === 0) {
        return { kind: 'missing-field', message: `${cap(where)}: option ${optionIndex + 1} is missing "label".` }
      }
      if (typeof optionObj.text !== 'string' || optionObj.text.length === 0) {
        return { kind: 'missing-field', message: `${cap(where)}: option ${optionIndex + 1} is missing "text".` }
      }
      options.push({ label: optionObj.label, text: optionObj.text })
    }

    const rationale = questionObj.rationaleText
    if (rationale !== undefined && rationale !== null && typeof rationale !== 'string') {
      return { kind: 'bad-type', message: `${cap(where)}: "rationaleText" must be a string when present.` }
    }
    const difficulty = questionObj.difficulty
    if (difficulty !== undefined && difficulty !== null && typeof difficulty !== 'string') {
      return { kind: 'bad-type', message: `${cap(where)}: "difficulty" must be a string when present.` }
    }

    questions.push({
      section: questionObj.section as string,
      moduleIndex: questionObj.moduleIndex as number,
      questionNumber: number,
      domain: questionObj.domain as string,
      studentAnswer: questionObj.studentAnswer as string,
      correctAnswer: questionObj.correctAnswer as string,
      isCorrect: questionObj.isCorrect as boolean,
      passageText: questionObj.passageText as string,
      stem: questionObj.stem as string,
      options,
      captureStatus: questionObj.captureStatus as string,
      ...(rationale === undefined || rationale === null ? {} : { rationaleText: rationale as string }),
      ...(difficulty === undefined || difficulty === null ? {} : { difficulty: difficulty as string }),
      unknownFields: recordUnknownFields(questionObj, [`question ${String(number)}`], [
        'section',
        'moduleIndex',
        'questionNumber',
        'domain',
        'studentAnswer',
        'correctAnswer',
        'isCorrect',
        'passageText',
        'stem',
        'options',
        'rationaleText',
        'difficulty',
        'captureStatus',
      ]),
    })
  }

  const errors: UploadCaptureError[] = Array.isArray(doc.errors)
    ? doc.errors.filter((entry): entry is UploadCaptureError => typeof entry === 'object' && entry !== null && !Array.isArray(entry))
    : []
  const errorsUnknown = Array.isArray(doc.errors)
    ? recordUnknownFields(doc, ['(top level)'], ['schemaVersion', 'capturedAt', 'source', 'test', 'questions', 'errors'])
    : []

  return {
    schemaVersion: typeof doc.schemaVersion === 'string' ? doc.schemaVersion : EXPECTED_SCHEMA_VERSION,
    capturedAt,
    source: typeof doc.source === 'string' ? doc.source : EXPECTED_SOURCE,
    test: { name: testName, takenAt: (takenAt as string | null | undefined) ?? null, summary: summaryTyped },
    questions,
    errors,
    unknownFields: dedupeSorted([...unknownTop, ...testUnknown, ...errorsUnknown, ...questions.flatMap((q) => q.unknownFields)]),
  }
}

/** Unknown keys of one object level, as "path.field" paths. */
function recordUnknownFields(obj: Record<string, unknown>, pathParts: string[], known: string[]): string[] {
  return Object.keys(obj)
    .filter((key) => !known.includes(key))
    .map((key) => `${pathParts.join('.')}.${key}`)
}

function dedupeSorted(paths: string[]): string[] {
  return [...new Set(paths)].sort((a, b) => a.localeCompare(b))
}

function cap(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** A validator rejection as an ActionError, for the server-action boundary. */
export function rejectionToError(rejection: UploadRejection): ActionError {
  return new ActionError(rejection.message)
}
