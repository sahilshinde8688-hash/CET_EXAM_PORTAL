export function selectConfiguredQuestions<T extends { _id: string }>(
  questionIds: readonly string[],
  availableQuestions: readonly T[],
): T[] {
  if (questionIds.length === 0) {
    throw new Error('This mock test has no questions configured. Contact the administrator.')
  }

  const questionsById = new Map(availableQuestions.map(question => [String(question._id), question]))
  const selectedQuestions = questionIds.map(questionId => questionsById.get(String(questionId)))
  if (selectedQuestions.some(question => !question)) {
    throw new Error('One or more questions for this mock test are unavailable. Contact the administrator.')
  }

  return selectedQuestions.filter((question): question is T => Boolean(question))
}
