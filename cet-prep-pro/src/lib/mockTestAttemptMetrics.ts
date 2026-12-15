import type { MockTest, TestResult } from './api'

type AttemptMetrics = { count: number; totalScore: number }

const normalizeTitle = (value: string) => value
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9\s]/g, ' ')
  .replace(/\s+/g, ' ')

const addResult = (metrics: Map<string, AttemptMetrics>, key: string, result: TestResult) => {
  const entry = metrics.get(key) || { count: 0, totalScore: 0 }
  entry.count += 1
  entry.totalScore += result.totalMarks > 0 ? (result.score / result.totalMarks) * 100 : 0
  metrics.set(key, entry)
}

export const applyMockTestAttemptMetrics = (tests: MockTest[], results: TestResult[]): MockTest[] => {
  const metricsByTestId = new Map<string, AttemptMetrics>()
  const legacyMetricsByTitle = new Map<string, AttemptMetrics>()
  const testCountsByTitle = new Map<string, number>()

  tests.forEach(test => {
    const title = normalizeTitle(test.title)
    if (title) testCountsByTitle.set(title, (testCountsByTitle.get(title) || 0) + 1)
  })

  results.forEach(result => {
    if (result.mockTestId) addResult(metricsByTestId, result.mockTestId, result)
    else {
      const title = normalizeTitle(result.testName || '')
      if (title) addResult(legacyMetricsByTitle, title, result)
    }
  })

  return tests.map(test => {
    if (test.status === 'draft') return { ...test, attempts: 0, avgScore: 0 }

    const title = normalizeTitle(test.title)
    const idMetrics = metricsByTestId.get(test._id)
    const legacyMetrics = testCountsByTitle.get(title) === 1
      ? legacyMetricsByTitle.get(title)
      : undefined
    const count = (idMetrics?.count || 0) + (legacyMetrics?.count || 0)
    const totalScore = (idMetrics?.totalScore || 0) + (legacyMetrics?.totalScore || 0)

    return count
      ? { ...test, attempts: count, avgScore: Number((totalScore / count).toFixed(1)) }
      : { ...test, attempts: test.attempts || 0, avgScore: test.avgScore || 0 }
  })
}
