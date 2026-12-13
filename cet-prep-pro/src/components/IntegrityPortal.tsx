import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { AlertTriangle, BookOpenCheck, FileText, Plus, RefreshCw, ShieldCheck, Trash2, Upload, X } from 'lucide-react'
import type { MobileNavigationProps } from './Sidebar'
import {
  integrityAPI,
  session,
  type AuthUser,
  type IntegrityAssignment,
  type IntegrityReviewerScope,
  type IntegritySubmissionReport,
  type IntegritySubmissionSummary,
} from '../lib/api'
import '../integrity.css'

type IntegrityPortalProps = MobileNavigationProps

type IntegrityTab = 'assignments' | 'submissions' | 'review' | 'scopes'

const BRANCHES = ['Byculla', 'Worli', 'Prabhadevi']
const messageOf = (error: unknown) => error instanceof Error ? error.message : 'The request could not be completed.'
const dateTime = (value: string) => {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed)
    ? new Date(parsed).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
    : '—'
}

export default function IntegrityPortal({ mobileNavOpen, onOpenMobileNav }: IntegrityPortalProps) {
  const currentUser = session.get<AuthUser>()
  const role = currentUser?.role || 'student'
  const isStudent = role === 'student'
  const isReviewer = role === 'teacher' || role === 'admin'
  const isAdmin = role === 'admin'
  const [activeTab, setActiveTab] = useState<IntegrityTab>(isStudent ? 'assignments' : 'review')
  const [assignments, setAssignments] = useState<IntegrityAssignment[]>([])
  const [submissions, setSubmissions] = useState<IntegritySubmissionSummary[]>([])
  const [reviewerScopes, setReviewerScopes] = useState<IntegrityReviewerScope[]>([])
  const [selectedReport, setSelectedReport] = useState<IntegritySubmissionReport | null>(null)
  const [loading, setLoading] = useState(true)
  const [reportLoading, setReportLoading] = useState(false)
  const [submittingId, setSubmittingId] = useState('')
  const [saving, setSaving] = useState(false)
  const [selectedFile, setSelectedFile] = useState<Record<string, File | null>>({})
  const [fileInputRevision, setFileInputRevision] = useState<Record<string, number>>({})
  const [answerDraft, setAnswerDraft] = useState<Record<string, string>>({})
  const [referenceAssignmentId, setReferenceAssignmentId] = useState('')
  const [referenceTitle, setReferenceTitle] = useState('')
  const [referenceContent, setReferenceContent] = useState('')
  const [assignmentForm, setAssignmentForm] = useState({
    title: '',
    courseLabel: '',
    instructions: '',
    branch: 'Byculla',
    batch: new Date().getFullYear(),
  })
  const [reviewerForm, setReviewerForm] = useState({
    email: '',
    branch: 'Byculla',
    batch: new Date().getFullYear(),
  })
  const [reviewForm, setReviewForm] = useState({
    decision: 'follow_up' as 'no_concern' | 'follow_up' | 'similarity_confirmed',
    rationale: '',
    followUpStatus: 'additional_context_requested' as 'none' | 'student_contacted' | 'additional_context_requested' | 'resolved',
  })
  const [reviewRequestText, setReviewRequestText] = useState('')
  const [reviewResponseText, setReviewResponseText] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadWorkspace = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true)
    try {
      const [nextAssignments, nextSubmissions, nextScopes] = await Promise.all([
        integrityAPI.listAssignments(),
        integrityAPI.listSubmissions(),
        isReviewer ? integrityAPI.listReviewerScopes() : Promise.resolve([]),
      ])
      setAssignments(nextAssignments)
      setSubmissions(nextSubmissions)
      setReviewerScopes(nextScopes)
      setError('')
      setSelectedReport(current => {
        if (current && !nextSubmissions.some(item => item.id === current.submission.id)) return null
        return current
      })
    } catch (loadError) {
      setError(messageOf(loadError))
    } finally {
      if (showLoading) setLoading(false)
    }
  }, [isReviewer])

  useEffect(() => {
    void loadWorkspace(true)
  }, [loadWorkspace])

  const selectedSubmissionId = selectedReport?.submission.id || ''
  const latestReviewRequest = selectedReport?.reviewRequests.find(item => item.status === 'pending')
  const reviewerScopeOptions = useMemo(() => reviewerScopes.map(scope => ({
    value: `${scope.branch}|${scope.batch}`,
    label: `${scope.branch} · Batch ${scope.batch}`,
    branch: scope.branch,
    batch: scope.batch,
  })), [reviewerScopes])

  useEffect(() => {
    if (role !== 'teacher' || reviewerScopeOptions.length === 0) return
    const alreadyAssigned = reviewerScopeOptions.some(scope =>
      scope.branch === assignmentForm.branch && scope.batch === assignmentForm.batch)
    if (!alreadyAssigned) {
      setAssignmentForm(form => ({
        ...form,
        branch: reviewerScopeOptions[0].branch,
        batch: reviewerScopeOptions[0].batch,
      }))
    }
  }, [role, reviewerScopeOptions, assignmentForm.branch, assignmentForm.batch])

  const openReport = async (item: IntegritySubmissionSummary | string) => {
    const submissionId = typeof item === 'string' ? item : item.id
    setReportLoading(true)
    setError('')
    setNotice('')
    try {
      setSelectedReport(await integrityAPI.getSubmission(submissionId))
    } catch (loadError) {
      setError(messageOf(loadError))
    } finally {
      setReportLoading(false)
    }
  }

  const submitAnswer = async (event: FormEvent<HTMLFormElement>, assignment: IntegrityAssignment) => {
    event.preventDefault()
    const file = selectedFile[assignment.id]
    const content = answerDraft[assignment.id] || ''
    if (!file && !content.trim()) {
      setError('Enter your descriptive answer or choose a text/PDF file.')
      return
    }
    setSubmittingId(assignment.id)
    setError('')
    setNotice('')
    try {
      const report = file
        ? await integrityAPI.submitFile(assignment.id, file)
        : await integrityAPI.submitText(assignment.id, content)
      setSelectedReport(report)
      setAnswerDraft(current => ({ ...current, [assignment.id]: '' }))
      setSelectedFile(current => ({ ...current, [assignment.id]: null }))
      setFileInputRevision(current => ({ ...current, [assignment.id]: (current[assignment.id] || 0) + 1 }))
      await loadWorkspace()
      setActiveTab('submissions')
      setNotice('Your answer was submitted. Similarity indicators are available for human review and are not proof of misconduct.')
    } catch (submitError) {
      setError(messageOf(submitError))
    } finally {
      setSubmittingId('')
    }
  }

  const createAssignment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const assignment = await integrityAPI.createAssignment(assignmentForm)
      await loadWorkspace()
      setAssignmentForm(form => ({ ...form, title: '', courseLabel: '', instructions: '' }))
      setNotice(`Assignment “${assignment.title}” is available to ${assignment.branch}, Batch ${assignment.batch}.`)
    } catch (saveError) {
      setError(messageOf(saveError))
    } finally {
      setSaving(false)
    }
  }

  const addReference = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!referenceAssignmentId) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await integrityAPI.addReference(referenceAssignmentId, {
        title: referenceTitle,
        content: referenceContent,
      })
      await loadWorkspace()
      setReferenceTitle('')
      setReferenceContent('')
      setReferenceAssignmentId('')
      setNotice('Teacher-approved reference added. It will be used only for this assignment.')
    } catch (saveError) {
      setError(messageOf(saveError))
    } finally {
      setSaving(false)
    }
  }

  const assignReviewer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const scope = await integrityAPI.assignReviewerScope(reviewerForm)
      await loadWorkspace()
      setReviewerForm(form => ({ ...form, email: '' }))
      setNotice(`${scope.reviewerName} can now review ${scope.branch}, Batch ${scope.batch}.`)
    } catch (saveError) {
      setError(messageOf(saveError))
    } finally {
      setSaving(false)
    }
  }

  const removeReviewer = async (scopeId: string) => {
    setSaving(true)
    setError('')
    try {
      await integrityAPI.removeReviewerScope(scopeId)
      await loadWorkspace()
      setNotice('Reviewer access to this cohort was removed.')
    } catch (removeError) {
      setError(messageOf(removeError))
    } finally {
      setSaving(false)
    }
  }

  const saveReview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedSubmissionId) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      await integrityAPI.addReview(selectedSubmissionId, reviewForm)
      setSelectedReport(await integrityAPI.getSubmission(selectedSubmissionId))
      await loadWorkspace()
      setReviewForm({
        decision: 'follow_up',
        rationale: '',
        followUpStatus: 'additional_context_requested',
      })
      setNotice('Human review recorded. No automatic penalty or disciplinary action was taken.')
    } catch (saveError) {
      setError(messageOf(saveError))
    } finally {
      setSaving(false)
    }
  }

  const requestReview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!selectedSubmissionId) return
    setSaving(true)
    setError('')
    try {
      await integrityAPI.requestReview(selectedSubmissionId, reviewRequestText)
      setReviewRequestText('')
      setSelectedReport(await integrityAPI.getSubmission(selectedSubmissionId))
      await loadWorkspace()
      setNotice('Your request has been sent to an assigned teacher for human review.')
    } catch (saveError) {
      setError(messageOf(saveError))
    } finally {
      setSaving(false)
    }
  }

  const respondToReviewRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!latestReviewRequest) return
    setSaving(true)
    setError('')
    try {
      await integrityAPI.respondToReviewRequest(latestReviewRequest.id, reviewResponseText)
      setReviewResponseText('')
      setSelectedReport(await integrityAPI.getSubmission(selectedSubmissionId))
      await loadWorkspace()
      setNotice('The student review request has been answered.')
    } catch (saveError) {
      setError(messageOf(saveError))
    } finally {
      setSaving(false)
    }
  }

  const selectTab = (tab: IntegrityTab) => {
    setActiveTab(tab)
    setError('')
    setNotice('')
  }

  const tabs: Array<{ id: IntegrityTab; label: string }> = isStudent
    ? [
      { id: 'assignments', label: 'Assignments' },
      { id: 'submissions', label: 'My submissions' },
    ]
    : [
      { id: 'review', label: 'Review queue' },
      { id: 'assignments', label: 'Assignments & references' },
      ...(isAdmin ? [{ id: 'scopes' as const, label: 'Teacher access' }] : []),
    ]

  return (
    <div className="db-root ip-root">
      <main className="db-main ip-main">
        <div className="db-content ip-content">
          <div className="ip-mobile-bar">
            <button type="button" className="ip-menu-button" onClick={onOpenMobileNav} aria-expanded={mobileNavOpen}>
              <span className="material-symbols-outlined">menu</span>
              Menu
            </button>
            <span>CET NOVA</span>
          </div>
          <header className="ip-header">
            <div className="ip-header-mark"><ShieldCheck size={23} /></div>
            <div>
              <p className="ip-eyebrow">ACADEMIC INTEGRITY</p>
              <h1>{isStudent ? 'Your answer submissions' : 'Integrity review'}</h1>
              <p>Text similarity and duplicate-answer indicators to support a fair human review.</p>
            </div>
            <button type="button" className="ip-refresh" onClick={() => void loadWorkspace(true)} disabled={loading}>
              <RefreshCw size={16} className={loading ? 'ip-spin' : ''} />
              Refresh
            </button>
          </header>

          <div className="ip-caution" role="note">
            <AlertTriangle size={19} />
            <p><strong>Review aid, not proof.</strong> Similarity is not evidence of AI authorship or misconduct by itself. No AI-writing score is generated, and findings never trigger automatic penalties.</p>
          </div>

          {error && <div className="ip-message ip-message--error" role="alert">{error}</div>}
          {notice && <div className="ip-message ip-message--success" role="status">{notice}</div>}

          <nav className="ip-tabs" aria-label="Integrity sections">
            {tabs.map(tab => (
              <button
                type="button"
                key={tab.id}
                className={activeTab === tab.id ? 'ip-tab ip-tab--active' : 'ip-tab'}
                onClick={() => selectTab(tab.id)}
                aria-current={activeTab === tab.id ? 'page' : undefined}
              >
                {tab.label}
                {tab.id === 'review' && submissions.some(item => item.pendingReviewRequest)
                  ? <span className="ip-tab-count">{submissions.filter(item => item.pendingReviewRequest).length}</span>
                  : null}
              </button>
            ))}
          </nav>

          {loading ? (
            <div className="ip-empty"><span className="ip-loader" /> Loading secure integrity data…</div>
          ) : activeTab === 'assignments' ? (
            <section className="ip-section">
              {isReviewer && (
                <form className="ip-card ip-create-form" onSubmit={createAssignment}>
                  <div className="ip-card-title">
                    <div className="ip-card-icon"><Plus size={18} /></div>
                    <div><h2>Create a descriptive-answer assignment</h2><p>Only students in the selected branch and batch will see it.</p></div>
                  </div>
                  {role === 'teacher' && reviewerScopeOptions.length === 0 ? (
                    <p className="ip-inline-note">An administrator must assign you a branch and batch before you can create assignments or review submissions.</p>
                  ) : (
                    <>
                      <div className="ip-form-grid">
                        <label>Assignment title
                          <input required maxLength={160} value={assignmentForm.title} onChange={event => setAssignmentForm({ ...assignmentForm, title: event.target.value })} />
                        </label>
                        <label>Course or subject
                          <input required maxLength={120} value={assignmentForm.courseLabel} onChange={event => setAssignmentForm({ ...assignmentForm, courseLabel: event.target.value })} />
                        </label>
                        <label>Branch
                          <select
                            value={`${assignmentForm.branch}|${assignmentForm.batch}`}
                            onChange={event => {
                              const [branch, batch] = event.target.value.split('|')
                              setAssignmentForm({ ...assignmentForm, branch, batch: Number(batch) })
                            }}
                          >
                            {(isAdmin ? BRANCHES.map(branch => ({ branch, batch: assignmentForm.batch })) : reviewerScopeOptions)
                              .map(scope => (
                                <option key={`${scope.branch}|${scope.batch}`} value={`${scope.branch}|${scope.batch}`}>
                                  {scope.branch} · Batch {scope.batch}
                                </option>
                              ))}
                          </select>
                        </label>
                        {isAdmin && (
                          <label>Batch
                            <input type="number" min={1} step={1} required value={assignmentForm.batch} onChange={event => setAssignmentForm({ ...assignmentForm, batch: Number(event.target.value) })} />
                          </label>
                        )}
                        <label className="ip-form-wide">Instructions
                          <textarea maxLength={4000} rows={3} value={assignmentForm.instructions} onChange={event => setAssignmentForm({ ...assignmentForm, instructions: event.target.value })} placeholder="Explain what students should submit." />
                        </label>
                      </div>
                      <button className="ip-primary" type="submit" disabled={saving || (role === 'teacher' && reviewerScopeOptions.length === 0)}>
                        {saving ? 'Creating…' : 'Create assignment'}
                      </button>
                    </>
                  )}
                </form>
              )}

              <div className="ip-section-heading">
                <div><h2>{isStudent ? 'Available assignments' : 'Assignments in your review scope'}</h2><p>{assignments.length} available</p></div>
              </div>
              {assignments.length === 0 ? (
                <div className="ip-empty"><BookOpenCheck size={28} /><strong>No assignments available</strong><span>When an assignment is shared with your cohort, it will appear here.</span></div>
              ) : (
                <div className="ip-assignment-grid">
                  {assignments.map(assignment => (
                    <article className="ip-card ip-assignment-card" key={assignment.id}>
                      <div className="ip-assignment-top">
                        <span className="ip-assignment-icon"><FileText size={19} /></span>
                        <span className="ip-cohort-tag">{assignment.branch} · Batch {assignment.batch}</span>
                      </div>
                      <h3>{assignment.title}</h3>
                      <p className="ip-course-label">{assignment.courseLabel}</p>
                      {assignment.instructions && <p className="ip-instructions">{assignment.instructions}</p>}
                      <p className="ip-reference-count">{assignment.referenceCount} teacher-approved reference{assignment.referenceCount === 1 ? '' : 's'} in comparison set</p>
                      {isStudent ? (
                        <form className="ip-submit-form" onSubmit={event => void submitAnswer(event, assignment)}>
                          <label>Your descriptive answer
                            <textarea
                              rows={5}
                              maxLength={60_000}
                              value={answerDraft[assignment.id] || ''}
                              onChange={event => {
                                setAnswerDraft({ ...answerDraft, [assignment.id]: event.target.value })
                                if (selectedFile[assignment.id]) {
                                  setSelectedFile({ ...selectedFile, [assignment.id]: null })
                                  setFileInputRevision(current => ({ ...current, [assignment.id]: (current[assignment.id] || 0) + 1 }))
                                }
                              }}
                              placeholder="Write or paste your answer here. You may instead attach a .txt or text-based PDF."
                              disabled={submittingId === assignment.id}
                            />
                          </label>
                          <label className="ip-file-picker">
                            <Upload size={16} />
                            <span>{selectedFile[assignment.id]?.name || 'Choose .txt or PDF'}</span>
                            <input
                              key={fileInputRevision[assignment.id] || 0}
                              type="file"
                              accept=".txt,text/plain,.pdf,application/pdf"
                              onChange={event => {
                                const file = event.target.files?.[0] || null
                                setSelectedFile({ ...selectedFile, [assignment.id]: file })
                                if (file) setAnswerDraft({ ...answerDraft, [assignment.id]: '' })
                              }}
                              disabled={submittingId === assignment.id}
                            />
                          </label>
                          <p className="ip-helper">Maximum 5 MB; PDF must contain selectable text. Only extracted text is retained for up to 90 days; the original file is not stored.</p>
                          <button className="ip-primary" type="submit" disabled={submittingId === assignment.id}>
                            {submittingId === assignment.id ? 'Submitting for comparison…' : 'Submit answer'}
                          </button>
                        </form>
                      ) : (
                        <div className="ip-card-actions">
                          <span>{assignment.referenceCount} approved references</span>
                          <button type="button" className="ip-secondary" onClick={() => {
                            setReferenceAssignmentId(referenceAssignmentId === assignment.id ? '' : assignment.id)
                            setReferenceTitle('')
                            setReferenceContent('')
                          }}>
                            {referenceAssignmentId === assignment.id ? 'Close reference form' : 'Add approved reference'}
                          </button>
                          {referenceAssignmentId === assignment.id && (
                            <form className="ip-reference-form" onSubmit={addReference}>
                              <label>Reference title<input required maxLength={160} value={referenceTitle} onChange={event => setReferenceTitle(event.target.value)} /></label>
                              <label>Approved reference text<textarea required maxLength={60_000} rows={5} value={referenceContent} onChange={event => setReferenceContent(event.target.value)} /></label>
                              <button className="ip-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save reference'}</button>
                            </form>
                          )}
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              )}
            </section>
          ) : activeTab === 'submissions' || activeTab === 'review' ? (
            <div className="ip-workspace">
              <aside className="ip-list-panel">
                <div className="ip-list-heading">
                  <div><h2>{isStudent ? 'My submissions' : 'Review queue'}</h2><p>{submissions.length} submission{submissions.length === 1 ? '' : 's'}</p></div>
                </div>
                {submissions.length === 0 ? (
                  <div className="ip-empty ip-empty--compact"><FileText size={25} /><strong>No submissions yet</strong><span>Submitted answers will appear here.</span></div>
                ) : (
                  <div className="ip-submission-list">
                    {submissions.map(item => (
                      <button
                        type="button"
                        key={item.id}
                        className={`ip-submission-item${selectedSubmissionId === item.id ? ' ip-submission-item--selected' : ''}`}
                        onClick={() => void openReport(item)}
                      >
                        <span className="ip-item-icon"><FileText size={17} /></span>
                        <span className="ip-item-copy">
                          <strong>{isStudent ? item.assignmentTitle : item.studentName || 'Student submission'}</strong>
                          <span>{item.courseLabel} · {dateTime(item.submittedAt)}</span>
                          <span>{item.findingCount} similarity indicator{item.findingCount === 1 ? '' : 's'}{item.pendingReviewRequest ? ' · Review requested' : ''}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </aside>
              <section className="ip-report-panel" aria-live="polite">
                {reportLoading ? (
                  <div className="ip-empty"><span className="ip-loader" /> Loading the submission report…</div>
                ) : selectedReport ? (
                  <div className="ip-report">
                    <div className="ip-report-heading">
                      <div>
                        <p className="ip-eyebrow">SUBMISSION REPORT</p>
                        <h2>{selectedReport.submission.assignmentTitle}</h2>
                        <p>{selectedReport.submission.courseLabel} · {selectedReport.submission.studentName || 'Your submission'} · {dateTime(selectedReport.submission.submittedAt)}</p>
                      </div>
                      <button className="ip-close-report" type="button" aria-label="Close submission report" onClick={() => setSelectedReport(null)}><X size={18} /></button>
                    </div>
                    <div className="ip-report-disclaimer">{selectedReport.limitations}</div>
                    <section className="ip-answer-section">
                      <h3>Submitted answer</h3>
                      <pre>{selectedReport.submission.content}</pre>
                    </section>
                    <section className="ip-findings-section">
                      <div className="ip-section-heading">
                        <div><h3>Similarity evidence</h3><p>Compared with submissions in this assignment and teacher-approved references.</p></div>
                      </div>
                      {selectedReport.findings.length === 0 ? (
                        <div className="ip-no-findings">No matching passages were found in the available comparison set. This is not a guarantee of originality.</div>
                      ) : selectedReport.findings.map(finding => (
                        <article className="ip-finding" key={finding.id}>
                          <div className="ip-finding-top">
                            <span className={finding.findingType === 'duplicate_answer' ? 'ip-finding-label ip-finding-label--duplicate' : 'ip-finding-label'}>
                              {finding.findingType === 'duplicate_answer' ? 'Potential duplicate answer' : 'Text similarity to review'}
                            </span>
                            <strong>{finding.overlapPercent}% overlap in this response</strong>
                          </div>
                          <p className="ip-finding-source">Compared with: {finding.sourceLabel}</p>
                          <p className="ip-method-version">Method: four-word overlap · {finding.methodVersion}</p>
                          {finding.evidence.map((passage, index) => (
                            <div className="ip-evidence-grid" key={`${finding.id}-${index}`}>
                              <blockquote><span>Your matched passage</span>{passage.submissionPassage}</blockquote>
                              {passage.sourcePassage && <blockquote><span>Comparison passage</span>{passage.sourcePassage}</blockquote>}
                            </div>
                          ))}
                        </article>
                      ))}
                    </section>

                    {isReviewer && (
                      <form className="ip-review-form" onSubmit={saveReview}>
                        <h3>Record human review</h3>
                        <p>Document your assessment and next step. This does not automatically penalize the student.</p>
                        <div className="ip-form-grid">
                          <label>Review decision
                            <select value={reviewForm.decision} onChange={event => setReviewForm({ ...reviewForm, decision: event.target.value as typeof reviewForm.decision })}>
                              <option value="no_concern">No concern identified</option>
                              <option value="follow_up">More context required</option>
                              <option value="similarity_confirmed">Similarity confirmed for follow-up</option>
                            </select>
                          </label>
                          <label>Follow-up status
                            <select value={reviewForm.followUpStatus} onChange={event => setReviewForm({ ...reviewForm, followUpStatus: event.target.value as typeof reviewForm.followUpStatus })}>
                              <option value="none">No follow-up</option>
                              <option value="student_contacted">Student contacted</option>
                              <option value="additional_context_requested">Additional context requested</option>
                              <option value="resolved">Resolved</option>
                            </select>
                          </label>
                          <label className="ip-form-wide">Rationale and notes
                            <textarea required maxLength={4000} rows={4} value={reviewForm.rationale} onChange={event => setReviewForm({ ...reviewForm, rationale: event.target.value })} />
                          </label>
                        </div>
                        <button className="ip-primary" type="submit" disabled={saving}>{saving ? 'Saving review…' : 'Save review'}</button>
                      </form>
                    )}

                    {selectedReport.reviews.length > 0 && (
                      <section className="ip-history">
                        <h3>Teacher review notes</h3>
                        {selectedReport.reviews.map(review => (
                          <article className="ip-review-note" key={review.id}>
                            <strong>{review.decision.replace(/_/g, ' ')}</strong>
                            <span>{dateTime(review.reviewedAt)} · {review.followUpStatus.replace(/_/g, ' ')}</span>
                            <p>{review.rationale}</p>
                          </article>
                        ))}
                      </section>
                    )}

                    {isStudent && (
                      <form className="ip-review-request" onSubmit={requestReview}>
                        <h3>Challenge or request a human review</h3>
                        {selectedReport.reviewRequests.map(request => (
                          <div className="ip-request-note" key={request.id}>
                            <strong>{request.status === 'pending' ? 'Review requested' : 'Teacher response'}</strong>
                            <p>{request.explanation}</p>
                            {request.response && <p className="ip-request-response">{request.response}</p>}
                          </div>
                        ))}
                        {selectedReport.reviewRequests.some(request => request.status === 'pending') ? (
                          <p className="ip-inline-note">A request is already open. An assigned teacher will respond here.</p>
                        ) : (
                          <>
                            <label>Tell the teacher what context should be considered
                              <textarea required maxLength={2000} rows={3} value={reviewRequestText} onChange={event => setReviewRequestText(event.target.value)} />
                            </label>
                            <button className="ip-secondary" type="submit" disabled={saving}>{saving ? 'Sending…' : 'Request teacher review'}</button>
                          </>
                        )}
                      </form>
                    )}

                    {isReviewer && latestReviewRequest && (
                      <form className="ip-review-request" onSubmit={respondToReviewRequest}>
                        <h3>Student requested a review</h3>
                        <div className="ip-request-note"><p>{latestReviewRequest.explanation}</p></div>
                        <label>Response to the student
                          <textarea required maxLength={2000} rows={3} value={reviewResponseText} onChange={event => setReviewResponseText(event.target.value)} />
                        </label>
                        <button className="ip-secondary" type="submit" disabled={saving}>{saving ? 'Sending…' : 'Send response'}</button>
                      </form>
                    )}
                  </div>
                ) : (
                  <div className="ip-empty"><ShieldCheck size={28} /><strong>Select a submission to review</strong><span>Evidence is limited to this cohort and retained for 90 days.</span></div>
                )}
              </section>
            </div>
          ) : (
            <section className="ip-section ip-scope-section">
              <div className="ip-card-title">
                <div className="ip-card-icon"><ShieldCheck size={18} /></div>
                <div><h2>Manage teacher reviewer access</h2><p>Assign an existing approved student account to a branch and batch. Their account becomes a teacher reviewer; access is limited to the assigned cohort.</p></div>
              </div>
              <form className="ip-scope-form" onSubmit={assignReviewer}>
                <label>Approved account email<input required type="email" value={reviewerForm.email} onChange={event => setReviewerForm({ ...reviewerForm, email: event.target.value })} /></label>
                <label>Branch
                  <select value={reviewerForm.branch} onChange={event => setReviewerForm({ ...reviewerForm, branch: event.target.value })}>
                    {BRANCHES.map(branch => <option key={branch}>{branch}</option>)}
                  </select>
                </label>
                <label>Batch<input type="number" min={1} step={1} required value={reviewerForm.batch} onChange={event => setReviewerForm({ ...reviewerForm, batch: Number(event.target.value) })} /></label>
                <button className="ip-primary" type="submit" disabled={saving}>{saving ? 'Assigning…' : 'Assign reviewer'}</button>
              </form>
              <div className="ip-scope-list">
                {reviewerScopes.length === 0 ? <p className="ip-inline-note">No teacher reviewer scopes have been assigned.</p> : reviewerScopes.map(scope => (
                  <div className="ip-scope-row" key={scope.id}>
                    <div><strong>{scope.reviewerName}</strong><span>{scope.reviewerEmail} · {scope.branch} · Batch {scope.batch}</span></div>
                    <button type="button" className="ip-icon-danger" disabled={saving} aria-label={`Remove ${scope.reviewerName} from ${scope.branch} batch ${scope.batch}`} onClick={() => void removeReviewer(scope.id)}><Trash2 size={17} /></button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <footer className="ip-retention-footer">
            <span><Upload size={15} /> Private processing · no original files retained</span>
            <span>Source text and findings are deleted after 90 days</span>
          </footer>
        </div>
      </main>
    </div>
  )
}
