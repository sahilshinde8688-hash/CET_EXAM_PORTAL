export const MAX_TEST_QUESTIONS = 200

export function addQuestionIdsWithinLimit(
  selectedIds: readonly string[],
  candidateIds: readonly string[],
): string[] {
  const result = [...new Set(selectedIds)]
  const selected = new Set(result)

  for (const id of candidateIds) {
    if (selected.has(id)) continue
    if (result.length >= MAX_TEST_QUESTIONS) break
    selected.add(id)
    result.push(id)
  }

  return result
}
