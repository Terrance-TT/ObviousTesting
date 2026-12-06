/**
 * Pure text-analysis helpers for the feedback engine. No I/O, no state —
 * every function here is a plain transformation over strings.
 */

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'so', 'because', 'as',
  'of', 'at', 'by', 'for', 'with', 'about', 'into', 'to', 'from', 'in', 'on',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'do', 'does',
  'did', 'have', 'has', 'had', 'will', 'would', 'can', 'could', 'should',
  'shall', 'may', 'might', 'must', 'it', 'its', 'this', 'that', 'these',
  'those', 'i', 'me', 'my', 'we', 'our', 'you', 'your', 'he', 'she', 'they',
  'them', 'their', 'his', 'her', 'there', 'here', 'what', 'which', 'who',
  'whom', 'not', 'no', 'yes', 'up', 'down', 'out', 'over', 'under', 'again',
  'just', 'also', 'than', 'too', 'very', 's',
])

/** Lowercase word tokens; letters plus internal hyphens/apostrophes. */
export function words(text: string): string[] {
  return text.toLowerCase().match(/[a-z]+(?:['’-][a-z]+)*/g) ?? []
}

/** Word tokens minus stopwords — the words that carry meaning. */
export function contentWords(text: string): string[] {
  return words(text).filter((w) => !STOP_WORDS.has(w))
}

/**
 * Split prose into sentences on terminal punctuation. Punctuation adjacent
 * to closing quotes or brackets still ends a sentence ("…dangerous". or
 * …dangerous."), and trailing fragments without punctuation are kept.
 */
export function splitSentences(text: string): string[] {
  const matches = [...text.matchAll(/[^.!?]+[.!?]+["'”’)]*|[^.!?]+$/g)]
  return matches
    .map((m) => m[0].trim())
    .filter((s) => s.length > 0)
}

/** Count of distinct meaningful words shared between two texts. */
export function uniqueOverlap(first: string, second: string): number {
  const secondSet = new Set(contentWords(second))
  const shared = new Set<string>()
  for (const w of contentWords(first)) {
    if (secondSet.has(w)) shared.add(w)
  }
  return shared.size
}

/** Text inside double quotation marks (straight or curly), longest first. */
export function quotedSpans(text: string): string[] {
  const matches = [...text.matchAll(/["“”]([^"“”]{4,})["“”]/g)]
  return matches
    .map((m) => m[1] ?? '')
    .filter((s) => s.trim().length > 0)
    .sort((a, b) => b.length - a.length)
}

/**
 * A run of `minWords` consecutive words the reflection copies verbatim from
 * the passage — reading the passage back rather than one's own reasoning.
 */
export function verbatimOverlap(reflection: string, passage: string, minWords = 5): string | null {
  const reflectionWords = words(reflection)
  for (const sentence of splitSentences(passage)) {
    const sentenceWords = words(sentence)
    if (sentenceWords.length < minWords) continue
    for (let i = 0; i + minWords <= sentenceWords.length; i++) {
      const gram = sentenceWords.slice(i, i + minWords).join(' ')
      if (reflectionWords.join(' ').includes(gram)) return gram
    }
  }
  return null
}

/**
 * The passage sentence the student's reasoning most engages with, or null
 * when no sentence clears `minOverlap` shared content words — the engine
 * must not anchor feedback to a sentence it cannot confidently point to.
 */
export function findAnchor(
  passage: string,
  reflection: string,
  minOverlap = 2,
): { sentence: string; index: number } | null {
  const sentences = splitSentences(passage)
  if (sentences.length === 0) return null
  const scored = sentences.map((sentence, index) => ({
    sentence,
    index,
    score: uniqueOverlap(reflection, sentence),
  }))
  const best = scored.reduce((a, b) => (b.score > a.score ? b : a))
  return best.score >= minOverlap ? { sentence: best.sentence, index: best.index } : null
}
