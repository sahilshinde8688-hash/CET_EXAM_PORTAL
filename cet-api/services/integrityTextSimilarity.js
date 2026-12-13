const SHINGLE_SIZE = 4
const MINIMUM_WORDS = 10
const MINIMUM_MATCHED_SHINGLES = 2
const MINIMUM_OVERLAP_PERCENT = 20
const DUPLICATE_OVERLAP_PERCENT = 65
const MAX_EVIDENCE_PASSAGES = 5
const METHOD_VERSION = 'word-shingle-v1'
const wordSegmenter = typeof Intl.Segmenter === 'function'
  ? new Intl.Segmenter('und', { granularity: 'word' })
  : null

const tokenize = text => {
  const words = []
  const addWord = (value, start) => {
    const normalized = value.normalize('NFKC').toLowerCase()
    if (/^[a-z0-9]$/i.test(normalized)) return
    words.push({ value: normalized, start, end: start + value.length })
  }
  if (wordSegmenter) {
    for (const part of wordSegmenter.segment(text)) {
      if (part.isWordLike) addWord(part.segment, part.index)
    }
  } else {
    const pattern = /[\p{L}\p{N}]+/gu
    let match
    while ((match = pattern.exec(text)) !== null) {
      addWord(match[0], match.index)
    }
  }
  return words
}

const createShingles = words => {
  const shingles = new Map()
  for (let index = 0; index <= words.length - SHINGLE_SIZE; index += 1) {
    const key = words.slice(index, index + SHINGLE_SIZE).map(word => word.value).join(' ')
    if (!shingles.has(key)) {
      shingles.set(key, {
        start: words[index].start,
        end: words[index + SHINGLE_SIZE - 1].end,
      })
    }
  }
  return shingles
}

const mergePassages = passages => {
  const merged = []
  for (const passage of passages.sort((left, right) => left.submissionStart - right.submissionStart)) {
    const last = merged[merged.length - 1]
    if (last
      && passage.submissionStart <= last.submissionEnd + 2
      && passage.sourceStart <= last.sourceEnd + 2) {
      last.submissionEnd = Math.max(last.submissionEnd, passage.submissionEnd)
      last.sourceEnd = Math.max(last.sourceEnd, passage.sourceEnd)
    } else {
      merged.push({ ...passage })
    }
  }
  return merged.slice(0, MAX_EVIDENCE_PASSAGES)
}

const compareText = (submissionText, sourceText) => {
  if (typeof submissionText !== 'string' || typeof sourceText !== 'string') return []
  const submissionWords = tokenize(submissionText)
  const sourceWords = tokenize(sourceText)
  if (submissionWords.length < MINIMUM_WORDS || sourceWords.length < MINIMUM_WORDS) return []

  const submissionShingles = createShingles(submissionWords)
  const sourceShingles = createShingles(sourceWords)
  if (submissionShingles.size === 0 || sourceShingles.size === 0) return []

  const passages = []
  let commonShingleCount = 0
  for (const [shingle, submissionRange] of submissionShingles) {
    const sourceRange = sourceShingles.get(shingle)
    if (!sourceRange) continue
    commonShingleCount += 1
    passages.push({
      submissionStart: submissionRange.start,
      submissionEnd: submissionRange.end,
      sourceStart: sourceRange.start,
      sourceEnd: sourceRange.end,
    })
  }

  const overlapPercent = Math.round((commonShingleCount / submissionShingles.size) * 100)
  if (commonShingleCount < MINIMUM_MATCHED_SHINGLES || overlapPercent < MINIMUM_OVERLAP_PERCENT) return []

  const evidence = mergePassages(passages).map(passage => ({
    submissionPassage: submissionText.slice(passage.submissionStart, passage.submissionEnd),
    sourcePassage: sourceText.slice(passage.sourceStart, passage.sourceEnd),
  }))
  if (evidence.length === 0) return []

  return [{
    findingType: overlapPercent >= DUPLICATE_OVERLAP_PERCENT
      && commonShingleCount >= 3
      ? 'duplicate_answer'
      : 'similarity',
    methodVersion: METHOD_VERSION,
    overlapPercent,
    sharedShingleCount: commonShingleCount,
    passages: evidence,
    submissionPassage: evidence[0].submissionPassage,
    sourcePassage: evidence[0].sourcePassage,
  }]
}

module.exports = { compareText }
