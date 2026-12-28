const test = require('node:test')
const assert = require('node:assert/strict')
const { createStudentReportBookletPdf, plainText } = require('../services/studentReportBookletPdf')

test('creates a personalized PDF with a score report and question solutions', async () => {
  const pdf = await createStudentReportBookletPdf({
    studentName: 'Student One',
    testName: 'Chemistry practice',
    result: {
      score: 2,
      totalMarks: 2,
      correct: 1,
      incorrect: 0,
      unanswered: 0,
      duration: 90,
      attemptedAt: '2026-12-28T12:00:00.000Z',
      answers: { question1: 0 },
    },
    questions: [{
      _id: 'question1',
      text: 'Which option is correct?',
      options: ['Correct', 'Incorrect'],
      correctIndex: 0,
      solution: 'The first option is verified.',
    }],
  })

  assert.ok(pdf.subarray(0, 8).toString('ascii').startsWith('%PDF-1.'))
  assert.ok(pdf.subarray(-6).toString('ascii').includes('%%EOF'))
})

test('sanitizes markup and non-WinAnsi text before PDF rendering', () => {
  assert.equal(plainText('<p>Safe &amp; clear</p> — ✅'), 'Safe & clear\n - ?')
  assert.equal(plainText('√x + πr² ≤ 10'), 'sqrt x + pir^2 <= 10')
})

test('converts common LaTeX expressions to readable PDF text', () => {
  assert.equal(plainText('Solve \\(\\frac{x^2+1}{\\sqrt{y}}\\)'), 'Solve (x^2+1)/(sqrt(y))')
  assert.equal(plainText('$$\\alpha+\\beta\\leq\\pi$$'), 'alpha+beta<=pi')
  assert.equal(plainText('\\begin{pmatrix}a & b \\\\ c & d\\end{pmatrix}'), '(a, b; c, d)')
})
