import type { TestResult } from './api'

export type ResultTypeFilter = 'all' | 'full-mock' | 'subject' | 'chapter'
type ResultMetadata = Pick<TestResult, 'testName' | 'subject' | 'subjectWiseScores'>
type ResultMetrics = ResultMetadata & Pick<TestResult, 'score' | 'totalMarks' | 'correct' | 'incorrect'>

const toNumber = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

export const getResultType = (result: ResultMetadata): Exclude<ResultTypeFilter, 'all'> => {
  const name = result.testName || ''
  const practiceParts = name.split(/\s*·\s*/).map(part => part.trim()).filter(Boolean)

  if (practiceParts[0]?.toLowerCase() === 'practice') {
    return practiceParts.length > 2 ? 'chapter' : 'subject'
  }

  const subjectCount = new Set((result.subjectWiseScores || [])
    .map(item => item.subject?.trim().toLowerCase())
    .filter(Boolean)).size

  if (/\bfull\s*mock\b/i.test(name) || subjectCount > 1) {
    return 'full-mock'
  }
  if (subjectCount === 1) return 'subject'
  if (/\b(mock\s*test|mht[\s-]?cet)\b/i.test(name)) return 'full-mock'

  return 'subject'
}

export const getResultTypeLabel = (result: ResultMetadata) => {
  const type = getResultType(result)
  if (type === 'full-mock') return 'Full Mock'
  if (type === 'chapter') return 'Chapter Test'
  return 'Subject Test'
}

export const getMyResultsSummary = <T extends ResultMetrics>(results: T[]) => {
  const validScores = results
    .map(result => {
      const max = toNumber(result.totalMarks)
      return max > 0 ? toNumber(result.score) / max * 100 : null
    })
    .filter((score): score is number => score !== null)
  const correct = results.reduce((sum, result) => sum + toNumber(result.correct), 0)
  const incorrect = results.reduce((sum, result) => sum + toNumber(result.incorrect), 0)
  const attempted = correct + incorrect

  return {
    testsAttempted: results.length,
    averageScore: validScores.length
      ? validScores.reduce((sum, score) => sum + score, 0) / validScores.length
      : 0,
    averageAccuracy: attempted ? correct / attempted * 100 : 0,
  }
}

export const filterMyResults = <T extends ResultMetadata>(
  results: T[],
  filter: ResultTypeFilter,
  searchTerm: string,
) => {
  const query = searchTerm.trim().toLocaleLowerCase()
  return results.filter(result => {
    const matchesType = filter === 'all' || getResultType(result) === filter
    const searchable = `${result.testName || ''} ${result.subject || ''} ${getResultTypeLabel(result)}`.toLocaleLowerCase()
    return matchesType && (!query || searchable.includes(query))
  })
}
