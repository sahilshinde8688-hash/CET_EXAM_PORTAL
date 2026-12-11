const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

let questions = []
const db = {
  getQuestions: async () => questions,
}

const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === './dbService') return db
  return originalLoad.call(this, request, parent, isMain)
}

let evaluateMockTestAttempt
try {
  ;({ evaluateMockTestAttempt } = require('../services/mockTestEvaluation'))
} finally {
  Module._load = originalLoad
}

test('scores answers against the randomized option order and stores canonical answer indices', async () => {
  questions = [{
    _id: 'question-1',
    subject: 'Mathematics',
    marks: 3,
    negativeMarks: 0,
    correctIndex: 2,
    options: ['A', 'B', 'C'],
  }]

  const result = await evaluateMockTestAttempt({
    _id: 'attempt-1',
    studentId: 'student-1',
    questionIds: ['question-1'],
    optionOrders: { 'question-1': [2, 0, 1] },
    answers: { 'question-1': 0 },
    timeSpent: 20,
  }, { mockTestName: 'CET practice' })

  assert.equal(result.score, 3)
  assert.equal(result.correct, 1)
  assert.equal(result.incorrect, 0)
  assert.deepEqual(result.answers, { 'question-1': 2 })
})

test('negative marking never reduces total or subject scores below zero', async () => {
  questions = [
    { _id: 'question-1', subject: 'Physics', marks: 2, negativeMarks: 0, correctIndex: 0, options: ['A', 'B'] },
    { _id: 'question-2', subject: 'Physics', marks: 2, negativeMarks: 3, correctIndex: 0, options: ['A', 'B'] },
  ]

  const result = await evaluateMockTestAttempt({
    _id: 'attempt-2',
    studentId: 'student-1',
    questionIds: ['question-1', 'question-2'],
    optionOrders: { 'question-1': [0, 1], 'question-2': [0, 1] },
    answers: { 'question-1': 0, 'question-2': 1 },
    timeSpent: 30,
  }, { mockTestName: 'JEE practice' })

  assert.equal(result.score, 0)
  assert.equal(result.correct, 1)
  assert.equal(result.incorrect, 1)
  assert.deepEqual(result.subjectWiseScores, [{
    subject: 'Physics',
    score: 0,
    maxScore: 4,
    percentage: 0,
  }])
})

test('rejects saved answers outside the attempt option range', async () => {
  questions = [{
    _id: 'question-1',
    subject: 'Mathematics',
    marks: 2,
    negativeMarks: 0,
    correctIndex: 0,
    options: ['A', 'B'],
  }]

  await assert.rejects(
    evaluateMockTestAttempt({
      _id: 'attempt-3',
      studentId: 'student-1',
      questionIds: ['question-1'],
      optionOrders: { 'question-1': [0, 1] },
      answers: { 'question-1': 2 },
      timeSpent: 10,
    }, { mockTestName: 'CET practice' }),
    error => error.status === 409,
  )
})
