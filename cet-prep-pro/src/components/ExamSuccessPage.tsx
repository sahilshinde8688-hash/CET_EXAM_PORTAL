import { Check } from 'lucide-react'

interface ExamSuccessProps {
  onClose: () => void
  onViewDashboard: () => void
  examName: string
  candidateName: string
  rollNumber: string
  submissionTime: string
  totalQuestions: number
  attemptedQuestions: number
  unansweredQuestions: number
  timeTaken: string
  confirmationId: string
}

export default function ExamSuccessPage({
  onClose,
  onViewDashboard,
  examName,
  candidateName,
  rollNumber,
  submissionTime,
  totalQuestions,
  attemptedQuestions,
  unansweredQuestions,
  timeTaken,
  confirmationId,
}: ExamSuccessProps) {
  return (
    <div className="test-success-root">
      <div className="test-success-container">
        <div className="test-success-card">
          <div className="test-success-mark" aria-hidden="true"><Check size={38} strokeWidth={2.5} /></div>
          <span className="test-success-status">Submission confirmed</span>
          <h1 className="test-success-title">Exam Submitted Successfully!</h1>
          <p className="test-success-message">
            Your answers have been securely submitted. You can view your result under the Results section.
          </p>
          <div className="test-success-details" aria-label="Submission details">
            {[
              ['Exam', examName],
              ['Candidate', candidateName],
              ['Roll number', rollNumber],
              ['Submitted', submissionTime],
              ['Questions', String(totalQuestions)],
              ['Attempted', String(attemptedQuestions)],
              ['Unanswered', String(unansweredQuestions)],
              ['Time taken', timeTaken],
            ].map(([label, value]) => (
              <div className="test-success-detail-item" key={label}>
                <p className="test-success-detail-label">{label}</p>
                <p className="test-success-detail-value">{value}</p>
              </div>
            ))}
          </div>
          <div className="test-success-confirmation">
            <span>Confirmation ID</span>
            <strong>{confirmationId}</strong>
          </div>
          <div className="test-success-actions">
            <button type="button" className="test-success-btn test-success-btn--primary" onClick={onViewDashboard}>
              <span className="material-symbols-outlined">analytics</span>
              View Results
            </button>
            <button type="button" className="test-success-btn test-success-btn--secondary" onClick={onClose}>
              Back to Mock Tests
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}