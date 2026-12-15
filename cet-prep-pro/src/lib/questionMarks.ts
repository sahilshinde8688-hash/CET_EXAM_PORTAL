export const getFixedMarksForSubject = (subject: string | null | undefined): number | undefined => {
  const normalizedSubject = subject?.trim().toLowerCase()
  if (normalizedSubject === 'physics' || normalizedSubject === 'chemistry' || normalizedSubject === 'biology') return 1
  if (normalizedSubject === 'mathematics' || normalizedSubject === 'math' || normalizedSubject === 'maths') return 2
  return undefined
}

export const getQuestionMarks = (
  subject: string | null | undefined,
  fallbackMarks: number | null | undefined,
): number => getFixedMarksForSubject(subject) ?? Number(fallbackMarks ?? 0)
