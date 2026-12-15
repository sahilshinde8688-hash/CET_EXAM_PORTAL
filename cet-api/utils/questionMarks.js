const getFixedMarksForSubject = subject => {
  const normalizedSubject = String(subject || '').trim().toLowerCase()
  if (['physics', 'chemistry', 'biology'].includes(normalizedSubject)) return 1
  if (['mathematics', 'math', 'maths'].includes(normalizedSubject)) return 2
  return undefined
}

module.exports = { getFixedMarksForSubject }
