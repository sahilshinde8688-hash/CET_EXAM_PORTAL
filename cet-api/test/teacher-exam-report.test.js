const test = require('node:test')
const assert = require('node:assert/strict')
const { createTeacherExamReport } = require('../services/teacherExamReport')

const assignment = {
  _id: 'assignment-1',
  mockTestName: 'CET Mock 1',
  assignedTo: 'batch',
  batchId: 12,
  studentIds: ['student-1', 'student-2', 'student-3', 'student-4', 'student-5', 'student-6'],
  startDateTime: '2026-12-01T10:00:00.000Z',
  endDateTime: '2026-12-01T13:00:00.000Z',
  expiredAt: '2026-12-01T13:00:00.000Z',
  schedulingStatus: 'expired',
  duration: 180,
  examType: 'PCM',
}
const testDefinition = {
  title: 'CET Mock 1',
  subject: 'PCM',
  questionIds: ['q1', 'q2', 'q3', 'q4'],
}
const questions = [
  { _id: 'q1', subject: 'Mathematics', topic: 'Algebra', correctIndex: 0, marks: 2 },
  { _id: 'q2', subject: 'Mathematics', topic: 'Calculus', correctIndex: 1, marks: 2 },
  { _id: 'q3', subject: 'Physics', topic: 'Motion', correctIndex: 2, marks: 2 },
  { _id: 'q4', subject: 'Chemistry', topic: 'Atomic structure', correctIndex: 3, marks: 2 },
]
const students = assignment.studentIds.map((id, index) => ({ id, name: `Student ${index + 1}`, mhcetId: `CET${index + 1}` }))

const result = (studentId, attemptId, score, answers, extra = {}) => ({
  _id: `result-${attemptId}`,
  userId: studentId,
  mockTestAttemptId: attemptId,
  score,
  totalMarks: 8,
  correct: Object.keys(answers).length,
  incorrect: 0,
  unanswered: 4 - Object.keys(answers).length,
  attemptedAt: '2026-12-01T12:00:00.000Z',
  answers,
  subjectWiseScores: [
    { subject: 'Mathematics', score: 0 },
    { subject: 'Physics', score: 0 },
    { subject: 'Chemistry', score: 0 },
  ],
  ...extra,
})

const makeAttempt = (studentId, id, resultId, attemptNumber = 1) => ({
  _id: id,
  studentId,
  resultId: resultId ? `result-${id}` : null,
  attemptNumber,
  status: 'submitted',
  submittedAt: '2026-12-01T12:00:00.000Z',
})

const create = (attempts, results, overrides = {}) => createTeacherExamReport({
  assignment: { ...assignment, ...overrides },
  test: testDefinition,
  attempts,
  students,
  results,
  questions,
  now: new Date('2026-12-02T00:00:00.000Z'),
})

test('aggregates absent students, zero scores, unattempted questions and keeps official negative-marking scores', () => {
  const attempts = [
    makeAttempt('student-1', 'a1', 'r1'),
    makeAttempt('student-2', 'a2', 'r2'),
    makeAttempt('student-3', 'a3', 'r3'),
  ]
  const results = [
    result('student-1', 'a1', 0.5, { q1: 0, q2: 0, q3: 0, q4: 0 }, {
      correct: 1, incorrect: 3, unanswered: 0,
      subjectWiseScores: [{ subject: 'Mathematics', score: 1.5 }, { subject: 'Physics', score: 0 }, { subject: 'Chemistry', score: 0 }],
    }),
    result('student-2', 'a2', 0, {}, { correct: 0, incorrect: 0, unanswered: 4 }),
    result('student-3', 'a3', 2, { q1: 0 }, {
      correct: 1, incorrect: 0, unanswered: 3,
      subjectWiseScores: [{ subject: 'Mathematics', score: 2 }],
    }),
  ]
  const report = create(attempts, results)
  assert.equal(report.status, 'ready')
  assert.equal(report.summary.appeared, 3)
  assert.equal(report.summary.absent, 3)
  assert.equal(report.summary.averageScore, 0.83)
  assert.equal(report.summary.highestScore, 2)
  assert.equal(report.summary.lowestScore, 0)
  assert.equal(report.subjects.at(-1).unattempted, 7)
  assert.equal(report.topStudents.find(student => student.studentId === 'CET1').marks, 0.5)
  assert.equal(report.questionAnalysis.mostIncorrect[0].questionNumber, 2)
  assert.equal(report.topStudents.length, 3)
})

