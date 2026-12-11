import { useCallback, useEffect, useState } from 'react'
import { Activity, Download, Eye, FileText, RefreshCw } from 'lucide-react'
import { examReportsAPI, type TeacherExamReport, type TeacherExamReportListItem } from '../lib/api'
import { downloadTeacherExamReportPdf } from '../lib/teacherExamReportPdf'
import '../examReports.css'

const dateTime = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
  : '—'
const number = (value?: number | null, digits = 1) => value === null || value === undefined || !Number.isFinite(value)
  ? '—'
  : value.toLocaleString('en-IN', { maximumFractionDigits: digits })
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'The report could not be loaded.'

export default function AdminExamReports() {
  const [reports, setReports] = useState<TeacherExamReportListItem[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [report, setReport] = useState<TeacherExamReport | null>(null)
  const [loadingList, setLoadingList] = useState(true)
  const [loadingReport, setLoadingReport] = useState(false)
  const [regenerating, setRegenerating] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refreshList = useCallback(async (showLoading = false) => {
    if (showLoading) setLoadingList(true)
    try {
      const response = await examReportsAPI.list()
      setReports(response.reports)
      setSelectedId(current => response.reports.some(item => item.assignmentId === current)
        ? current
        : response.reports[0]?.assignmentId || '')
      setError('')
    } catch (loadError) {
      setError(messageOf(loadError))
    } finally {
      if (showLoading) setLoadingList(false)
    }
  }, [])

  useEffect(() => {
    void refreshList(true)
    const interval = window.setInterval(() => { void refreshList() }, 15_000)
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') void refreshList()
    }
    window.addEventListener('focus', refreshOnFocus)
    return () => {
      window.clearInterval(interval)
      window.removeEventListener('focus', refreshOnFocus)
    }
  }, [refreshList])

  useEffect(() => {
    if (!selectedId) {
      setReport(null)
      setLoadingReport(false)
      return
    }
    let active = true
    const loadReport = async () => {
      try {
        const response = await examReportsAPI.get(selectedId)
        if (active) {
          setReport(response.report)
          setError('')
        }
      } catch (loadError) {
        if (active) setError(messageOf(loadError))
      } finally {
        if (active) setLoadingReport(false)
      }
    }
    setReport(null)
    setLoadingReport(true)
    void loadReport()
    const interval = window.setInterval(() => { void loadReport() }, 15_000)
    return () => {
      active = false
      window.clearInterval(interval)
    }
  }, [selectedId])

  const regenerate = async () => {
    if (!selectedId) return
    setRegenerating(true)
    setError('')
    setNotice('')
    try {
      const response = await examReportsAPI.regenerate(selectedId)
      setReport(response.report)
      await refreshList()
      setNotice(response.report.status === 'ready'
        ? response.report.isFinal
          ? 'Final report refreshed from the latest official examination results.'
          : 'Live report refreshed from the latest submitted results.'
        : response.report.status === 'upcoming'
          ? 'The report will be available as soon as the first student submission is processed.'
          : 'The submitted result is still processing. The report will update automatically.')
    } catch (regenerateError) {
      setError(messageOf(regenerateError))
    } finally {
      setRegenerating(false)
    }
  }

  const download = async () => {
    if (!report || report.status !== 'ready') return
    setDownloading(true)
    setError('')
    try {
      await downloadTeacherExamReportPdf(report)
    } catch (downloadError) {
      setError(messageOf(downloadError))
    } finally {
      setDownloading(false)
    }
  }

  const selected = reports.find(item => item.assignmentId === selectedId)
  const ready = report?.status === 'ready' && Boolean(report.exam && report.summary)

  return (
    <section className="aer-page">
      <header className="aer-page-header">
        <div>
          <p className="aer-eyebrow"><Activity size={14} /> ACADEMIC INTELLIGENCE</p>
          <h1>EXAM REPORTS</h1>
          <p>Live batch reports update as students complete the exam; absences are finalized when it closes.</p>
        </div>
        <button className="aer-button aer-button--light" type="button" onClick={() => void refreshList(true)} disabled={loadingList}>
          <RefreshCw size={16} className={loadingList ? 'aer-spin' : ''} /> Refresh
        </button>
      </header>

      {error && <div className="aer-message aer-message--error" role="alert">{error}</div>}
      {notice && <div className="aer-message aer-message--success" role="status">{notice}</div>}

      <div className="aer-workspace">
        <aside className="aer-list-panel">
          <div className="aer-list-heading">
            <div>
              <span className="aer-eyebrow">REPORT LIBRARY</span>
              <h2>Exam reports</h2>
            </div>
            <span className="aer-count">{reports.length}</span>
          </div>
          {loadingList && reports.length === 0 ? (
            <p className="aer-empty-copy">Loading exam reports…</p>
          ) : reports.length === 0 ? (
            <div className="aer-empty-state">
              <FileText size={26} />
              <strong>No student submissions yet</strong>
              <span>A live batch report appears as soon as the first submitted result is processed.</span>
            </div>
          ) : (
            <div className="aer-report-list">
              {reports.map(item => (
                <button
                  type="button"
                  key={item.assignmentId}
                  className={`aer-report-item${selectedId === item.assignmentId ? ' aer-report-item--selected' : ''}`}
                  onClick={() => {
                    setNotice('')
                    setSelectedId(item.assignmentId)
                  }}
                  aria-current={selectedId === item.assignmentId ? 'true' : undefined}
                >
                  <span className="aer-report-item-icon"><FileText size={17} /></span>
                  <span className="aer-report-item-body">
                    <strong>{item.examName}</strong>
                    <span>{item.classBatch} · {item.isFinal ? `Closed ${dateTime(item.completionDate)}` : `Updated ${dateTime(item.completionDate)}`}</span>
                    <span className={`aer-status aer-status--${item.status}`}>
                      <i /> {item.status === 'processing'
                        ? 'Processing submitted result'
                        : item.isFinal ? 'Final report' : 'Live report'}
                    </span>
                    <span className="aer-item-stats">
                      Appeared {item.appearedStudents ?? '—'}
                      {!item.isFinal ? ` · Pending ${item.notYetCompleted}` : ''}
                      {item.averageScore !== null ? ` · Avg ${number(item.averageScore)}` : ''}
                    </span>
                  </span>
                  <Eye className="aer-item-eye" size={16} />
                </button>
              ))}
            </div>
          )}
        </aside>

        <main className="aer-preview-panel">
          {loadingReport && !report ? (
            <div className="aer-preview-empty"><span className="aer-loader" /> Loading report data…</div>
          ) : !selectedId ? (
            <div className="aer-preview-empty"><FileText size={36} /><span>Select an exam report to view its latest results.</span></div>
          ) : report?.status === 'processing' ? (
            <div className="aer-processing">
              <span className="aer-processing-mark"><RefreshCw size={21} /></span>
              <h2>Submitted results are being processed</h2>
              <p>CETNova is saving the official result for {report.examName || selected?.examName}. The report will update automatically as soon as processing completes.</p>
              <div className="aer-processing-meta">
                <span>Class / batch</span><strong>{report.classBatch || selected?.classBatch || '—'}</strong>
                <span>Exam window ends</span><strong>{dateTime(report.completionDate || selected?.completionDate)}</strong>
              </div>
              <p className="aer-processing-footnote">This page checks for completed results automatically. No student results are created by report generation.</p>
            </div>
          ) : report?.status === 'upcoming' ? (
            <div className="aer-preview-empty"><FileText size={36} /><span>The live report will be available as soon as the first student submission is processed.</span></div>
          ) : ready && report ? (
            <>
              {!report.isFinal && (
                <div className="aer-message aer-message--success" role="status">
                  Live preliminary report: {number(report.summary?.appeared, 0)} students have completed the test.
                  {report.summary?.notYetCompleted ? ` ${number(report.summary.notYetCompleted, 0)} students are still pending; they are not counted as absent.` : ''}
                </div>
              )}
              <div className="aer-actions">
                <span className="aer-ready-label"><i /> {report.isFinal ? 'Final report' : 'Live report · not final'}</span>
                <div>
                  <button type="button" className="aer-button aer-button--light" onClick={() => void regenerate()} disabled={regenerating}>
                    <RefreshCw size={15} className={regenerating ? 'aer-spin' : ''} /> Regenerate
                  </button>
                  <button type="button" className="aer-button aer-button--primary" onClick={() => void download()} disabled={downloading}>
                    <Download size={15} /> {downloading ? 'Preparing PDF…' : 'Download PDF'}
                  </button>
                </div>
              </div>
              <ReportPreview report={report} />
            </>
          ) : (
            <div className="aer-preview-empty"><FileText size={36} /><span>The report data is not available. Refresh and try again.</span></div>
          )}
        </main>
      </div>
    </section>
  )
}

