const SCORE_BANDS = [
  { label: '0–20%', min: 0, max: 20 },
  { label: '21–40%', min: 20, max: 40 },
  { label: '41–60%', min: 40, max: 60 },
  { label: '61–80%', min: 60, max: 80 },
  { label: '81–100%', min: 80, max: 100 },
]

const numeric = value => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const percentage = (numerator, denominator) => denominator > 0
  ? Math.round((numerator / denominator) * 1000) / 10
  : 0

const scorePercentage = result => result.totalMarks > 0
  ? percentage(numeric(result.score), numeric(result.totalMarks))
  : 0

const getClassBatch = assignment => assignment.batchId
  ? `Batch ${assignment.batchId}`
  : assignment.branch || (assignment.assignedTo === 'all' ? 'All assigned students' : assignment.examType || assignment.assignedTo)

const compareAttempts = (left, right) => {
  const attemptDifference = numeric(right.attempt.attemptNumber) - numeric(left.attempt.attemptNumber)
  if (attemptDifference) return attemptDifference
  return Date.parse(right.result.attemptedAt || right.attempt.submittedAt || right.attempt.startedAt || 0)
    - Date.parse(left.result.attemptedAt || left.attempt.submittedAt || left.attempt.startedAt || 0)
}

const buildInsights = ({ subjects, questionAnalysis, summary }) => {
  if (!summary.appeared) return ['No valid student submissions were recorded for this examination.']
  const insights = []
  const rankedSubjects = subjects.filter(subject => subject.accuracy !== null)
    .sort((left, right) => right.accuracy - left.accuracy)
  if (rankedSubjects.length) {
    insights.push(`${rankedSubjects[0].subject} recorded the highest accuracy at ${rankedSubjects[0].accuracy}%.`)
    const lowest = rankedSubjects[rankedSubjects.length - 1]
    if (rankedSubjects.length > 1 && lowest.subject !== rankedSubjects[0].subject) {
      insights.push(`${lowest.subject} had the lowest accuracy at ${lowest.accuracy}%; consider additional revision.`)
    }
  }
  const hardestQuestion = questionAnalysis.mostIncorrect[0]
  if (hardestQuestion) {
    insights.push(`Question ${hardestQuestion.questionNumber} (${hardestQuestion.topic}) had the highest incorrect rate at ${hardestQuestion.incorrectPercentage}%.`)
  }
  if (summary.belowHalfPercentage !== null) {
    insights.push(`${summary.belowHalfPercentage}% of appeared students scored below 50% of the maximum marks.`)
  }
  return insights
}

