import { describe, expect, it } from 'vitest'
import type { AuthUser, Question, TestResult } from './api'
import { createStudentSolutionsBookletHtml } from './studentSolutionsBookletHtml'

const result: TestResult = {
  _id: 'result-1',
  userId: 'student-1',
  testName: 'MHT-CET Mock Test',
  subject: 'PCM',
  score: 2,
  totalMarks: 4,
  percentile: 72.5,
  duration: 300,
  attemptedAt: '2026-12-15T08:00:00.000Z',
  correct: 1,
  incorrect: 1,
  unanswered: 1,
  totalQuestions: 3,
  answers: { 'question-1': 0, 'question-2': 1 },
}

const student: AuthUser = {
  _id: 'student-1',
  email: 'student@example.test',
  name: 'Sahil Shinde',
  role: 'student',
  mhcetId: 'CET-123',
}

const questions: Question[] = [
  {
    _id: 'question-1',
    subject: 'Physics',
    topic: 'Motion',
    text: 'Which answer is correct?',
    options: ['Correct option', 'Wrong option'],
    correctIndex: 0,
    marks: 2,
    negativeMarks: 0,
    solution: 'The correct answer is A.',
    difficulty: 'Easy',
    isActive: true,
  },
  {
    _id: 'question-2',
    subject: 'Physics',
    topic: 'Motion',
    text: '<img src=x onerror=alert(1)>',
    options: ['First option', 'Second option'],
    correctIndex: 0,
    marks: 2,
    negativeMarks: 0,
    solution: 'Use the stated equation.',
    difficulty: 'Medium',
    isActive: true,
  },
  {
    _id: 'question-3',
    subject: 'Chemistry',
    topic: 'Acids',
    text: 'This question was skipped.',
    options: ['A', 'B'],
    correctIndex: 1,
    marks: 1,
    negativeMarks: 0,
    difficulty: 'Easy',
    isActive: true,
  },
]

describe('student solutions booklet HTML', () => {
  it('creates the supplied review-booklet layout with real answers, solutions, controls, and safe text', () => {
    const html = createStudentSolutionsBookletHtml(
      result,
      student,
      questions,
      new Date('2026-12-15T12:00:00.000Z'),
    )

    expect(html).toContain('<title>MHT-CET Mock Test – Review Booklet | CET NOVA</title>')
    expect(html).toContain('Sahil Shinde')
    expect(html).toContain('CET-123')
    expect(html).toContain('72.50')
    expect(html).toContain('Attempted questions only')
    expect(html).toContain('Include solutions')
    expect(html).toContain('Print Booklet')
    expect(html).toContain('Quick answer key')
    expect(html).toContain('The correct answer is A.')
    expect(html).toContain('class="question is-correct"')
    expect(html).toContain('class="question is-incorrect"')
    expect(html).toContain('class="question skipped"')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
    expect(html).not.toContain('<img src=x onerror=alert(1)>')
  })

  it('uses a single-column paginated layout for browser printing', () => {
    const html = createStudentSolutionsBookletHtml(result, student, questions)
    const printStyles = html.match(/@media print\s*\{([\s\S]*?)\n    \}/)?.[1] || ''

    expect(printStyles).toContain('.questions { columns: auto !important;')
    expect(printStyles).toContain('column-count: auto !important;')
    expect(printStyles).toContain('.subject { column-span: none;')
    expect(printStyles).toContain('.answer-key { column-span: none;')
    expect(printStyles).not.toContain('column-count: 2')
  })

  it('generates all questions in a large booklet without print columns', () => {
    const largeQuestionSet = Array.from({ length: 150 }, (_, index) => ({
      ...questions[0],
      _id: `question-${index + 1}`,
      text: `Question ${index + 1}`,
    }))

    const html = createStudentSolutionsBookletHtml(result, student, largeQuestionSet)

    expect((html.match(/class="question (?:is-correct|is-incorrect|skipped)"/g) || [])).toHaveLength(150)
    expect(html).toContain('Q150.')
    expect(html).toContain('columns: auto !important')
  })

  it('rejects empty or incomplete question sets', () => {
    expect(() => createStudentSolutionsBookletHtml(result, student, [])).toThrow(
      'No questions are available for this test result.',
    )
    expect(() => createStudentSolutionsBookletHtml(result, student, [{ ...questions[0], options: [] }])).toThrow(
      'A question is missing its answer options or verified answer key. The booklet was not generated.',
    )
  })

  it('renders inline LaTeX in questions, options, and solutions as MathML', () => {
    const mathQuestion = {
      ...questions[0],
      text: String.raw`The line through the points $(1, 2)$ and $(3, 4)$ is:`,
      options: [String.raw`$x - y + 1 = 0$`, 'Another option'],
      solution: String.raw`Slope $m = \frac{4 - 2}{3 - 1} = 1$. Therefore, $\Rightarrow x - y + 1 = 0$.`,
    }

    const html = createStudentSolutionsBookletHtml(result, student, [mathQuestion])

    expect(html).toContain('<mfrac>')
    expect(html).toContain('<mo>⇒</mo>')
    expect(html).toContain('The line through the points ')
    expect(html).not.toContain(String.raw`$\frac{4 - 2}{3 - 1}$`)
    expect(html).not.toContain(String.raw`$(1, 2)$`)
  })

  it('formats long solution equations on separate lines and converts stored HTML breaks/entities', () => {
    const mathQuestion = {
      ...questions[0],
      solution: String.raw`Given:<br /><br />$a_{ij} = (-1)^{i+j}(i-j)^2$<br /><br />$a_{11} &amp; = (-1)^{1+1}(1 - 1)^2 = 0$`,
    }

    const html = createStudentSolutionsBookletHtml(result, student, [mathQuestion])

    expect(html).toContain('Given:<br><br>')
    expect(html).toContain('class="math-display"')
    expect(html).toContain('<mi>a</mi>')
    expect(html).not.toContain('&lt;br')
    expect(html).not.toContain('&amp;')
    expect(html).not.toContain(String.raw`$a_{ij}`)
  })
})