function ReportPreview({ report }: { report: TeacherExamReport }) {
  const exam = report.exam!
  const summary = report.summary!
  const subjects = report.subjects || []
  const subjectRows = subjects.filter(subject => subject.subject !== 'Total')
  const totalRow = subjects.find(subject => subject.subject === 'Total')
  const questionAnalysis = report.questionAnalysis!
  const topRows = report.topStudents || []
  const distribution = report.distribution || []
  const maxBand = Math.max(1, ...distribution.map(item => item.count))
  const isFinal = report.isFinal !== false
  const metrics = [
    { label: 'ENROLLED', value: number(summary.enrolled, 0), accent: '' },
    { label: 'APPEARED', value: number(summary.appeared, 0), accent: 'violet' },
    { label: isFinal ? 'ABSENT' : 'PENDING', value: number(isFinal ? summary.absent : summary.notYetCompleted, 0), accent: '' },
    { label: 'AVERAGE SCORE', value: summary.averageScore === null ? '—' : `${number(summary.averageScore)} / ${number(exam.maximumMarks)}`, accent: 'violet' },
    { label: 'HIGHEST SCORE', value: summary.highestScore === null ? '—' : `${number(summary.highestScore)} / ${number(exam.maximumMarks)}`, accent: '' },
    { label: 'LOWEST SCORE', value: summary.lowestScore === null ? '—' : `${number(summary.lowestScore)} / ${number(exam.maximumMarks)}`, accent: '' },
    { label: 'AVERAGE ACCURACY', value: summary.averageAccuracy === null ? '—' : `${number(summary.averageAccuracy)}%`, accent: 'violet' },
  ]

  return (
    <article className="aer-report-sheet">
      <div className="aer-sheet-header">
        <img src="/logo.png" alt="CETNova" />
        <div className="aer-sheet-brand">
          <strong>CETNova</strong>
          <span>ASSESS · ANALYSE · EXCEL</span>
        </div>
        <div className="aer-sheet-title">
          <span className="aer-exam-chip">{exam.examType || 'Mock Test'}</span>
          <h2>EXAM PERFORMANCE REPORT</h2>
          <p>Teacher’s Batch Performance Overview · {isFinal ? 'FINAL' : 'LIVE PRELIMINARY'}</p>
        </div>
      </div>

      <div className="aer-exam-meta">
        <div><span>EXAMINATION</span><strong>{exam.name}</strong></div>
        <div><span>CLASS / BATCH</span><strong>{exam.classBatch || '—'}</strong></div>
        <div><span>EXAM DATE</span><strong>{dateTime(exam.startDateTime).split(' at ')[0]}</strong></div>
        <div><span>SCHEDULE</span><strong>{dateTime(exam.startDateTime)} – {dateTime(exam.endDateTime)}</strong></div>
        <div><span>DURATION</span><strong>{number(exam.durationMinutes, 0)} min</strong></div>
        <div><span>QUESTIONS / MAX MARKS</span><strong>{number(exam.totalQuestions, 0)} / {number(exam.maximumMarks)}</strong></div>
      </div>

      <section className="aer-sheet-section">
        <SectionHeading>OVERALL PERFORMANCE SUMMARY</SectionHeading>
        <div className="aer-metric-grid">
          {metrics.map(metric => (
            <div className={`aer-metric${metric.accent ? ' aer-metric--violet' : ''}`} key={metric.label}>
              <span>{metric.label}</span><strong>{metric.value}</strong>
            </div>
          ))}
        </div>
      </section>

      <div className="aer-two-column">
        <section className="aer-sheet-section aer-distribution">
          <SectionHeading>PERFORMANCE DISTRIBUTION</SectionHeading>
          {distribution.map((band, index) => (
            <div className="aer-bar-row" key={band.label}>
              <span>{band.label}</span>
              <div className="aer-bar-track"><i style={{ width: `${band.count / maxBand * 100}%` }} className={`aer-bar-fill aer-bar-fill--${index}`} /></div>
              <strong>{band.count}</strong>
            </div>
          ))}
          <small>Students by percentage of maximum marks</small>
        </section>
        <section className="aer-sheet-section aer-subjects">
          <SectionHeading>SUBJECT-WISE ANALYSIS</SectionHeading>
          <div className="aer-table-scroll">
            <table>
              <thead><tr><th>Subject</th><th>Avg. marks</th><th>Accuracy</th><th>Correct</th><th>Incorrect</th><th>Skipped</th></tr></thead>
              <tbody>
                {subjectRows.map(subject => (
                  <tr key={subject.subject}>
                    <td>{subject.subject}</td><td>{subject.averageMarks === null ? '—' : `${number(subject.averageMarks)} / ${number(subject.maximumMarks)}`}</td>
                    <td>{subject.accuracy === null ? '—' : `${number(subject.accuracy)}%`}</td><td>{number(subject.correct, 0)}</td><td>{number(subject.incorrect, 0)}</td><td>{number(subject.unattempted, 0)}</td>
                  </tr>
                ))}
                {totalRow && <tr className="aer-total-row">
                  <td>Total</td><td>{totalRow.averageMarks === null ? '—' : `${number(totalRow.averageMarks)} / ${number(totalRow.maximumMarks)}`}</td>
                  <td>{totalRow.accuracy === null ? '—' : `${number(totalRow.accuracy)}%`}</td><td>{number(totalRow.correct, 0)}</td><td>{number(totalRow.incorrect, 0)}</td><td>{number(totalRow.unattempted, 0)}</td>
                </tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section className="aer-sheet-section">
        <SectionHeading>QUESTION-WISE ANALYSIS</SectionHeading>
        <div className="aer-question-grid">
          <QuestionTable title="Most incorrect" rows={questionAnalysis.mostIncorrect} value={question => `${number(question.incorrectPercentage)}% incorrect`} empty="No incorrect answers" />
          <QuestionTable title="Most skipped" rows={questionAnalysis.mostSkipped} value={question => `${number(question.skippedPercentage)}% skipped`} empty="No skipped answers" />
          <QuestionTable title="Highest correct rate" rows={questionAnalysis.highestCorrect} value={question => `${number(question.correctPercentage)}% correct`} empty="No response data" />
        </div>
      </section>

      <div className="aer-two-column aer-bottom-grid">
        <section className="aer-sheet-section aer-performers">
          <SectionHeading>TOP 5 STUDENT PERFORMERS</SectionHeading>
          <div className="aer-table-scroll">
            <table>
              <thead><tr><th>Rank</th><th>Student</th><th>Student ID</th><th>Marks</th><th>%</th><th>Accuracy</th></tr></thead>
              <tbody>{topRows.length ? topRows.map(student => (
                <tr key={`${student.rank}-${student.studentId}`}>
                  <td><span className="aer-rank">{student.rank}</span></td><td>{student.name}</td><td>{student.studentId}</td>
                  <td>{number(student.marks)} / {number(student.maximumMarks)}</td><td>{number(student.percentage)}%</td><td>{number(student.accuracy)}%</td>
                </tr>
              )) : <tr><td colSpan={6} className="aer-no-data">No appeared students</td></tr>}</tbody>
            </table>
          </div>
        </section>
        <section className="aer-sheet-section aer-insights">
          <SectionHeading>TEACHER INSIGHTS</SectionHeading>
          <ul>{(report.insights || []).map((insight, index) => <li key={`${index}-${insight}`}>{insight}</li>)}</ul>
          <div className="aer-report-generated">Generated {dateTime(report.generatedAt)}</div>
        </section>
      </div>

      <footer className="aer-sheet-footer">
        <strong>CETNova</strong><span>Smarter Assessments. Brighter Future.</span>
        <span>Confidential · For Academic Use Only</span><span>Report generated by CETNova</span>
      </footer>
    </article>
  )
}

function SectionHeading({ children }: { children: string }) {
  return <h3 className="aer-section-heading">{children}</h3>
}

function QuestionTable({
  title,
  rows,
  value,
  empty,
}: {
  title: string
  rows: NonNullable<TeacherExamReport['questionAnalysis']>['mostIncorrect']
  value: (question: NonNullable<TeacherExamReport['questionAnalysis']>['mostIncorrect'][number]) => string
  empty: string
}) {
  return (
    <div className="aer-question-card">
      <h4>{title}</h4>
      {rows.length ? rows.map(question => (
        <div className="aer-question-row" key={`${title}-${question.questionNumber}`}>
          <span className="aer-question-number">Q{question.questionNumber}</span>
          <span className="aer-question-description"><strong>{question.subject}</strong><small>{question.topic}</small></span>
          <b>{value(question)}</b>
        </div>
      )) : <p className="aer-no-data">{empty}</p>}
    </div>
  )
}
