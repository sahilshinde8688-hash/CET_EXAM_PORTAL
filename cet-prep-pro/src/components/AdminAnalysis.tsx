import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  mockTestsAPI,
  questionsAPI,
  testsAPI,
  usersAPI,
  type AuthUser,
  type MockTest,
  type Question,
  type TestResult,
} from '../lib/api'
import '../adminAnalysis.css'

type AnalysisTab = 'overview' | 'students' | 'tests' | 'subjects' | 'questions' | 'leaderboard' | 'reports'
type DateRange = 'all' | '7' | '30' | '90'

type StudentMetric = {
  id: string
  name: string
  email: string
  attempts: number
  average: number
  best: number
  accuracy: number
  correct: number
  incorrect: number
  skipped: number
  lastAttempt?: string
}

type SubjectMetric = {
  subject: string
  attempts: number
  score: number
  accuracy: number
  correct: number
  questions: number
  time: number
}

const asNumber = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0
const percent = (value: number, total: number) => total > 0 ? Math.round((value / total) * 100) : 0
const fullDate = (value?: string) => value ? new Date(value).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '-'

function getStudentId(result: TestResult) {
  return typeof result.userId === 'object' ? String(result.userId?._id || result.userId?.email || '') : String(result.userId || '')
}

function getStudentName(result: TestResult) {
  return typeof result.userId === 'object' ? result.userId?.name || result.userId?.email || 'Unknown student' : 'Student'
}