test('preserves subject groups, report rank below five, and score distribution with a single performer', () => {
  const report = create(
    [makeAttempt('student-1', 'a1', 'r1')],
    [result('student-1', 'a1', 8, { q1: 0, q2: 1, q3: 2, q4: 3 }, {
      correct: 4, incorrect: 0, unanswered: 0,
      subjectWiseScores: [
        { subject: 'Mathematics', score: 4 },
        { subject: 'Physics', score: 2 },
        { subject: 'Chemistry', score: 2 },
      ],
    })],
    { studentIds: ['student-1'] },
  )
  assert.deepEqual(report.subjects.map(subject => subject.subject), ['Mathematics', 'Physics', 'Chemistry', 'Total'])
  assert.equal(report.topStudents.length, 1)
  assert.equal(report.distribution.find(band => band.label === '81–100%').count, 1)
  assert.equal(report.questionAnalysis.highestCorrect[0].correctPercentage, 100)
})

test('waits for closed-attempt result processing and emits an honest empty report when nobody submits', () => {
  const pending = create([{ ...makeAttempt('student-1', 'a1', null), status: 'expired' }], [])
  assert.equal(pending.status, 'processing')

  const empty = create([], [])
  assert.equal(empty.status, 'ready')
  assert.equal(empty.summary.appeared, 0)
  assert.equal(empty.summary.absent, assignment.studentIds.length)
  assert.equal(empty.summary.averageScore, null)
  assert.equal(empty.topStudents.length, 0)
  assert.match(empty.insights[0], /No valid student submissions/)
})

test('makes a live report ready after the first official result without marking pending students absent', () => {
  const report = create(
    [
      makeAttempt('student-1', 'a1', 'r1'),
      { ...makeAttempt('student-2', 'a2', null), status: 'submitted' },
      { ...makeAttempt('student-3', 'a3', null), status: 'in_progress' },
    ],
    [result('student-1', 'a1', 6, { q1: 0, q2: 1, q3: 2 })],
    {
      endDateTime: '2026-12-03T13:00:00.000Z',
      expiredAt: null,
      schedulingStatus: 'active',
    },
  )

  assert.equal(report.status, 'ready')
  assert.equal(report.isFinal, false)
  assert.equal(report.summary.appeared, 1)
  assert.equal(report.summary.absent, 0)
  assert.equal(report.summary.notYetCompleted, assignment.studentIds.length - 1)
})

test('keeps standalone test reports preliminary and does not infer a class roster', () => {
  const report = create(
    [makeAttempt('student-1', 'a1', 'r1')],
    [result('student-1', 'a1', 6, { q1: 0, q2: 1, q3: 2 })],
    {
      isStandalone: true,
      studentIds: ['student-1'],
      schedulingStatus: 'active',
      endDateTime: '2026-12-03T13:00:00.000Z',
    },
  )

  assert.equal(report.status, 'ready')
  assert.equal(report.isFinal, false)
  assert.equal(report.summary.enrolled, 1)
  assert.equal(report.summary.absent, 0)
  assert.equal(report.summary.notYetCompleted, 0)
})

test('does not publish an active report before a student result is processed', () => {
  const report = create(
    [{ ...makeAttempt('student-1', 'a1', null), status: 'in_progress' }],
    [],
    {
      endDateTime: '2026-12-03T13:00:00.000Z',
      expiredAt: null,
      schedulingStatus: 'active',
    },
  )

  assert.equal(report.status, 'upcoming')
  assert.equal(report.isFinal, false)
})

test('does not count duplicate attempts for a student more than once', () => {
  const attempts = [
    makeAttempt('student-1', 'a1', 'r1', 1),
    makeAttempt('student-1', 'a2', 'r2', 2),
  ]
  const results = [
    result('student-1', 'a1', 4, { q1: 0, q2: 0 }),
    result('student-1', 'a2', 6, { q1: 0, q2: 1, q3: 2 }),
  ]
  const report = create(attempts, results)
  assert.equal(report.summary.appeared, 1)
  assert.equal(report.topStudents[0].marks, 6)
})
