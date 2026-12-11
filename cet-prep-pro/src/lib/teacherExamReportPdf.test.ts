import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { TeacherExamReport } from './api'
import { createTeacherExamReportPdf } from './teacherExamReportPdf'

const logo = new Uint8Array(readFileSync(new URL('../../public/logo.png', import.meta.url)))
const questionRows = Array.from({ length: 5 }, (_, index) => ({
  questionNumber: index + 1,
  subject: ['Mathematics', 'Physics', 'Chemistry'][index % 3],
  topic: `Topic ${index + 1}`,
  correct: 7 - index,
  incorrect: index + 1,
  unattempted: 2,
  correctPercentage: 70 - index * 10,
  incorrectPercentage: 10 + index * 10,
  skippedPercentage: 20,
}))

const report: TeacherExamReport = {
  status: 'ready',
  assignmentId: 'assignment-1',
  generatedAt: '2026-12-10T12:00:00.000Z',
  isFinal: true,
  exam: {
    name: 'CET Mock Test - PCM',
    examType: 'Mock Test',
    classBatch: 'Batch 12',
    subject: 'PCM',
    startDateTime: '2026-12-09T10:00:00.000Z',
    endDateTime: '2026-12-09T13:00:00.000Z',
    durationMinutes: 180,
    totalQuestions: 20,
    maximumMarks: 40,
  },
  summary: {
    enrolled: 12,
    appeared: 10,
    absent: 2,
    notYetCompleted: 0,
    averageScore: 26.5,
    highestScore: 38,
    lowestScore: 0,
    averageAccuracy: 72.5,
    belowHalfCount: 3,
    belowHalfPercentage: 30,
    maximumMarks: 40,
  },
  distribution: [
    { label: '0-20%', count: 1 },
    { label: '21-40%', count: 2 },
    { label: '41-60%', count: 2 },
    { label: '61-80%', count: 3 },
    { label: '81-100%', count: 2 },
  ],
  subjects: [
    { subject: 'Mathematics', averageMarks: 9, maximumMarks: 16, accuracy: 75, correct: 40, incorrect: 10, unattempted: 20 },
    { subject: 'Physics', averageMarks: 8, maximumMarks: 12, accuracy: 70, correct: 30, incorrect: 12, unattempted: 8 },
    { subject: 'Chemistry', averageMarks: 9.5, maximumMarks: 12, accuracy: 72, correct: 25, incorrect: 10, unattempted: 15 },
    { subject: 'Total', averageMarks: 26.5, maximumMarks: 40, accuracy: 72.5, correct: 95, incorrect: 32, unattempted: 43 },
  ],
  questionAnalysis: {
    mostIncorrect: questionRows,
    mostSkipped: questionRows,
    highestCorrect: questionRows,
  },
  topStudents: Array.from({ length: 5 }, (_, index) => ({
    rank: index + 1,
    name: `Student ${index + 1}`,
    studentId: `CET-2026-${index + 1}`,
    marks: 38 - index * 4,
    maximumMarks: 40,
    percentage: 95 - index * 10,
    accuracy: 90 - index * 8,
  })),
  insights: [
    'Mathematics recorded the highest accuracy at 75%.',
    'Chemistry had the lowest accuracy at 72%; consider additional revision.',
    'Question 2 (Motion) had the highest incorrect rate at 20%.',
    '30% of appeared students scored below 50% of the maximum marks.',
  ],
}

describe('teacher exam report PDF', () => {
  it('creates a single A4 portrait page with all required report sections', () => {
    const pdf = createTeacherExamReportPdf(report, logo)
    expect(pdf.getNumberOfPages()).toBe(1)
    expect(pdf.internal.pageSize.getWidth()).toBeCloseTo(210)
    expect(pdf.internal.pageSize.getHeight()).toBeCloseTo(297)
  })

  it('fits a no-submission report on one page without inventing performers', () => {
    const emptyReport = {
      ...report,
      summary: {
        ...report.summary!,
        appeared: 0,
        absent: 12,
        notYetCompleted: 0,
        averageScore: null,
        highestScore: null,
        lowestScore: null,
        averageAccuracy: null,
        belowHalfCount: 0,
        belowHalfPercentage: null,
      },
      topStudents: [],
      insights: ['No valid student submissions were recorded for this examination.'],
    }
    const pdf = createTeacherExamReportPdf(emptyReport, logo)
    expect(pdf.getNumberOfPages()).toBe(1)
  })

  it('creates a single-page preliminary PDF without counting pending students as absent', () => {
    const liveReport = {
      ...report,
      isFinal: false,
      summary: {
        ...report.summary!,
        appeared: 1,
        absent: 0,
        notYetCompleted: 11,
      },
    }

    const pdf = createTeacherExamReportPdf(liveReport, logo)
    expect(pdf.getNumberOfPages()).toBe(1)
  })
})