function downloadCsv(filename: string, rows: Array<Record<string, string | number>>) {
  if (!rows.length) return
  const headers = Object.keys(rows[0])
  const csv = [headers.join(','), ...rows.map(row => headers.map(header => JSON.stringify(row[header] ?? '')).join(','))].join('\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(url)
}

function BarList({ items, empty = 'No data available for this range.' }: { items: Array<{ label: string; value: number; detail?: string }>; empty?: string }) {
  if (!items.length) return <div className="aa-empty">{empty}</div>
  const max = Math.max(...items.map(item => item.value), 1)
  return <div className="aa-bars">{items.map(item => (
    <div className="aa-bar-row" key={item.label}>
      <div className="aa-bar-label"><span>{item.label}</span><strong>{item.detail || item.value}</strong></div>
      <div className="aa-bar-track"><span style={{ width: `${Math.max(3, (item.value / max) * 100)}%` }} /></div>
    </div>
  ))}</div>
}

function KpiCard({ label, value, icon }: { label: string; value: string | number; icon: string }) {
  return <article className="aa-kpi">
    <span className="material-symbols-outlined" aria-hidden="true">{icon}</span>
    <div><p>{label}</p><strong>{value}</strong></div>
  </article>
}

function FilterBar({
  search, onSearchChange, studentFilter, onStudentChange, testFilter, onTestChange,
  students, tests, attemptCount, onReset,
}: {
  search: string
  onSearchChange: (value: string) => void
  studentFilter: string
  onStudentChange: (value: string) => void
  testFilter: string
  onTestChange: (value: string) => void
  students: AuthUser[]
  tests: MockTest[]
  attemptCount: number
  onReset: () => void
}) {
  return <div className="aa-filter-bar">
    <label className="aa-search">
      <span className="material-symbols-outlined" aria-hidden="true">search</span>
      <span className="aa-sr-only">Search attempts</span>
      <input value={search} onChange={event => onSearchChange(event.target.value)} placeholder="Search students, tests..." />
    </label>
    <label className="aa-sr-only" htmlFor="aa-student-filter">Filter by student</label>
    <select id="aa-student-filter" value={studentFilter} onChange={event => onStudentChange(event.target.value)}>
      <option>All students</option>
      {students.map(student => <option key={student._id} value={student._id}>{student.name}</option>)}
    </select>
    <label className="aa-sr-only" htmlFor="aa-test-filter">Filter by test</label>
    <select id="aa-test-filter" value={testFilter} onChange={event => onTestChange(event.target.value)}>
      <option>All tests</option>
      {tests.map(test => <option key={test._id} value={test.title}>{test.title}</option>)}
    </select>
    <button className="aa-reset" type="button" onClick={onReset}>Reset filters</button>
    <span className="aa-attempt-count">{attemptCount.toLocaleString()} {attemptCount === 1 ? 'attempt' : 'attempts'} in view</span>
  </div>
}

function ChartCard({ title, description, children, className = '' }: {
  title: string
  description: string
  children: ReactNode
  className?: string
}) {
  return <article className={`aa-card ${className}`.trim()}>
    <div className="aa-card-heading"><div><h2>{title}</h2><p>{description}</p></div></div>
    {children}
  </article>
}

function ActivityChart({ points }: { points: Array<{ key: string; label: string; attempts: number; registrations: number }> }) {
  if (!points.length) return <div className="aa-empty">No attempt or registration activity in this date range.</div>
  const maximum = Math.max(...points.flatMap(point => [point.attempts, point.registrations]), 1)
  return <>
    <div className="aa-chart-legend">
      <span><i className="aa-legend-attempts" />Attempts</span>
      <span><i className="aa-legend-registrations" />Registrations</span>
    </div>
    <div className="aa-activity-chart" role="img" aria-label={points.map(point => `${point.label}: ${point.attempts} attempts, ${point.registrations} registrations`).join('; ')}>
      {points.map(point => <div className="aa-chart-column" key={point.key}>
        <div className="aa-chart-bars">
          <span className="aa-chart-bar aa-chart-bar--attempts" style={{ height: `${Math.max(point.attempts ? 4 : 0, (point.attempts / maximum) * 100)}%` }} />
          <span className="aa-chart-bar aa-chart-bar--registrations" style={{ height: `${Math.max(point.registrations ? 4 : 0, (point.registrations / maximum) * 100)}%` }} />
        </div>
        <span className="aa-chart-date">{point.label}</span>
      </div>)}
    </div>
  </>
}

function OutcomeDonut({ correct, incorrect, skipped }: { correct: number; incorrect: number; skipped: number }) {
  const total = correct + incorrect + skipped
  const correctEnd = total ? (correct / total) * 100 : 0
  const incorrectEnd = total ? correctEnd + (incorrect / total) * 100 : correctEnd
  const style = total ? {
    background: `conic-gradient(var(--color-primary) 0% ${correctEnd}%, var(--color-error) ${correctEnd}% ${incorrectEnd}%, var(--color-border) ${incorrectEnd}% 100%)`,
  } : undefined
  return <div className="aa-outcome-content">
    <div className="aa-donut" style={style} role="img" aria-label={`${correct} correct, ${incorrect} incorrect, ${skipped} skipped`}>
      <div><strong>{total.toLocaleString()}</strong><span>responses</span></div>
    </div>
    <ul className="aa-outcome-legend">
      <li><i className="aa-legend-attempts" /><span>Correct</span><strong>{correct.toLocaleString()}</strong></li>
      <li><i className="aa-legend-incorrect" /><span>Incorrect</span><strong>{incorrect.toLocaleString()}</strong></li>
      <li><i className="aa-legend-skipped" /><span>Skipped</span><strong>{skipped.toLocaleString()}</strong></li>
    </ul>
  </div>
}

function LoadingSkeleton() {
  return <section className="aa-root aa-loading" aria-busy="true" aria-label="Loading analytics">
    <div className="aa-skeleton aa-skeleton-heading" />
    <div className="aa-skeleton aa-skeleton-filter" />
    <div className="aa-kpis">{Array.from({ length: 4 }, (_, index) => <div className="aa-skeleton aa-skeleton-kpi" key={index} />)}</div>
    <div className="aa-grid aa-grid--overview"><div className="aa-skeleton aa-skeleton-chart" /><div className="aa-skeleton aa-skeleton-chart" /></div>
  </section>
}

export default function AdminAnalysis() {
  const [tab, setTab] = useState<AnalysisTab>('overview')
  const [range, setRange] = useState<DateRange>('30')
  const [search, setSearch] = useState('')
  const [studentFilter, setStudentFilter] = useState('All students')
  const [testFilter, setTestFilter] = useState('All tests')
  const [results, setResults] = useState<TestResult[]>([])
  const [students, setStudents] = useState<AuthUser[]>([])
  const [tests, setTests] = useState<MockTest[]>([])
  const [questions, setQuestions] = useState<Question[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    Promise.all([
      testsAPI.getAllAdmin(),
      usersAPI.getAll('approved'),
      mockTestsAPI.getAll(),
      questionsAPI.getAll({ isActive: true, includeAnswers: true }),
    ]).then(([loadedResults, loadedStudents, loadedTests, loadedQuestions]) => {
      if (cancelled) return
      setResults(loadedResults)
      setStudents(loadedStudents)
      setTests(loadedTests)
      setQuestions(loadedQuestions)
    }).catch((loadError: unknown) => {
      if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Unable to load analytics data.')
    }).finally(() => {
      if (!cancelled) setLoading(false)
    })
    return () => { cancelled = true }
  }, [])

  const filteredResults = useMemo(() => {
    const cutoff = range === 'all' ? 0 : Date.now() - Number(range) * 24 * 60 * 60 * 1000
    return results.filter(result => {
      const studentName = getStudentName(result).toLowerCase()
      const matchesSearch = !search.trim() || studentName.includes(search.toLowerCase()) || result.testName.toLowerCase().includes(search.toLowerCase()) || result.subject.toLowerCase().includes(search.toLowerCase())
      const matchesStudent = studentFilter === 'All students' || getStudentId(result) === studentFilter
      const matchesTest = testFilter === 'All tests' || result.testName === testFilter
      return matchesSearch && matchesStudent && matchesTest && new Date(result.attemptedAt).getTime() >= cutoff
    })
  }, [range, results, search, studentFilter, testFilter])

  const metrics = useMemo(() => {
    const totalScore = filteredResults.reduce((sum, result) => sum + asNumber(result.score), 0)
    const totalMarks = filteredResults.reduce((sum, result) => sum + asNumber(result.totalMarks), 0)
    const correct = filteredResults.reduce((sum, result) => sum + asNumber(result.correct), 0)
    const incorrect = filteredResults.reduce((sum, result) => sum + asNumber(result.incorrect), 0)
    const skipped = filteredResults.reduce((sum, result) => sum + asNumber(result.unanswered), 0)
    const questionsAttempted = correct + incorrect + skipped
    const completed = filteredResults.filter(result => asNumber(result.unanswered) === 0).length
    return {
      attempts: filteredResults.length,
      averageScore: filteredResults.length ? totalScore / filteredResults.length : 0,
      averageAccuracy: percent(correct, questionsAttempted),
      highestScore: filteredResults.length ? Math.max(...filteredResults.map(result => asNumber(result.score))) : 0,
      completionRate: percent(completed, filteredResults.length),
      correct,
      incorrect,
      skipped,
      totalMarks,
    }
  }, [filteredResults])

  const studentMetrics = useMemo<StudentMetric[]>(() => {
    const map = new Map<string, StudentMetric>()
    filteredResults.forEach(result => {
      const id = getStudentId(result) || getStudentName(result)
      const existing = map.get(id) || { id, name: getStudentName(result), email: typeof result.userId === 'object' ? result.userId?.email || '' : '', attempts: 0, average: 0, best: 0, accuracy: 0, correct: 0, incorrect: 0, skipped: 0, lastAttempt: result.attemptedAt }
      existing.attempts += 1
      existing.average += asNumber(result.score)
      existing.best = Math.max(existing.best, asNumber(result.score))
      existing.correct += asNumber(result.correct)
      existing.incorrect += asNumber(result.incorrect)
      existing.skipped += asNumber(result.unanswered)
      if (!existing.lastAttempt || new Date(result.attemptedAt) > new Date(existing.lastAttempt)) existing.lastAttempt = result.attemptedAt
      map.set(id, existing)
    })
    return [...map.values()].map(student => ({ ...student, average: student.attempts ? student.average / student.attempts : 0, accuracy: percent(student.correct, student.correct + student.incorrect + student.skipped) })).sort((a, b) => b.average - a.average)
  }, [filteredResults])

  const subjectMetrics = useMemo<SubjectMetric[]>(() => {
    const map = new Map<string, SubjectMetric>()
    filteredResults.forEach(result => {
      const scores = result.subjectWiseScores?.length ? result.subjectWiseScores : [{ subject: result.subject || 'Uncategorized', score: result.score, maxScore: result.totalMarks, percentage: percent(result.score, result.totalMarks) }]
      scores.forEach(item => {
        const subject = item.subject || 'Uncategorized'
        const existing = map.get(subject) || { subject, attempts: 0, score: 0, accuracy: 0, correct: 0, questions: 0, time: 0 }
        existing.attempts += 1
        existing.score += asNumber(item.percentage)
        existing.time += asNumber(result.duration)
        map.set(subject, existing)
      })
      const subject = result.subject || 'Uncategorized'
      const existing = map.get(subject)
      if (existing) {
        existing.correct += asNumber(result.correct)
        existing.questions += asNumber(result.totalQuestions)
      }
    })
    return [...map.values()].map(item => ({ ...item, score: item.attempts ? item.score / item.attempts : 0, accuracy: percent(item.correct, item.questions), time: item.attempts ? item.time / item.attempts : 0 })).sort((a, b) => b.score - a.score)
  }, [filteredResults])

  const testMetrics = useMemo(() => [...new Set(filteredResults.map(result => result.testName))].map(testName => {
    const rows = filteredResults.filter(result => result.testName === testName)
    const scores = rows.map(result => asNumber(result.score))
    const correct = rows.reduce((sum, result) => sum + asNumber(result.correct), 0)
    const total = rows.reduce((sum, result) => sum + asNumber(result.totalQuestions), 0)
    return { testName, attempts: rows.length, average: scores.reduce((sum, score) => sum + score, 0) / rows.length, highest: Math.max(...scores), lowest: Math.min(...scores), accuracy: percent(correct, total), completion: percent(rows.filter(result => !asNumber(result.unanswered)).length, rows.length) }
  }).sort((a, b) => b.attempts - a.attempts), [filteredResults])

  const questionMetrics = useMemo(() => {
    const map = new Map<string, { id: string; attempts: number; optionCounts: number[] }>()
    filteredResults.forEach(result => Object.entries(result.answers || {}).forEach(([id, answer]) => {
      const current = map.get(id) || { id, attempts: 0, optionCounts: [] }
      current.attempts += 1
      const option = Number(answer)
      current.optionCounts[option] = (current.optionCounts[option] || 0) + 1
      map.set(id, current)
    }))
    return [...map.values()].sort((a, b) => b.attempts - a.attempts).slice(0, 12)
  }, [filteredResults])

  const trend = useMemo(() => {
    const cutoff = range === 'all' ? 0 : Date.now() - Number(range) * 24 * 60 * 60 * 1000
    const map = new Map<string, { attempts: number; registrations: number }>()
    filteredResults.forEach(result => {
      const date = new Date(result.attemptedAt)
      if (!Number.isFinite(date.getTime())) return
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      const current = map.get(key) || { attempts: 0, registrations: 0 }
      current.attempts += 1
      map.set(key, current)
    })
    students.forEach(student => {
      if (!student.createdAt) return
      const date = new Date(student.createdAt)
      if (!Number.isFinite(date.getTime()) || date.getTime() < cutoff) return
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      const current = map.get(key) || { attempts: 0, registrations: 0 }
      current.registrations += 1
      map.set(key, current)
    })
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-10).map(([key, value]) => ({
      key,
      label: new Date(`${key}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }),
      ...value,
    }))
  }, [filteredResults, range, students])

  const exportRows = () => downloadCsv('cet-admin-analytics.csv', filteredResults.map(result => ({ student: getStudentName(result), test: result.testName, subject: result.subject, score: result.score, totalMarks: result.totalMarks, accuracy: percent(asNumber(result.correct), asNumber(result.totalQuestions)), attemptedAt: fullDate(result.attemptedAt) })))
  const resetFilters = () => {
    setSearch('')
    setStudentFilter('All students')
    setTestFilter('All tests')
    setRange('30')
  }

  const tabs: Array<{ id: AnalysisTab; label: string; icon: string }> = [
    { id: 'overview', label: 'Overview', icon: 'dashboard' },
    { id: 'students', label: 'Students', icon: 'group' },
    { id: 'tests', label: 'Tests', icon: 'quiz' },
    { id: 'subjects', label: 'Subjects & Chapters', icon: 'category' },
    { id: 'questions', label: 'Questions', icon: 'help' },
    { id: 'leaderboard', label: 'Leaderboard', icon: 'leaderboard' },
    { id: 'reports', label: 'Reports', icon: 'download' },
  ]

  if (loading) return <LoadingSkeleton />
  if (error) return <div className="aa-state aa-state--error"><span className="material-symbols-outlined">error</span><h2>Analytics unavailable</h2><p>{error}</p><button type="button" onClick={() => window.location.reload()}>Retry</button></div>

  return (
    <section className="aa-root">
      <div className="aa-heading">
        <div><p className="aa-kicker">MHT-CET · Admin reporting</p><h1>Analysis Dashboard</h1><p>Clear insights into student progress and exam performance.</p></div>
        <div className="aa-heading-actions">
          <label className="aa-date-range"><span>Date range</span><select value={range} onChange={event => setRange(event.target.value as DateRange)} aria-label="Date range"><option value="all">All time</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select></label>
          <details className="aa-export">
            <summary><span className="material-symbols-outlined" aria-hidden="true">download</span>Export</summary>
            <div className="aa-export-menu">
              <button type="button" onClick={exportRows}><span className="material-symbols-outlined" aria-hidden="true">table_view</span>Export CSV</button>
              <button type="button" onClick={() => window.print()}><span className="material-symbols-outlined" aria-hidden="true">print</span>Print report</button>
            </div>
          </details>
        </div>
      </div>
      <div className="aa-tabs" role="tablist" aria-label="Analytics sections">{tabs.map(item => <button key={item.id} id={`aa-tab-${item.id}`} type="button" role="tab" aria-controls="aa-panel" aria-selected={tab === item.id} className={tab === item.id ? 'is-active' : ''} onClick={() => setTab(item.id)}><span className="material-symbols-outlined" aria-hidden="true">{item.icon}</span>{item.label}</button>)}</div>
      <FilterBar
        search={search}
        onSearchChange={setSearch}
        studentFilter={studentFilter}
        onStudentChange={setStudentFilter}
        testFilter={testFilter}
        onTestChange={setTestFilter}
        students={students}
        tests={tests}
        attemptCount={filteredResults.length}
        onReset={resetFilters}
      />

      <div id="aa-panel" role="tabpanel" tabIndex={0} aria-labelledby={`aa-tab-${tab}`}>
      {tab === 'overview' && <>
        <div className="aa-kpis">{[
          ['Total Attempts', metrics.attempts, 'history'],
          ['Average Score', metrics.averageScore.toFixed(1), 'speed'],
          ['Average Accuracy', metrics.attempts ? `${metrics.averageAccuracy}%` : '—', 'target'],
          ['Completion Rate', metrics.attempts ? `${metrics.completionRate}%` : '—', 'task_alt'],
        ].map(([label, value, icon]) => <KpiCard key={String(label)} label={String(label)} value={value as string | number} icon={String(icon)} />)}</div>
        <div className="aa-secondary-stats" aria-label="Additional totals">
          <div><span>Total Students</span><strong>{students.length.toLocaleString()}</strong></div>
          <div><span>Total Tests</span><strong>{tests.length.toLocaleString()}</strong></div>
          <div><span>Total Questions</span><strong>{questions.length.toLocaleString()}</strong></div>
          <div><span>Highest Score</span><strong>{metrics.attempts ? metrics.highestScore.toLocaleString() : '—'}</strong></div>
        </div>
        <div className="aa-grid aa-grid--overview">
          <ChartCard title="Attempts and registrations" description="Daily activity in the selected date range." className="aa-card--wide">
            <ActivityChart points={trend} />
          </ChartCard>
          <ChartCard title="Outcome mix" description="Answer outcomes from visible attempts.">
            <OutcomeDonut correct={metrics.correct} incorrect={metrics.incorrect} skipped={metrics.skipped} />
          </ChartCard>
        </div>
        <div className="aa-grid aa-insights">
          {subjectMetrics.some(subject => subject.questions > 0) && <ChartCard title="Subject-wise accuracy" description="Accuracy based on stored correct-answer and question counts.">
            <BarList items={subjectMetrics.filter(subject => subject.questions > 0).map(subject => ({ label: subject.subject, value: subject.accuracy, detail: `${subject.accuracy}%` }))} />
          </ChartCard>}
          {studentMetrics.length > 0 && <ChartCard title="Top 5 students" description="Ranked by average score across visible attempts.">
            <div className="aa-ranking">{studentMetrics.slice(0, 5).map((student, index) => <div key={student.id}><b>{index + 1}</b><span>{student.name}</span><strong>{student.average.toFixed(1)}</strong></div>)}</div>
          </ChartCard>}
        </div>
        {filteredResults.length > 0 && <DataTable title="Recent attempts" subtitle="Latest attempts matching the selected filters." headers={['Student', 'Test', 'Score', 'Accuracy', 'Attempted']} rows={[...filteredResults].sort((a, b) => new Date(b.attemptedAt).getTime() - new Date(a.attemptedAt).getTime()).slice(0, 10).map(result => [getStudentName(result), result.testName, `${result.score} / ${result.totalMarks}`, `${percent(asNumber(result.correct), asNumber(result.totalQuestions))}%`, fullDate(result.attemptedAt)])} empty="No recent attempts match the selected filters." />}
        {filteredResults.length === 0 && <div className="aa-empty-panel"><span className="material-symbols-outlined" aria-hidden="true">query_stats</span><h2>No attempts in this view</h2><p>Try changing the date range or resetting your filters.</p></div>}
      </>}

      {tab === 'students' && <DataTable title="Student analysis" subtitle="Attempts, scores, accuracy, and answer outcomes by student." headers={['Student', 'Tests attempted', 'Average score', 'Best score', 'Accuracy', 'Correct / Wrong / Skipped', 'Last attempt']} rows={studentMetrics.map(student => [student.name, student.attempts, student.average.toFixed(1), student.best, `${student.accuracy}%`, `${student.correct} / ${student.incorrect} / ${student.skipped}`, fullDate(student.lastAttempt)])} empty="No student attempts match the current filters." />}
      {tab === 'tests' && <DataTable title="Test analysis" subtitle="Compare attempts, scores, accuracy, and completion by test." headers={['Test', 'Attempts', 'Average', 'Highest', 'Lowest', 'Accuracy', 'Completion']} rows={testMetrics.map(test => [test.testName, test.attempts, test.average.toFixed(1), test.highest, test.lowest, `${test.accuracy}%`, `${test.completion}%`])} empty="No test attempts match the current filters." />}
      {tab === 'subjects' && <DataTable title="Subject and chapter analysis" subtitle="Subject metrics are computed from stored subject-wise result snapshots." headers={['Subject', 'Attempts', 'Average %', 'Accuracy', 'Correct', 'Questions', 'Avg time']} rows={subjectMetrics.map(subject => [subject.subject, subject.attempts, `${subject.score.toFixed(1)}%`, `${subject.accuracy}%`, subject.correct, subject.questions, `${Math.round(subject.time / 60)}m`])} empty="No subject data is available in the selected range." />}
      {tab === 'questions' && <DataTable title="Question analysis" subtitle="Question attempts and selected option distribution from stored answer snapshots." headers={['Question ID', 'Attempts', 'Most selected option', 'Option distribution']} rows={questionMetrics.map(question => { const option = question.optionCounts.indexOf(Math.max(...question.optionCounts)); return [question.id, question.attempts, option >= 0 ? `Option ${option + 1}` : '-', question.optionCounts.map((count, index) => `${index + 1}:${count || 0}`).join('  ')] })} empty="No answer-level snapshots are stored for the selected attempts." />}
      {tab === 'leaderboard' && <>
        <LeaderboardShowcase students={studentMetrics} />
        <DataTable title="Overall leaderboard" subtitle="Ranked by average score across the selected attempts." headers={['Rank', 'Student', 'Attempts', 'Average score', 'Best score', 'Accuracy', 'Percentile']} rows={studentMetrics.map((student, index) => { const bestResult = filteredResults.filter(result => getStudentId(result) === student.id).sort((a, b) => asNumber(b.score) - asNumber(a.score))[0]; return [index + 1, student.name, student.attempts, student.average.toFixed(1), student.best, `${student.accuracy}%`, bestResult?.percentile ? `${asNumber(bestResult.percentile).toFixed(1)}%` : '-'] })} empty="No leaderboard data is available." />
      </>}
      {tab === 'reports' && <div className="aa-report-panel"><div><p className="aa-kicker">Export center</p><h2>Build a filtered report</h2><p>Current filters include {filteredResults.length} attempts, {studentMetrics.length} students, and {subjectMetrics.length} subjects. Use the Export menu above to download CSV or print this filtered view.</p></div></div>}
      </div>
    </section>
  )
}

function LeaderboardShowcase({ students }: { students: StudentMetric[] }) {
  const [search, setSearch] = useState('')
  const [selectedStudent, setSelectedStudent] = useState<StudentMetric | null>(null)
  const [replayKey, setReplayKey] = useState(0)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const podium = [
    { student: students[1], rank: 2 },
    { student: students[0], rank: 1 },
    { student: students[2], rank: 3 },
  ]
  const remainingStudents = students.slice(3)
  const filteredStudents = remainingStudents.filter(student =>
    student.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  const maximumAverage = Math.max(...students.map(student => student.average), 1)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (selectedStudent && !dialog.open) dialog.showModal()
    else if (!selectedStudent && dialog.open) dialog.close()
  }, [selectedStudent])

  const studentRank = selectedStudent
    ? students.findIndex(student => student.id === selectedStudent.id) + 1
    : 0
  const studentAbove = studentRank > 1 ? students[studentRank - 2] : null

  return <section className="aa-leaderboard-showcase">
    <div className="aa-leaderboard-stage">
      <div className="aa-leaderboard-heading">
        <div>
          <p className="aa-kicker">Top performers</p>
          <h2><span className="material-symbols-outlined" aria-hidden="true">emoji_events</span>Leaderboard spotlight</h2>
          <p>The strongest average scores in the selected period.</p>
        </div>
        <button className="aa-leaderboard-replay" type="button" onClick={() => setReplayKey(value => value + 1)}>
          <span className="material-symbols-outlined" aria-hidden="true">replay</span>Replay
        </button>
      </div>
      {students.length > 0 ? <div className="aa-podium" key={replayKey}>
        {podium.map(({ student, rank }) => student ? <article key={student.id} className={`aa-podium-place aa-podium-place--rank-${rank}`}>
          <button className="aa-podium-avatar" type="button" aria-label={`Show details for ${student.name}`} onClick={() => setSelectedStudent(student)}>
            {rank === 1 && <span className="aa-podium-crown material-symbols-outlined" aria-hidden="true">workspace_premium</span>}
            {student.name.trim().charAt(0).toUpperCase() || 'S'}
            <span className="aa-podium-medal" aria-hidden="true">{rank}</span>
          </button>
          <strong title={student.name}>{student.name}</strong>
          <span>{student.attempts} test{student.attempts === 1 ? '' : 's'} · {student.accuracy}% accuracy</span>
          <b>{student.average.toFixed(1)} <small>avg</small></b>
          <div className="aa-podium-column" aria-label={`Rank ${rank}`}><span>{rank}</span></div>
        </article> : <div key={`empty-${rank}`} className={`aa-podium-place aa-podium-place--rank-${rank} aa-podium-place--empty`} aria-hidden="true">
          <div className="aa-podium-column"><span>{rank}</span></div>
        </div>)}
      </div> : <div className="aa-leaderboard-empty">No students have attempts in this period yet.</div>}
    </div>
    <div className="aa-leaderboard-tools">
      <label>
        <span className="material-symbols-outlined" aria-hidden="true">search</span>
        <span className="aa-sr-only">Search leaderboard students</span>
        <input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search students" />
      </label>
    </div>
    {remainingStudents.length > 0 && <ol className="aa-leaderboard-list">
      {filteredStudents.map(student => {
        const rank = students.findIndex(item => item.id === student.id) + 1
        const progress = Math.max(0, Math.min(100, (student.average / maximumAverage) * 100))
        return <li key={student.id}>
          <button className="aa-leaderboard-row" type="button" onClick={() => setSelectedStudent(student)} aria-label={`Rank ${rank}, ${student.name}, ${student.average.toFixed(1)} average, ${student.attempts} attempts`}>
            <span className="aa-list-rank">{rank}</span>
            <span className="aa-list-avatar">{student.name.trim().charAt(0).toUpperCase() || 'S'}</span>
            <span className="aa-leaderboard-row-main">
              <strong>{student.name}</strong>
              <span className="aa-leaderboard-bar" aria-hidden="true"><i style={{ width: `${progress}%` }} /></span>
            </span>
            <span className="aa-list-attempts">{student.attempts} attempt{student.attempts === 1 ? '' : 's'}</span>
            <b className="aa-list-score">{student.average.toFixed(1)} <small>avg</small></b>
          </button>
        </li>
      })}
      {!filteredStudents.length && <li className="aa-leaderboard-empty">No students match “{search.trim()}”.</li>}
    </ol>}
    <dialog
      ref={dialogRef}
      className="aa-leaderboard-dialog"
      aria-labelledby="aa-leaderboard-dialog-title"
      onClose={() => setSelectedStudent(null)}
      onClick={event => {
        if (event.target === event.currentTarget) setSelectedStudent(null)
      }}
    >
      {selectedStudent && <>
        <button className="aa-leaderboard-dialog-close" type="button" aria-label="Close student details" onClick={() => setSelectedStudent(null)}>
          <span className="material-symbols-outlined" aria-hidden="true">close</span>
        </button>
        <span className="aa-leaderboard-dialog-rank">Rank {studentRank} of {students.length}</span>
        <h3 id="aa-leaderboard-dialog-title">{selectedStudent.name}</h3>
        <p><strong>{selectedStudent.average.toFixed(1)}</strong> average score across {selectedStudent.attempts} attempt{selectedStudent.attempts === 1 ? '' : 's'}.</p>
        <p>Best score: <strong>{selectedStudent.best}</strong> · Accuracy: <strong>{selectedStudent.accuracy}%</strong></p>
        <p>{studentAbove
          ? `${(studentAbove.average - selectedStudent.average).toFixed(1)} points behind rank ${studentRank - 1}.`
          : 'Leading the leaderboard.'}</p>
      </>}
    </dialog>
  </section>
}

function DataTable({ title, subtitle, headers, rows, empty }: { title: string; subtitle: string; headers: string[]; rows: Array<Array<string | number>>; empty: string }) {
  const [page, setPage] = useState(0)
  const [sortIndex, setSortIndex] = useState<number | null>(null)
  const [descending, setDescending] = useState(false)
  const pageSize = 10
  const sortedRows = useMemo(() => {
    if (sortIndex === null) return rows
    return [...rows].sort((left, right) => {
      const a = left[sortIndex]
      const b = right[sortIndex]
      const numericA = Number(a)
      const numericB = Number(b)
      const comparison = Number.isNaN(numericA) || Number.isNaN(numericB)
        ? String(a).localeCompare(String(b))
        : numericA - numericB
      return descending ? -comparison : comparison
    })
  }, [descending, rows, sortIndex])
  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize))
  const visibleRows = sortedRows.slice(page * pageSize, (page + 1) * pageSize)
  useEffect(() => { setPage(0) }, [rows])
  const isLeaderboard = title.toLowerCase().includes('leaderboard')
  return <article className={`aa-card aa-table-card${isLeaderboard ? ' aa-table-card--leaderboard' : ''}`}><div className="aa-card-heading"><div><h2>{title}</h2><p>{subtitle}</p></div><span className="aa-card-badge">{rows.length} rows</span></div>{rows.length ? <><div className="aa-table-wrap"><table><thead><tr>{headers.map((header, headerIndex) => <th key={header}><button type="button" onClick={() => { if (sortIndex === headerIndex) setDescending(value => !value); else { setSortIndex(headerIndex); setDescending(false) } }}>{header}<span className="material-symbols-outlined" aria-hidden="true">{sortIndex === headerIndex ? (descending ? 'south' : 'north') : 'unfold_more'}</span></button></th>)}</tr></thead><tbody>{visibleRows.map((row, rowIndex) => <tr key={`${page}-${rowIndex}`}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell}</td>)}</tr>)}</tbody></table></div><div className="aa-pagination"><span>Showing {page * pageSize + 1}-{Math.min((page + 1) * pageSize, sortedRows.length)} of {sortedRows.length}</span><div><button type="button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>Previous</button><strong>{page + 1} / {pageCount}</strong><button type="button" disabled={page >= pageCount - 1} onClick={() => setPage(value => value + 1)}>Next</button></div></div></> : <div className="aa-empty">{empty}</div>}</article>
}
