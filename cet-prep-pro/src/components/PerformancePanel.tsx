import { useEffect, useMemo, useState } from 'react'
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  Filler,
  Tooltip,
  Legend,
} from 'chart.js'
import { Bar, Line } from 'react-chartjs-2'
import { ArrowRight, BarChart3, Clock3, Target, TrendingUp } from 'lucide-react'
import StudentTopbar from './StudentTopbar'
import type { MobileNavigationProps, Page } from './Sidebar'
import { testsAPI, type TestResult } from '../lib/api'
import '../performance.css'

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, Filler, Tooltip, Legend)

interface Props extends MobileNavigationProps {
  onNavigate?: (page: Page) => void
}

const filterResults = (results: TestResult[], range: string) => {
  if (range === 'all') return results
  const days = range === '7' ? 7 : range === '30' ? 30 : 90
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
  return results.filter(result => {
    const time = new Date(result.attemptedAt).getTime()
    return Number.isFinite(time) && time >= cutoff
  })
}

export default function PerformancePanel({ onNavigate, mobileNavOpen, onOpenMobileNav }: Props) {
  const [results, setResults] = useState<TestResult[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [range, setRange] = useState('all')

  useEffect(() => {
    let cancelled = false
    testsAPI.getDashboardResults(true)
      .then(data => { if (!cancelled) setResults(data) })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Performance data could not be loaded.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const filtered = useMemo(() => filterResults(
    [...results].sort((a, b) => new Date(a.attemptedAt).getTime() - new Date(b.attemptedAt).getTime()),
    range,
  ), [results, range])

  const valid = filtered.filter(result => Number.isFinite(result.score) && Number.isFinite(result.totalMarks) && result.totalMarks > 0)
  const totalScore = valid.reduce((sum, result) => sum + result.score, 0)
  const totalMarks = valid.reduce((sum, result) => sum + result.totalMarks, 0)
  const averageScore = totalMarks ? totalScore / totalMarks * 100 : null
  const accuracies = valid.map(result => {
    const attempted = (result.correct ?? 0) + (result.incorrect ?? 0)
    return attempted > 0 && typeof result.correct === 'number' ? result.correct / attempted * 100 : null
  }).filter((value): value is number => value !== null)
  const averageAccuracy = accuracies.length ? accuracies.reduce((sum, value) => sum + value, 0) / accuracies.length : null
  const improvement = valid.length >= 2
    ? valid[valid.length - 1].score / valid[valid.length - 1].totalMarks * 100
      - valid[0].score / valid[0].totalMarks * 100
    : null
  const solved = valid.reduce((sum, result) => sum + (typeof result.correct === 'number' && typeof result.incorrect === 'number'
    ? result.correct + result.incorrect
    : result.questionIds?.length || result.totalQuestions || 0), 0)

  const subjectMap = new Map<string, { score: number; max: number; tests: number }>()
  valid.forEach(result => result.subjectWiseScores?.forEach(subject => {
    const current = subjectMap.get(subject.subject) || { score: 0, max: 0, tests: 0 }
    current.score += subject.score
    current.max += subject.maxScore
    current.tests += 1
    subjectMap.set(subject.subject, current)
  }))
  const subjects = [...subjectMap.entries()].map(([name, value]) => ({
    name,
    score: value.score,
    max: value.max,
    tests: value.tests,
    percentage: value.max ? value.score / value.max * 100 : null,
  }))

  const trendData = {
    labels: valid.map(result => new Date(result.attemptedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })),
    datasets: [{
      label: 'Score rate',
      data: valid.map(result => Number((result.score / result.totalMarks * 100).toFixed(1))),
      borderColor: '#FFC928',
      backgroundColor: 'rgba(255, 201, 40, 0.16)',
      fill: true,
      tension: 0.35,
      pointRadius: 3,
    }],
  }
  const subjectData = {
    labels: subjects.map(subject => subject.name),
    datasets: [{
      label: 'Score rate',
      data: subjects.map(subject => subject.percentage === null ? 0 : Number(subject.percentage.toFixed(1))),
      backgroundColor: ['#FFC928', '#79A7FF', '#73C69A'],
      borderRadius: 8,
    }],
  }
  const chartOptions = { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { intersect: false } }, scales: { y: { beginAtZero: true, suggestedMax: 100, ticks: { callback: (value: number | string) => `${value}%` } } } }

  const weakSubjects = subjects.filter(subject => subject.percentage !== null && subject.percentage < 55)
  const strongest = subjects.filter(subject => subject.percentage !== null).sort((a, b) => (b.percentage || 0) - (a.percentage || 0))[0]
  const summary = valid.length === 0
    ? 'Complete a mock test to generate a personal performance summary.'
    : `${strongest ? `${strongest.name} is your strongest recorded subject. ` : ''}${weakSubjects.length ? `${weakSubjects.map(subject => subject.name).join(', ')} needs focused revision. ` : 'Your subject performance is balanced. '}${improvement !== null ? `Your latest score changed by ${improvement >= 0 ? '+' : ''}${improvement.toFixed(1)} percentage points from your first attempt in this range.` : 'More attempts are needed to measure improvement.'}`

  return (
    <div className="db-root">
      <main className="db-main">
        <StudentTopbar pageTitle="Performance" onNavigate={onNavigate} mobileNavOpen={mobileNavOpen} onOpenMobileNav={onOpenMobileNav} />
        <div className="performance-content">
          <header className="performance-heading">
            <div><p>PERFORMANCE INTELLIGENCE</p><h1>Performance</h1><span>Complete analytics from your recorded test history.</span></div>
            <label>Period
              <select value={range} onChange={event => setRange(event.target.value)}>
                <option value="7">Last 7 days</option>
                <option value="30">Last 30 days</option>
                <option value="90">Last 90 days</option>
                <option value="all">All-time</option>
              </select>
            </label>
          </header>

          {loading ? <div className="performance-state" role="status">Loading performance data…</div> : error ? <div className="performance-state is-error" role="alert">{error}</div> : (
            <>
              <section className="performance-metrics" aria-label="Overall performance overview">
                {[
                  ['Average score', averageScore === null ? '—' : `${averageScore.toFixed(1)}%`, Target],
                  ['Overall accuracy', averageAccuracy === null ? '—' : `${averageAccuracy.toFixed(1)}%`, TrendingUp],
                  ['Examinations', String(valid.length), BarChart3],
                  ['Questions solved', String(solved), Clock3],
                  ['Improvement', improvement === null ? '—' : `${improvement >= 0 ? '+' : ''}${improvement.toFixed(1)} pp`, TrendingUp],
                ].map(([label, value, Icon]) => (
                  <article key={String(label)}><span><Icon size={18} /></span><small>{String(label)}</small><strong>{String(value)}</strong></article>
                ))}
              </section>

              <section className="performance-grid">
                <article className="performance-card">
                  <div className="performance-card-heading"><div><p>TRENDS</p><h2>Test performance</h2></div></div>
                  {valid.length ? <div className="performance-chart"><Line data={trendData} options={chartOptions} /></div> : <div className="performance-empty">No attempts are available for this period.</div>}
                </article>
                <article className="performance-card">
                  <div className="performance-card-heading"><div><p>SUBJECT COMPARISON</p><h2>Score by subject</h2></div></div>
                  {subjects.length ? <div className="performance-chart"><Bar data={subjectData} options={chartOptions} /></div> : <div className="performance-empty">Subject-wise scores are unavailable.</div>}
                </article>
              </section>

              <section className="performance-card performance-intelligence">
                <div><p>AI PERFORMANCE INTELLIGENCE</p><h2>Personalised performance summary</h2></div>
                <span>{summary}</span>
              </section>

              <section className="performance-card">
                <div className="performance-card-heading"><div><p>SUBJECT-WISE PERFORMANCE</p><h2>Recorded subject analysis</h2></div></div>
                {subjects.length ? (
                  <div className="performance-subject-grid">
                    {subjects.map(subject => (
                      <article key={subject.name}>
                        <div><strong>{subject.name}</strong><span>{subject.percentage?.toFixed(1) ?? '—'}%</span></div>
                        <div className="performance-progress"><span style={{ width: `${subject.percentage ?? 0}%` }} /></div>
                        <small>{subject.score.toFixed(1)} / {subject.max.toFixed(1)} marks · {subject.tests} test{subject.tests === 1 ? '' : 's'}</small>
                      </article>
                    ))}
                  </div>
                ) : <div className="performance-empty">No subject-level result data is available.</div>}
              </section>

              <section className="performance-card">
                <div className="performance-card-heading"><div><p>TEST-WISE HISTORY</p><h2>Recent examinations</h2></div></div>
                {valid.length ? (
                  <div className="performance-table-wrap">
                    <table className="performance-table">
                      <thead><tr><th>Test</th><th>Date</th><th>Marks</th><th>Accuracy</th><th>Percentile</th><th></th></tr></thead>
                      <tbody>{[...valid].reverse().map(result => {
                        const attempted = (result.correct ?? 0) + (result.incorrect ?? 0)
                        const accuracy = attempted > 0 && typeof result.correct === 'number' ? result.correct / attempted * 100 : null
                        return (
                          <tr key={result._id}>
                            <td>{result.testName}</td>
                            <td>{new Date(result.attemptedAt).toLocaleDateString()}</td>
                            <td>{result.score} / {result.totalMarks}</td>
                            <td>{accuracy === null ? '—' : `${accuracy.toFixed(1)}%`}</td>
                            <td>{result.percentile > 0 ? result.percentile.toFixed(2) : '—'}</td>
                            <td><button type="button" onClick={() => onNavigate?.('results')}>Open <ArrowRight size={14} /></button></td>
                          </tr>
                        )
                      })}</tbody>
                    </table>
                  </div>
                ) : <div className="performance-empty">No completed tests have been recorded.</div>}
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
