const test = require('node:test')
const assert = require('node:assert/strict')
const { MAX_MOCK_TEST_QUESTIONS, exceedsMockTestQuestionLimit } = require('../utils/mockTestQuestionLimit')

test('allows mock tests with up to 200 questions', () => {
  assert.equal(exceedsMockTestQuestionLimit({
    questions: MAX_MOCK_TEST_QUESTIONS,
    questionIds: Array.from({ length: MAX_MOCK_TEST_QUESTIONS }, (_, index) => `q${index}`),
    config: { sections: [{ questionIds: Array.from({ length: MAX_MOCK_TEST_QUESTIONS }, (_, index) => `q${index}`) }] },
  }), false)
})

test('rejects a mock test when its question count exceeds 200', () => {
  assert.equal(exceedsMockTestQuestionLimit({ questions: MAX_MOCK_TEST_QUESTIONS + 1 }), true)
})

test('rejects oversized question ID lists and section configurations', () => {
  const oversizedIds = Array.from({ length: MAX_MOCK_TEST_QUESTIONS + 1 }, (_, index) => `q${index}`)

  assert.equal(exceedsMockTestQuestionLimit({ questions: 1, questionIds: oversizedIds }), true)
  assert.equal(exceedsMockTestQuestionLimit({
    questions: 1,
    config: { sections: [{ questionIds: oversizedIds }] },
  }), true)
})