const createTeacherExamReport = ({
  assignment,
  test,
  attempts,
  students,
  results,
  questions,
  now = new Date(),
  summaryOnly = false,
}) => {
  const isClosed = !assignment.isStandalone && (assignment.schedulingStatus === 'expired'
    || Date.parse(assignment.endDateTime) <= now.getTime())

  const resultsById = new Map(results.map(result => [String(result._id), result]))
  const studentsById = new Map(students.map(student => [String(student.id), student]))
  const questionIds = (test.questionIds || []).map(String)
  const questionsById = new Map(questions.map(question => [String(question._id), question]))
  const invalidResultLink = attempts.some(attempt => {
    if (!attempt.resultId) return false
    const result = resultsById.get(String(attempt.resultId))
    return result && (String(result.userId) !== String(attempt.studentId)
      || String(result.mockTestAttemptId) !== String(attempt._id))
  })
  if (invalidResultLink) {
    throw Object.assign(new Error('A saved result does not match its examination attempt.'), { status: 409 })
  }
  const hasPendingAttempt = attempts.some(attempt => {
    if (attempt.status === 'in_progress') return isClosed || Boolean(attempt.resultId)
    if (!['submitted', 'expired'].includes(attempt.status)) return false
    return !attempt.resultId || !resultsById.has(String(attempt.resultId))
  })
  const validAttempts = attempts.flatMap(attempt => {
    if (!['submitted', 'expired'].includes(attempt.status) || !attempt.resultId) return []
    const result = resultsById.get(String(attempt.resultId))
    if (!result
      || String(result.userId) !== String(attempt.studentId)
      || String(result.mockTestAttemptId) !== String(attempt._id)) return []
    return [{ attempt, result }]
  })
  if (hasPendingAttempt && validAttempts.length === 0) {
    return {
      status: 'processing',
      assignmentId: assignment._id,
      examName: assignment.mockTestName || test.title,
      classBatch: getClassBatch(assignment),
      completionDate: assignment.expiredAt || assignment.endDateTime,
      generatedAt: now.toISOString(),
      isFinal: false,
      notYetCompleted: assignment.studentIds.length,
      appearedStudents: null,
      averageScore: null,
    }
  }
  const bestAttemptByStudent = new Map()
  for (const entry of validAttempts) {
    const studentId = String(entry.attempt.studentId)
    const current = bestAttemptByStudent.get(studentId)
    if (!current || compareAttempts(entry, current) < 0) bestAttemptByStudent.set(studentId, entry)
  }
  const performances = Array.from(bestAttemptByStudent.entries()).map(([studentId, entry]) => {
    const student = studentsById.get(studentId)
    const correct = numeric(entry.result.correct)
    const incorrect = numeric(entry.result.incorrect)
    return {
      studentId,
      result: entry.result,
      name: student?.name || 'Student',
      displayId: student?.mhcetId || studentId,
      score: numeric(entry.result.score),
      totalMarks: numeric(entry.result.totalMarks),
      scorePercentage: scorePercentage(entry.result),
      correct,
      incorrect,
      unanswered: numeric(entry.result.unanswered),
      accuracy: percentage(correct, correct + incorrect),
    }
  })

  const appeared = performances.length
  const enrolled = assignment.studentIds.length
  if (!isClosed && appeared === 0 && !hasPendingAttempt) {
    return {
      status: 'upcoming',
      assignmentId: assignment._id,
      examName: assignment.mockTestName || test.title,
      classBatch: getClassBatch(assignment),
      completionDate: assignment.endDateTime,
      isFinal: false,
      appearedStudents: 0,
      averageScore: null,
    }
  }
  const isFinal = isClosed && !hasPendingAttempt
  const sumScore = performances.reduce((sum, student) => sum + student.score, 0)
  const correctCount = performances.reduce((sum, student) => sum + student.correct, 0)
  const incorrectCount = performances.reduce((sum, student) => sum + student.incorrect, 0)
  const unattemptedCount = performances.reduce((sum, student) => sum + student.unanswered, 0)
  const belowHalfCount = performances.filter(student => student.scorePercentage < 50).length
  const questionMaximumMarks = questionIds.reduce((sum, id) => sum + numeric(questionsById.get(id)?.marks), 0)
  const maximumMarks = performances[0]?.totalMarks ?? questionMaximumMarks
  const summary = {
    enrolled,
    appeared,
    absent: isFinal ? Math.max(0, enrolled - appeared) : 0,
    notYetCompleted: isFinal ? 0 : Math.max(0, enrolled - appeared),
    averageScore: appeared ? Math.round((sumScore / appeared) * 100) / 100 : null,
    highestScore: appeared ? Math.max(...performances.map(student => student.score)) : null,
    lowestScore: appeared ? Math.min(...performances.map(student => student.score)) : null,
    averageAccuracy: correctCount + incorrectCount
      ? percentage(correctCount, correctCount + incorrectCount)
      : null,
    belowHalfCount,
    belowHalfPercentage: appeared ? percentage(belowHalfCount, appeared) : null,
    maximumMarks,
  }
  const distribution = SCORE_BANDS.map((band, index) => ({
    label: band.label,
    count: performances.filter(student => student.scorePercentage >= band.min
      && (index === 0 ? student.scorePercentage <= band.max : student.scorePercentage > band.min && student.scorePercentage <= band.max))
      .length,
  }))

  const subjectStats = new Map()
  const questionStats = summaryOnly ? [] : questionIds.map((id, index) => {
    const question = questionsById.get(id)
    if (!question) {
      throw Object.assign(new Error(`Question ${index + 1} is no longer available for report analysis.`), { status: 409 })
    }
    const subject = question?.subject || 'General'
    if (!subjectStats.has(subject)) {
      subjectStats.set(subject, {
        subject,
        scoreTotal: 0,
        maximumMarks: 0,
        officialMaximumMarks: 0,
        officialMaximumMarkCount: 0,
        correct: 0,
        incorrect: 0,
        unattempted: 0,
      })
    }
    const subjectStatsEntry = subjectStats.get(subject)
    subjectStatsEntry.maximumMarks += numeric(question.marks)
    let correct = 0
    let incorrect = 0
    let unattempted = 0
    for (const student of performances) {
      const answer = student.result.answers?.[id]
      if (answer === undefined || answer === null) {
        unattempted += 1
      } else if (numeric(answer) === numeric(question.correctIndex)) {
        correct += 1
      } else {
        incorrect += 1
      }
    }
    subjectStatsEntry.correct += correct
    subjectStatsEntry.incorrect += incorrect
    subjectStatsEntry.unattempted += unattempted
    return {
      questionNumber: index + 1,
      subject,
      topic: question.topic || question.chapter || 'Topic unavailable',
      correct,
      incorrect,
      unattempted,
      correctPercentage: appeared ? percentage(correct, appeared) : 0,
      incorrectPercentage: appeared ? percentage(incorrect, appeared) : 0,
      skippedPercentage: appeared ? percentage(unattempted, appeared) : 0,
    }
  })

  for (const student of performances) {
    const subjectScores = new Map((student.result.subjectWiseScores || []).map(subject => [subject.subject, subject]))
    for (const [subject, stats] of subjectStats) {
      const score = subjectScores.get(subject)
      stats.scoreTotal += numeric(score?.score)
      if (score?.maxScore !== undefined) {
        stats.officialMaximumMarks += numeric(score.maxScore)
        stats.officialMaximumMarkCount += 1
      }
    }
  }
  const subjects = Array.from(subjectStats.values()).map(subject => ({
    subject: subject.subject,
    averageMarks: appeared ? Math.round((subject.scoreTotal / appeared) * 100) / 100 : null,
    maximumMarks: subject.officialMaximumMarkCount
      ? Math.round((subject.officialMaximumMarks / subject.officialMaximumMarkCount) * 100) / 100
      : subject.maximumMarks,
    accuracy: subject.correct + subject.incorrect
      ? percentage(subject.correct, subject.correct + subject.incorrect)
      : null,
    correct: subject.correct,
    incorrect: subject.incorrect,
    unattempted: subject.unattempted,
  }))
  const subjectTotals = {
    subject: 'Total',
    averageMarks: summary.averageScore,
    maximumMarks,
    accuracy: summary.averageAccuracy,
    correct: correctCount,
    incorrect: incorrectCount,
    unattempted: unattemptedCount,
  }
  const byRate = (key, direction = -1) => [...questionStats]
    .sort((left, right) => (left[key] - right[key]) * direction || left.questionNumber - right.questionNumber)
  const questionAnalysis = {
    mostIncorrect: byRate('incorrectPercentage').filter(question => question.incorrect > 0).slice(0, 5),
    mostSkipped: byRate('skippedPercentage').filter(question => question.unattempted > 0).slice(0, 5),
    highestCorrect: byRate('correctPercentage')
      .filter(question => question.correct + question.incorrect + question.unattempted > 0)
      .slice(0, 5),
  }
  const topStudents = performances
    .sort((left, right) => right.score - left.score || right.scorePercentage - left.scorePercentage || left.name.localeCompare(right.name))
    .slice(0, 5)
    .map((student, index) => ({
      rank: index + 1,
      name: student.name,
      studentId: student.displayId,
      marks: student.score,
      maximumMarks: student.totalMarks,
      percentage: student.scorePercentage,
      accuracy: student.accuracy,
    }))
  const examName = assignment.mockTestName || test.title

  return {
    status: 'ready',
    assignmentId: assignment._id,
    generatedAt: now.toISOString(),
    isFinal,
    exam: {
      name: examName,
        examType: /mht[\s-]*cet/i.test(`${examName} ${test.title}`) ? 'MHT-CET' : 'Mock Test',
        classBatch: getClassBatch(assignment),
      subject: test.subject,
      startDateTime: assignment.startDateTime,
      endDateTime: assignment.endDateTime,
      durationMinutes: numeric(assignment.duration),
      totalQuestions: questionIds.length,
      maximumMarks,
    },
    summary,
    distribution,
    subjects: [...subjects, subjectTotals],
    questionAnalysis,
    topStudents,
    insights: buildInsights({ subjects, questionAnalysis, summary }),
  }
}

module.exports = { createTeacherExamReport }
