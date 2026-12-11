import { jsPDF } from 'jspdf'
import type { TeacherExamQuestionStat, TeacherExamReport } from './api'

type PdfColor = [number, number, number]
const navy: PdfColor = [18, 27, 68]
const purple: PdfColor = [105, 78, 201]
const blue: PdfColor = [51, 132, 220]
const green: PdfColor = [36, 161, 121]
const slate: PdfColor = [86, 97, 122]
const lightLine: PdfColor = [224, 229, 239]
const white: PdfColor = [255, 255, 255]
const pageMargin = 9

const textFit = (doc: jsPDF, value: unknown, x: number, y: number, width: number, options?: { align?: 'left' | 'center' | 'right' }) => {
  let text = String(value ?? '—')
  while (text && doc.getTextWidth(text) > width) text = `${text.slice(0, -2)}...`
  doc.text(text || '...', x, y, options)
}

const displayNumber = (value: number | null | undefined, digits = 1) => value === null || value === undefined || !Number.isFinite(value)
  ? '—'
  : value.toLocaleString('en-IN', { maximumFractionDigits: digits })
const dateText = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
  : '—'
const timeText = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  : '—'
const safeName = (value: string) => value.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'Examination'

const drawSectionTitle = (doc: jsPDF, title: string, x: number, y: number, width: number) => {
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(7.5)
  doc.setTextColor(...navy)
  doc.text(title.toUpperCase(), x, y)
  doc.setDrawColor(...lightLine)
  doc.setLineWidth(.25)
  doc.line(x, y + 1.8, x + width, y + 1.8)
}

const drawQuestionTable = (
  doc: jsPDF,
  title: string,
  rows: TeacherExamQuestionStat[],
  x: number,
  y: number,
  width: number,
  metric: (question: TeacherExamQuestionStat) => string,
) => {
  doc.setFillColor(247, 248, 252)
  doc.setDrawColor(...lightLine)
  doc.roundedRect(x, y, width, 28, 1.5, 1.5, 'FD')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6.3)
  doc.setTextColor(...navy)
  textFit(doc, title, x + 2, y + 4, width - 4)
  doc.setDrawColor(...lightLine)
  doc.line(x + 2, y + 5.5, x + width - 2, y + 5.5)
  for (let index = 0; index < 5; index += 1) {
    const rowY = y + 9 + index * 3.6
    const question = rows[index]
    if (!question) {
      doc.setFont('helvetica', 'normal')
      doc.setFontSize(5.2)
      doc.setTextColor(148, 156, 173)
      if (index === 0) textFit(doc, 'No response data', x + 2, rowY, width - 4)
      continue
    }
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(5.2)
    doc.setTextColor(...purple)
    doc.text(`Q${question.questionNumber}`, x + 2, rowY)
    doc.setFont('helvetica', 'normal')
    doc.setTextColor(...slate)
    textFit(doc, `${question.subject} - ${question.topic}`, x + 11, rowY, width - 27)
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(...navy)
    textFit(doc, metric(question), x + width - 2, rowY, 15, { align: 'right' })
  }
}

