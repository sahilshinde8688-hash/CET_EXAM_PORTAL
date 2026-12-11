import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import type { SolutionPdfInput } from './solutionPdfRenderer'
import { appendSolutionsToPdf } from './solutionPdfRenderer'

const navy: [number, number, number] = [15, 39, 77]
const slate: [number, number, number] = [71, 85, 105]
const line: [number, number, number] = [226, 232, 240]
const baseUrl = import.meta.env.BASE_URL || '/'
const safeName = (value: string) =>
  value.normalize('NFKD').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'Test'
const dateText = (value?: string) => {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Not available'
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}
const blobToPng = async (blob: Blob, maxDimension = 700): Promise<string> => {
  if (!blob.type.startsWith('image/')) throw new Error('CETNova logo is not a valid image.')
  const image = new Image()
  const objectUrl = URL.createObjectURL(blob)
  try {
    image.src = objectUrl
    await image.decode()
    const scale = Math.min(1, maxDimension / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('CETNova logo could not be prepared for the booklet.')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

export async function downloadSolutionsBookletPdf(input: SolutionPdfInput & { testId: string }) {
  if (!input.questions.length) throw new Error('No questions are available for this test result.')

  const logoResponse = await fetch(`${baseUrl}logo.png`)
  if (!logoResponse.ok) throw new Error('CETNova logo could not be loaded for the booklet.')
  const logoData = await blobToPng(await logoResponse.blob())
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true })
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const margin = 15
  const contentWidth = pageWidth - margin * 2
  const subjects = [...new Set(input.questions.map(question => question.subject).filter(Boolean))]
  const subjectLabel = subjects.length ? subjects.join(', ') : input.result.subject || 'Not available'
  const examType = /jee/i.test(input.testName)
    ? 'JEE'
    : /neet/i.test(input.testName)
      ? 'NEET'
      : /cet/i.test(input.testName)
        ? 'MHT-CET'
        : 'Mock examination'

  doc.setFillColor(239, 246, 255)
  doc.rect(0, 0, pageWidth, 19, 'F')
  doc.addImage(logoData, 'PNG', pageWidth / 2 - 32, 24, 64, 40)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(22)
  doc.setTextColor(...navy)
  doc.text('Complete Solution Booklet', pageWidth / 2, 78, { align: 'center' })
  doc.setDrawColor(37, 99, 235)
  doc.setLineWidth(0.8)
  doc.line(margin + 30, 84, pageWidth - margin - 30, 84)
  doc.setFont('helvetica', 'normal')
  doc.setFontSize(13)
  doc.setTextColor(37, 99, 235)
  doc.text(doc.splitTextToSize(input.testName, contentWidth - 16), pageWidth / 2, 95, { align: 'center' })
  doc.setFontSize(9)
  doc.setTextColor(...slate)
  doc.text('Student answer review · Verified answer key · Official result data', pageWidth / 2, 103, { align: 'center' })

  autoTable(doc, {
    startY: 112,
    margin: { left: margin + 10, right: margin + 10 },
    theme: 'grid',
    body: [
      ['Test ID', input.testId || 'Not available'],
      ['Student', input.candidateName || 'Student'],
      ['Roll number', input.rollNumber || 'Not available'],
      ['Subject', subjectLabel],
      ['Examination type', examType],
      ['Submitted', dateText(input.result.attemptedAt)],
      ['Total questions', String(input.questions.length)],
      ['Correct / Incorrect / Unattempted', `${Number(input.result.correct) || 0} / ${Number(input.result.incorrect) || 0} / ${Number(input.result.unanswered) || 0}`],
      ['Final score', `${Number(input.result.score) || 0} / ${Number(input.result.totalMarks) || 0}`],
    ],
    styles: { font: 'helvetica', fontSize: 10, cellPadding: 4, textColor: slate, lineColor: line },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 63, textColor: navy }, 1: { cellWidth: 'auto' } },
    alternateRowStyles: { fillColor: [255, 255, 255] },
  })

  doc.addPage()
  await appendSolutionsToPdf(doc, input)

  const pageCount = doc.getNumberOfPages()
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page)
    if (page > 1) {
      doc.setFillColor(239, 246, 255)
      doc.rect(0, 0, pageWidth, 19, 'F')
      doc.addImage(logoData, 'PNG', margin, 2, 24, 15)
      doc.setFont('helvetica', 'bold')
      doc.setFontSize(9)
      doc.setTextColor(...navy)
      doc.text(doc.splitTextToSize(input.testName, pageWidth - margin * 2 - 34).slice(0, 1), pageWidth - margin, 11, { align: 'right' })
    }
    doc.setDrawColor(...line)
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(...slate)
    doc.text(`CET NOVA · ${input.testName}`, margin, pageHeight - 7)
    doc.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 7, { align: 'right' })
  }

  doc.save(`CETNova_Solutions_Booklet_${safeName(input.testName)}_${safeName(input.candidateName)}.pdf`)
}
