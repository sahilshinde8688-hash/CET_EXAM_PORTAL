import RichQuestionContent from './RichQuestionContent'
import type { SolutionPdfEntry, SolutionPdfInput } from '../lib/solutionPdfRenderer'

interface Props {
  input: SolutionPdfInput
  entries: SolutionPdfEntry[]
  includeHeader?: boolean
}

export default function SolutionPdfDocument({ input, entries, includeHeader = true }: Props) {
  return (
    <main className="solution-pdf-document">
      {includeHeader && (
        <header className="solution-pdf-document-header">
          <div className="solution-pdf-brand">CET <strong>NOVA</strong></div>
          <h1>Question-wise Solutions</h1>
          <p>{input.testName}</p>
          <div className="solution-pdf-candidate">
            <span>Student: {input.candidateName || 'Student'}</span>
            <span>Roll number: {input.rollNumber || 'Not available'}</span>
            <span>Score: {Number(input.result.score) || 0} / {Number(input.result.totalMarks) || 0}</span>
          </div>
        </header>
      )}

      {entries.map(entry => {
        const { question, questionNumber, selected, correct, unattempted, awarded, deducted } = entry
        const correctOption = question.options[Number(question.correctIndex)] || 'Correct answer unavailable'
        const selectedOption = selected === null
          ? 'Not attempted'
          : question.options[selected] || `Option ${selected + 1}`
        const status = correct ? 'Correct' : unattempted ? 'Unattempted' : 'Incorrect'

        return (
          <article className="solution-pdf-question" data-question-number={questionNumber} key={question._id}>
            <div className="solution-pdf-question-heading">
              <h2>Question {questionNumber}</h2>
              <span className={`solution-pdf-status ${correct ? 'is-correct' : unattempted ? 'is-unattempted' : 'is-incorrect'}`}>
                {status}
              </span>
            </div>
            <p className="solution-pdf-metadata">
              {[question.subject, question.chapter, question.topic].filter(Boolean).join(' · ') || 'General'}
              {' · '}Marks: {Number(question.marks) || 0}
            </p>
            <section className="solution-pdf-question-content">
              <RichQuestionContent content={question.text || 'Question text unavailable.'} />
              {entry.imageData && (
                <img
                  className="solution-pdf-question-image"
                  src={entry.imageData}
                  alt={question.imageAltText || `Illustration for question ${questionNumber}`}
                />
              )}
            </section>

            <ol className="solution-pdf-options" type="A">
              {question.options.map((option, optionIndex) => {
                const isCorrectOption = optionIndex === Number(question.correctIndex)
                const isSelectedOption = selected === optionIndex
                return (
                  <li
                    className={[
                      'solution-pdf-option',
                      isCorrectOption ? 'is-correct' : '',
                      isSelectedOption && !correct ? 'is-selected-wrong' : '',
                    ].filter(Boolean).join(' ')}
                    key={`${question._id}-option-${optionIndex}`}
                  >
                    <RichQuestionContent content={option} />
                    <span className="solution-pdf-option-labels">
                      {isCorrectOption && <strong>Correct answer</strong>}
                      {isSelectedOption && <strong>Your answer</strong>}
                    </span>
                  </li>
                )
              })}
            </ol>

            <div className={`solution-pdf-answer-summary ${correct ? 'is-correct' : unattempted ? 'is-unattempted' : 'is-incorrect'}`}>
              <div className="solution-pdf-answer-line">
                <strong>Correct answer:</strong>
                <RichQuestionContent content={correctOption} />
              </div>
              <div className="solution-pdf-answer-line">
                <strong>Your answer:</strong>
                <RichQuestionContent content={selectedOption} />
              </div>
              <p><strong>Marks awarded:</strong> {awarded > 0 ? '+' : ''}{awarded}
                {deducted ? ` · Negative marks deducted: -${deducted}` : ''}
              </p>
              <p><strong>Attempt status:</strong> {unattempted ? 'Unattempted' : 'Attempted'}</p>
            </div>

            <section className="solution-pdf-explanation">
              <h3>Detailed explanation</h3>
              <RichQuestionContent content={question.solution?.trim() || 'Detailed solution not available.'} />
            </section>
          </article>
        )
      })}
    </main>
  )
}
