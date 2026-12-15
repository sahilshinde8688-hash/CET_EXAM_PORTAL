const MAX_MOCK_TEST_QUESTIONS = 200

const countQuestionsInConfig = config => {
  if (!Array.isArray(config?.sections)) return 0
  return config.sections.reduce((total, section) => (
    total + (Array.isArray(section?.questionIds) ? section.questionIds.length : 0)
  ), 0)
}

const exceedsMockTestQuestionLimit = testData => (
  Number(testData?.questions) > MAX_MOCK_TEST_QUESTIONS
  || (Array.isArray(testData?.questionIds) && testData.questionIds.length > MAX_MOCK_TEST_QUESTIONS)
  || countQuestionsInConfig(testData?.config) > MAX_MOCK_TEST_QUESTIONS
)

module.exports = { MAX_MOCK_TEST_QUESTIONS, exceedsMockTestQuestionLimit }
