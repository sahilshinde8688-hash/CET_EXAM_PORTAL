import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { AuthUser, Question, TestResult } from './api'
import { getResultTypeLabel } from './myResults'
import { appendSolutionsToPdf } from './solutionPdfRenderer'

const navy: [number, number, number] = [22, 38, 72]
const blue: [number, number, number] = [53, 89, 220]
const violet: [number, number, number] = [111, 76, 220]
const slate: [number, number, number] = [75, 85, 105]
const line: [number, number, number] = [226, 232, 240]
const light: [number, number, number] = [246, 248, 253]
const safeName = (value: string) => value.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'Student'
const number = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}
const formattedDate = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
  : 'Not available'

type TableDocument = jsPDF & { lastAutoTable?: { finalY: number } }

export function createStudentAttemptReportPdf(result: TestResult, student: AuthUser | null) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 15
  const contentWidth = pageWidth - margin * 2
  const score = number(result.score)
  const maxScore = number(result.totalMarks)
  const scorePercent = maxScore > 0 ? Math.max(0, Math.min(100, score / maxScore * 100)) : 0
  const correct = number(result.correct)
  const incorrect = number(result.incorrect)
  const unanswered = number(result.unanswered)
  const attempted = correct + incorrect
  const accuracy = attempted ? correct / attempted * 100 : null
  const totalQuestions = number(result.totalQuestions) || correct + incorrect + unanswered
  const durationSeconds = number(result.duration)
  const subjectScores = (result.subjectWiseScores || [])
    .filter(subject => subject.subject?.trim())
    .map(subject => {
      const subjectMax = number(subject.maxScore)
      const percentage = Number.isFinite(Number(subject.percentage))
        ? number(subject.percentage)
        : subjectMax > 0 ? number(subject.score) / subjectMax * 100 : 0
      return { ...subject, maxScore: subjectMax, percentage }
    })
    .sort((a, b) => b.percentage - a.percentage)

  const section = (title: string, y: number) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(12)
    doc.setTextColor(...navy)
    doc.text(title, margin, y)
    doc.setDrawColor(...line)
    doc.line(margin, y + 2, pageWidth - margin, y + 2)
    return y + 9
  }

  doc.setFillColor(...navy)
  doc.rect(0, 0, pageWidth, 38, 'F')
  doc.setFillColor(...violet)
  doc.roundedRect(margin, 8, 24, 21, 3, 3, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(12)
  doc.setTextColor(255, 255, 255)
  doc.text('CET', margin + 12, 17, { align: 'center' })
  doc.text('NOVA', margin + 12, 23, { align: 'center' })
  doc.setFontSize(17)
  doc.text('Examination Performance Report', pageWidth - margin, 16, { align: 'right' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(9)
  doc.text(result.testName || 'Examination', pageWidth - margin, 24, { align: 'right' })

  let y = 47
  y = section('STUDENT INFORMATION', y)
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    body: [
      ['Student name', student?.name || 'Student', 'Student ID', student?.mhcetId || student?._id || student?.id || 'Not available'],
      ['Email', student?.email || 'Not available', 'Branch / course', student?.branch || student?.examType || 'Not available'],
    ],
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 3, textColor: slate, lineColor: line },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 29, textColor: navy }, 1: { cellWidth: 57 }, 2: { fontStyle: 'bold', cellWidth: 30, textColor: navy }, 3: { cellWidth: 'auto' } },
    alternateRowStyles: { fillColor: light },
  })
  y = (doc as TableDocument).lastAutoTable!.finalY + 8

  y = section('EXAMINATION DETAILS', y)
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    body: [
      ['Test name', result.testName || 'Examination', 'Test type', getResultTypeLabel(result)],
      ['Attempt / result ID', result._id || result.id || 'Not available', 'Completion status', 'Completed'],
      ['Date completed', formattedDate(result.attemptedAt), 'Duration', number(result.duration) > 0 ? `${Math.floor(number(result.duration) / 60)} min ${number(result.duration) % 60} sec` : 'Not recorded'],
      ['Total marks', String(maxScore), 'Marks obtained', `${score} / ${maxScore}`],
      ['Questions', String(totalQuestions), 'Test subject', result.subject || 'Not available'],
    ],
    styles: { font: 'helvetica', fontSize: 9, cellPadding: 3, textColor: slate, lineColor: line },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 29, textColor: navy }, 1: { cellWidth: 57 }, 2: { fontStyle: 'bold', cellWidth: 30, textColor: navy }, 3: { cellWidth: 'auto' } },
    alternateRowStyles: { fillColor: light },
  })
  y = (doc as TableDocument).lastAutoTable!.finalY + 8

  y = section('PERFORMANCE SUMMARY', y)
  const cardGap = 3
  const cardWidth = (contentWidth - cardGap * 3) / 4
  const metrics = [
    { label: 'SCORE', value: `${score} / ${maxScore}`, color: blue },
    { label: 'PERCENTAGE', value: `${scorePercent.toFixed(1)}%`, color: violet },
    { label: 'CORRECT', value: String(correct), color: [21, 128, 61] as [number, number, number] },
    { label: 'ACCURACY', value: accuracy === null ? 'N/A' : `${accuracy.toFixed(1)}%`, color: navy },
  ]
  metrics.forEach((metric, index) => {
    const x = margin + index * (cardWidth + cardGap)
    doc.setFillColor(...light)
    doc.setDrawColor(...line)
    doc.roundedRect(x, y, cardWidth, 22, 2, 2, 'FD')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(7)
    doc.setTextColor(...slate)
    doc.text(metric.label, x + 3, y + 6)
    doc.setFontSize(12)
    doc.setTextColor(...metric.color)
    doc.text(metric.value, x + 3, y + 15)
  })
  y += 30

  y = section('ANSWER BREAKDOWN', y)
  const answersTotal = Math.max(totalQuestions, correct + incorrect + unanswered)
  const breakdown = [
    { label: 'Correct', value: correct, color: [21, 128, 61] as [number, number, number] },
    { label: 'Incorrect', value: incorrect, color: [185, 28, 28] as [number, number, number] },
    { label: 'Unattempted', value: unanswered, color: [180, 83, 9] as [number, number, number] },
  ]
  breakdown.forEach((item, index) => {
    const rowY = y + index * 9
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(...slate)
    doc.text(item.label, margin, rowY + 3)
    const barX = margin + 32
    const barWidth = contentWidth - 48
    doc.setFillColor(232, 236, 243)
    doc.roundedRect(barX, rowY, barWidth, 4, 1, 1, 'F')
    const width = answersTotal > 0 ? barWidth * item.value / answersTotal : 0
    if (width > 0) {
      doc.setFillColor(...item.color)
      doc.roundedRect(barX, rowY, width, 4, 1, 1, 'F')
    }
    doc.setFont('helvetica', 'bold')
    doc.text(`${item.value} (${answersTotal ? (item.value / answersTotal * 100).toFixed(1) : '0.0'}%)`, pageWidth - margin, rowY + 3, { align: 'right' })
  })
  y += breakdown.length * 9 + 3
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(8)
  doc.setTextColor(...slate)
  const timeAnalysis = `Time analysis: ${durationSeconds > 0 && totalQuestions > 0
    ? `${(durationSeconds / totalQuestions).toFixed(1)} seconds per question on average (overall test duration ÷ questions).`
    : 'Total duration or question count was not recorded for this attempt.'}`
  const timeAnalysisLines = doc.splitTextToSize(timeAnalysis, contentWidth)
  doc.text(timeAnalysisLines, margin, y)
  y += Math.max(9, timeAnalysisLines.length * 4)

  y = section('SUBJECT-WISE MARKS & PERFORMANCE', y)
  if (subjectScores.length) {
    subjectScores.forEach((subject, index) => {
      const rowY = y + index * 8
      const barX = margin + 42
      const barWidth = contentWidth - 62
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(8)
      doc.setTextColor(...slate)
      doc.text(doc.splitTextToSize(subject.subject, 39).slice(0, 1), margin, rowY + 3)
      doc.setFillColor(232, 236, 243)
      doc.roundedRect(barX, rowY, barWidth, 4, 1, 1, 'F')
      const width = barWidth * Math.max(0, Math.min(100, subject.percentage)) / 100
      if (width > 0) {
        doc.setFillColor(index === 0 ? blue[0] : violet[0], index === 0 ? blue[1] : violet[1], index === 0 ? blue[2] : violet[2])
        doc.roundedRect(barX, rowY, width, 4, 1, 1, 'F')
      }
      doc.setFont('helvetica', 'bold')
      doc.text(`${number(subject.score)} / ${subject.maxScore}  ·  ${subject.percentage.toFixed(1)}%`, pageWidth - margin, rowY + 3, { align: 'right' })
    })
    y += subjectScores.length * 8 + 4
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 18 },
      theme: 'grid',
      head: [['Subject', 'Marks obtained', 'Maximum marks', 'Performance']],
      body: subjectScores.map(subject => [
        subject.subject,
        String(number(subject.score)),
        String(subject.maxScore),
        `${subject.percentage.toFixed(1)}%`,
      ]),
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.5, textColor: slate, lineColor: line },
      headStyles: { fillColor: navy, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: light },
    })
    y = (doc as TableDocument).lastAutoTable!.finalY + 8
  } else {
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(...slate)
    doc.text('Subject-wise marks were not stored for this attempt.', margin, y)
    y += 10
  }

  if (y > pageHeight - 48) {
    doc.addPage()
    y = margin
  }
  y = section('OBSERVED PERFORMANCE INSIGHTS', y)
  const insights = subjectScores.length
    ? [
        `Highest recorded subject: ${subjectScores[0].subject} (${subjectScores[0].percentage.toFixed(1)}%).`,
        `Lowest recorded subject: ${subjectScores[subjectScores.length - 1].subject} (${subjectScores[subjectScores.length - 1].percentage.toFixed(1)}%).`,
      ]
    : ['No subject-level breakdown is available to produce subject-specific insights.']
  insights.forEach((insight, index) => {
    const insightLines = doc.splitTextToSize(insight, contentWidth - 8)
    const insightHeight = Math.max(10, insightLines.length * 4 + 5)
    doc.setFillColor(...(index === 0 ? [239, 246, 255] as [number, number, number] : light))
    doc.setDrawColor(...line)
    doc.roundedRect(margin, y, contentWidth, insightHeight, 2, 2, 'FD')
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(9)
    doc.setTextColor(...slate)
    doc.text(insightLines, margin + 4, y + 5)
    y += insightHeight + 3
  })

  return doc
}

const addReportFooter = (doc: jsPDF) => {
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 15
  const pageCount = doc.getNumberOfPages()
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page)
    doc.setDrawColor(...line)
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(8)
    doc.setTextColor(...slate)
    doc.text('CET NOVA · Examination Report', margin, pageHeight - 7)
    doc.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 7, { align: 'right' })
  }
}

export async function downloadStudentAttemptReportPdf(
  result: TestResult,
  student: AuthUser | null,
  questions: Question[],
) {
  if (!questions.length) throw new Error('No questions are available for this test result.')
  const doc = createStudentAttemptReportPdf(result, student)
  doc.addPage()
  await appendSolutionsToPdf(doc, {
    testName: result.testName || 'Examination',
    candidateName: student?.name || 'Student',
    rollNumber: student?.mhcetId || '',
    result,
    questions,
  })
  addReportFooter(doc)
  doc.save(`CET_NOVA_Report_${safeName(result.testName || 'Examination')}_${safeName(student?.name || 'Student')}.pdf`)
}