export function createTeacherExamReportPdf(report: TeacherExamReport, logoBytes: Uint8Array) {
  if (report.status !== 'ready' || !report.exam || !report.summary) {
    throw new Error('A report with processed student results is required before generating the PDF.')
  }
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const width = pageWidth - pageMargin * 2
  const exam = report.exam
  const summary = report.summary
  const subjects = report.subjects || []
  const subjectRows = subjects.filter(subject => subject.subject !== 'Total')
  const totalRow = subjects.find(subject => subject.subject === 'Total')
  const distribution = report.distribution || []
  const questionAnalysis = report.questionAnalysis
  if (!questionAnalysis) throw new Error('Question analysis is missing from this report.')

  doc.setFillColor(...navy)
  doc.rect(0, 0, pageWidth, 32, 'F')
  doc.setFillColor(...purple)
  doc.rect(0, 31, pageWidth, 1, 'F')
  doc.addImage(logoBytes, 'PNG', pageMargin, 6, 18, 18)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.setTextColor(...white)
  doc.text('CETNova', 31, 12)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(5.5)
  doc.setTextColor(211, 213, 237)
  doc.text('ASSESS  -  ANALYSE  -  EXCEL', 31, 16)
  doc.setDrawColor(127, 125, 185)
  doc.line(68, 7, 68, 25)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(13)
  doc.setTextColor(...white)
  doc.text('EXAM PERFORMANCE REPORT', pageWidth - pageMargin, 12, { align: 'right' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(7)
  doc.setTextColor(221, 222, 243)
  doc.text("Teacher's Batch Performance Overview", pageWidth - pageMargin, 17, { align: 'right' })
  doc.setFillColor(115, 91, 214)
  doc.roundedRect(pageWidth - pageMargin - 29, 21, 29, 5, 2, 2, 'F')
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(5.5)
  doc.setTextColor(...white)
  textFit(doc, exam.examType || 'Mock Test', pageWidth - pageMargin - 14.5, 24.3, 25, { align: 'center' })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(5.5)
  doc.setTextColor(221, 222, 243)
  doc.text(`Generated ${dateText(report.generatedAt)}${report.isFinal === false ? ' · LIVE PRELIMINARY REPORT' : ''}`, pageMargin, 28)

  const metaY = 36
  const metaHeight = 19
  doc.setFillColor(247, 248, 252)
  doc.setDrawColor(...lightLine)
  doc.roundedRect(pageMargin, metaY, width, metaHeight, 1.5, 1.5, 'FD')
  const meta = [
    ['EXAMINATION', exam.name],
    ['CLASS / BATCH', exam.classBatch],
    ['EXAM DATE', dateText(exam.startDateTime).split(' at ')[0]],
    ['START / END', `${timeText(exam.startDateTime)} - ${timeText(exam.endDateTime)}`],
    ['DURATION', `${displayNumber(exam.durationMinutes, 0)} min`],
    ['QUESTIONS / MAX MARKS', `${displayNumber(exam.totalQuestions, 0)} / ${displayNumber(exam.maximumMarks)}`],
  ]
  const metaCellWidth = width / 3
  meta.forEach(([label, value], index) => {
    const col = index % 3
    const row = Math.floor(index / 3)
    const x = pageMargin + col * metaCellWidth + 3
    const y = metaY + 6 + row * 8
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(5.1)
    doc.setTextColor(127, 138, 160)
    doc.text(label, x, y)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(6.3)
    doc.setTextColor(38, 49, 79)
    textFit(doc, value, x, y + 3.3, metaCellWidth - 7)
  })

  drawSectionTitle(doc, 'Overall Performance Summary', pageMargin, 62, width)
  const metricCards = [
    ['ENROLLED', displayNumber(summary.enrolled, 0)],
    ['APPEARED', displayNumber(summary.appeared, 0)],
    [report.isFinal === false ? 'PENDING' : 'ABSENT', displayNumber(report.isFinal === false ? summary.notYetCompleted : summary.absent, 0)],
    ['AVERAGE SCORE', summary.averageScore === null ? '—' : `${displayNumber(summary.averageScore)} / ${displayNumber(exam.maximumMarks)}`],
    ['HIGHEST SCORE', summary.highestScore === null ? '—' : `${displayNumber(summary.highestScore)} / ${displayNumber(exam.maximumMarks)}`],
    ['LOWEST SCORE', summary.lowestScore === null ? '—' : `${displayNumber(summary.lowestScore)} / ${displayNumber(exam.maximumMarks)}`],
    ['AVG ACCURACY', summary.averageAccuracy === null ? '—' : `${displayNumber(summary.averageAccuracy)}%`],
  ]
  const metricGap = 2
  const metricWidth = (width - metricGap * 6) / 7
  metricCards.forEach(([label, value], index) => {
    const x = pageMargin + index * (metricWidth + metricGap)
    const highlighted = index === 1 || index === 3 || index === 6
    doc.setFillColor(...(highlighted ? [246, 243, 255] as PdfColor : [248, 249, 252] as PdfColor))
    doc.setDrawColor(...(highlighted ? [226, 218, 250] as PdfColor : lightLine))
    doc.roundedRect(x, 65, metricWidth, 16, 1.2, 1.2, 'FD')
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(4.3)
    doc.setTextColor(126, 137, 159)
    textFit(doc, label, x + 1.5, 69, metricWidth - 3)
    doc.setFontSize(7.5)
    doc.setTextColor(...(highlighted ? purple : navy))
    textFit(doc, value, x + 1.5, 76, metricWidth - 3)
  })

  const panelY = 88
  const chartWidth = 66
  const panelGap = 7
  const subjectX = pageMargin + chartWidth + panelGap
  const subjectWidth = width - chartWidth - panelGap
  drawSectionTitle(doc, 'Performance Distribution', pageMargin, panelY, chartWidth)
  const maxCount = Math.max(1, ...distribution.map(item => item.count))
  distribution.forEach((band, index) => {
    const rowY = panelY + 7 + index * 3.4
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(5.2)
    doc.setTextColor(...slate)
    doc.text(band.label, pageMargin, rowY)
    doc.setFillColor(238, 240, 247)
    doc.roundedRect(pageMargin + 15, rowY - 2.2, 39, 2.4, 1, 1, 'F')
    const colors = [navy, purple, blue, green, [221, 161, 51] as PdfColor]
    if (band.count > 0) {
      doc.setFillColor(...colors[index] || purple)
      doc.roundedRect(pageMargin + 15, rowY - 2.2, 39 * band.count / maxCount, 2.4, 1, 1, 'F')
    }
    doc.setFont('helvetica', 'bold')
    doc.setTextColor(...navy)
    doc.text(String(band.count), pageMargin + 63, rowY, { align: 'right' })
  })
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(4.8)
  doc.setTextColor(139, 148, 166)
  doc.text('Students by percentage of maximum marks', pageMargin, panelY + 27)

  drawSectionTitle(doc, 'Subject-wise Performance Analysis', subjectX, panelY, subjectWidth)
  const tableY = panelY + 5
  const subjectColumnWidths = [34, 24, 19, 12, 12, subjectWidth - 101]
  const subjectHeaders = ['Subject', 'Avg. marks', 'Accuracy', 'Correct', 'Incorrect', 'Skipped']
  let subjectCursor = subjectX
  doc.setFillColor(...navy)
  doc.roundedRect(subjectX, tableY, subjectWidth, 4.5, 1, 1, 'F')
  subjectHeaders.forEach((header, index) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(4.6)
    doc.setTextColor(...white)
    textFit(doc, header, subjectCursor + 1.3, tableY + 3, subjectColumnWidths[index] - 2.6)
    subjectCursor += subjectColumnWidths[index]
  })
  const rows = [...subjectRows, ...(totalRow ? [totalRow] : [])]
  const subjectRowHeight = rows.length > 6 ? Math.max(2.6, 15 / rows.length) : 3.6
  rows.forEach((subject, rowIndex) => {
    const y = tableY + 4.5 + rowIndex * subjectRowHeight
    if (subject.subject === 'Total') {
      doc.setFillColor(241, 239, 251)
      doc.rect(subjectX, y, subjectWidth, subjectRowHeight, 'F')
    } else if (rowIndex % 2 === 1) {
      doc.setFillColor(249, 250, 253)
      doc.rect(subjectX, y, subjectWidth, subjectRowHeight, 'F')
    }
    const cells = [
      subject.subject,
      subject.averageMarks === null ? '—' : `${displayNumber(subject.averageMarks)} / ${displayNumber(subject.maximumMarks)}`,
      subject.accuracy === null ? '—' : `${displayNumber(subject.accuracy)}%`,
      String(subject.correct),
      String(subject.incorrect),
      String(subject.unattempted),
    ]
    let x = subjectX
    cells.forEach((cell, index) => {
      doc.setFont('helvetica', subject.subject === 'Total' ? 'bold' : 'normal')
      doc.setFontSize(rows.length > 6 ? 4.1 : 4.6)
      doc.setTextColor(...(subject.subject === 'Total' ? navy : slate))
      textFit(doc, cell, x + 1.3, y + subjectRowHeight * .72, subjectColumnWidths[index] - 2.6)
      x += subjectColumnWidths[index]
    })
  })
  const questionY = Math.max(panelY + 31, tableY + 4.5 + rows.length * subjectRowHeight + 4)

  drawSectionTitle(doc, 'Question-wise Analysis', pageMargin, questionY, width)
  const questionTableY = questionY + 4
  const questionGap = 3
  const questionWidth = (width - questionGap * 2) / 3
  drawQuestionTable(doc, 'Most incorrectly answered', questionAnalysis.mostIncorrect, pageMargin, questionTableY, questionWidth, item => `${displayNumber(item.incorrectPercentage)}%`)
  drawQuestionTable(doc, 'Most skipped', questionAnalysis.mostSkipped, pageMargin + questionWidth + questionGap, questionTableY, questionWidth, item => `${displayNumber(item.skippedPercentage)}%`)
  drawQuestionTable(doc, 'Highest correct rate', questionAnalysis.highestCorrect, pageMargin + (questionWidth + questionGap) * 2, questionTableY, questionWidth, item => `${displayNumber(item.correctPercentage)}%`)

  const studentY = questionTableY + 32
  drawSectionTitle(doc, 'Top 5 Student Performers', pageMargin, studentY, width)
  const studentTableY = studentY + 4
  const studentColumns = [9, 41, 34, 42, 24, 42]
  const studentHeaders = ['Rank', 'Student name', 'Student ID', 'Marks', 'Percent', 'Accuracy']
  doc.setFillColor(...navy)
  doc.roundedRect(pageMargin, studentTableY, width, 4.5, 1, 1, 'F')
  let studentX = pageMargin
  studentHeaders.forEach((header, index) => {
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(5)
    doc.setTextColor(...white)
    textFit(doc, header, studentX + 1.5, studentTableY + 3, studentColumns[index] - 3)
    studentX += studentColumns[index]
  })
  const topStudents = report.topStudents || []
  const studentRows = topStudents.length ? topStudents : [{
    rank: 0,
    name: 'No appeared students',
    studentId: '—',
    marks: 0,
    maximumMarks: 0,
    percentage: 0,
    accuracy: 0,
  }]
  const studentRowHeight = 3.8
  studentRows.forEach((student, rowIndex) => {
    const y = studentTableY + 4.5 + rowIndex * studentRowHeight
    if (rowIndex % 2 === 1) {
      doc.setFillColor(249, 250, 253)
      doc.rect(pageMargin, y, width, studentRowHeight, 'F')
    }
    const cells = student.rank
      ? [String(student.rank), student.name, student.studentId, `${displayNumber(student.marks)} / ${displayNumber(student.maximumMarks)}`, `${displayNumber(student.percentage)}%`, `${displayNumber(student.accuracy)}%`]
      : ['', student.name, '', '', '', '']
    let x = pageMargin
    cells.forEach((cell, index) => {
      doc.setFont('helvetica', index === 0 || index === 1 ? 'bold' : 'normal')
      doc.setFontSize(5.2)
      doc.setTextColor(...(index === 0 ? purple : slate))
      textFit(doc, cell, x + 1.5, y + 2.6, studentColumns[index] - 3)
      x += studentColumns[index]
    })
  })

  const insightY = studentTableY + 4.5 + studentRows.length * studentRowHeight + 5
  drawSectionTitle(doc, 'Teacher Insights', pageMargin, insightY, width)
  const insights = report.insights?.length ? report.insights : ['No additional performance insights are available.']
  const insightStartY = insightY + 5
  insights.slice(0, 4).forEach((insight, index) => {
    const col = index % 2
    const row = Math.floor(index / 2)
    const x = pageMargin + col * (width / 2)
    const y = insightStartY + row * 4.2
    doc.setFillColor(...purple)
    doc.circle(x + 1.2, y - 1.1, .6, 'F')
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(5.1)
    doc.setTextColor(...slate)
    textFit(doc, insight, x + 4, y, width / 2 - 7)
  })

  const footerY = pageHeight - 8
  doc.setDrawColor(...purple)
  doc.setLineWidth(.5)
  doc.line(pageMargin, footerY - 4, pageWidth - pageMargin, footerY - 4)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(6)
  doc.setTextColor(...purple)
  doc.text('CETNova', pageMargin, footerY)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(...slate)
  doc.text('Smarter Assessments. Brighter Future.', pageMargin + 19, footerY)
  doc.text('Confidential - For Academic Use Only', pageWidth - pageMargin, footerY, { align: 'right' })
  doc.setFontSize(4.8)
  doc.text('Report generated by CETNova', pageWidth / 2, footerY - 1, { align: 'center' })

  if (doc.getNumberOfPages() !== 1) throw new Error('The performance report must fit on one A4 page.')
  return doc
}

export async function downloadTeacherExamReportPdf(report: TeacherExamReport) {
  const logoResponse = await fetch(`${import.meta.env?.BASE_URL || '/'}logo.png`)
  if (!logoResponse.ok) throw new Error('CETNova logo could not be loaded for the report.')
  const logoBytes = new Uint8Array(await logoResponse.arrayBuffer())
  const doc = createTeacherExamReportPdf(report, logoBytes)
  doc.save(`CETNova_Teacher_Report_${safeName(report.exam!.name)}.pdf`)
}
