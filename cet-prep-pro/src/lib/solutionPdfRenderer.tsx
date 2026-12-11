import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import html2canvas from 'html2canvas'
import type { jsPDF } from 'jspdf'
import SolutionPdfDocument from '../components/SolutionPdfDocument'
import '../solutionPdf.css'
import type { Question, TestResult } from './api'

export interface SolutionPdfInput {
  testName: string
  candidateName: string
  rollNumber: string
  result: TestResult
  questions: Question[]
}

export interface SolutionPdfEntry {
  question: Question
  questionNumber: number
  selected: number | null
  correct: boolean
  unattempted: boolean
  awarded: number
  deducted: number
  imageData?: string
}

const getAnswer = (answer: unknown): number | null => {
  if (answer === undefined || answer === null || answer === '') return null
  const parsed = Number(answer)
  return Number.isInteger(parsed) ? parsed : null
}

const blobToPng = async (blob: Blob, maxDimension = 1600): Promise<string> => {
  if (!blob.type.startsWith('image/')) throw new Error('The question image URL did not return an image.')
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
    if (!context) throw new Error('Question image could not be prepared for the PDF.')
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

const getImageData = async (url: string): Promise<string> => {
  if (url.startsWith('data:image/')) {
    return blobToPng(await (await fetch(url)).blob())
  }
  const imageUrl = new URL(url, window.location.href)
  if (!['http:', 'https:'].includes(imageUrl.protocol)) {
    throw new Error('The question image uses an unsupported URL.')
  }
  const response = await fetch(imageUrl.toString(), { credentials: 'omit' })
  if (!response.ok) throw new Error(`Question image could not be loaded (${response.status}).`)
  return blobToPng(await response.blob())
}

const buildEntries = (input: SolutionPdfInput): SolutionPdfEntry[] => {
  const answers = input.result.answers || {}
  const hasNegativeMarking = /jee|neet/i.test(input.testName)

  return input.questions.map((question, index) => {
    const selected = getAnswer(answers[question._id])
    const correct = selected !== null && selected === Number(question.correctIndex)
    const marks = Number(question.marks) || 2
    let awarded = 0
    let deducted = 0

    if (correct) {
      awarded = marks
    } else if (selected !== null && hasNegativeMarking) {
      deducted = Number(question.negativeMarks) || 0
    }

    return {
      question,
      questionNumber: index + 1,
      selected,
      correct,
      unattempted: selected === null,
      awarded,
      deducted,
    }
  })
}

export async function appendSolutionsToPdf(doc: jsPDF, input: SolutionPdfInput): Promise<void> {
  if (!input.questions.length) throw new Error('No questions are available for this test result.')
  if (input.questions.some(question => !Array.isArray(question.options) || !question.options.length
    || !Number.isInteger(Number(question.correctIndex))
    || Number(question.correctIndex) < 0
    || Number(question.correctIndex) >= question.options.length)) {
    throw new Error('A question is missing its answer options or verified answer key. The PDF was not generated.')
  }

  const imageCache = new Map<string, string>()
  const entries = await Promise.all(input.questions.map(async (question, index) => {
    if (!question.imageUrl) return null
    let imageData = imageCache.get(question.imageUrl)
    if (!imageData) {
      try {
        imageData = await getImageData(question.imageUrl)
      } catch (error) {
        throw new Error(`Q${index + 1}: ${error instanceof Error ? error.message : 'Question image could not be loaded.'}`)
      }
      imageCache.set(question.imageUrl, imageData)
    }
    return { question, index, imageData }
  }))
  const entryByQuestionId = new Map(entries.filter(Boolean).map(entry => [entry!.question._id, entry!.imageData]))
  const preparedEntries = buildEntries(input).map(entry => ({
    ...entry,
    imageData: entryByQuestionId.get(entry.question._id),
  }))

  const container = document.createElement('div')
  container.className = 'solution-pdf-renderer'
  container.setAttribute('aria-hidden', 'true')
  container.style.position = 'fixed'
  container.style.left = '0'
  container.style.top = '0'
  container.style.zIndex = '-1'
  container.style.pointerEvents = 'none'
  container.style.width = '794px'
  container.style.background = '#fff'
  document.body.appendChild(container)
  const root = createRoot(container)

  try {
    await document.fonts.ready
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const marginX = 15
    const marginTop = 24
    const marginBottom = 20
    const contentWidth = pageWidth - marginX * 2
    const contentHeight = pageHeight - marginTop - marginBottom

    for (const [index, entry] of preparedEntries.entries()) {
      if (index > 0) doc.addPage()

      flushSync(() => root.render(
        <SolutionPdfDocument
          input={input}
          entries={[entry]}
          includeHeader={index === 0}
        />,
      ))

      const images = Array.from(container.querySelectorAll('img'))
      await Promise.all(images.map(async (image, imageIndex) => {
        try {
          const source = image.currentSrc || image.src
          if (!source) throw new Error('Question image has no source.')
          image.src = await getImageData(source)
          await image.decode()
        } catch (error) {
          const questionNumber = image.closest<HTMLElement>('[data-question-number]')?.dataset.questionNumber
          throw new Error(`Q${questionNumber || entry.questionNumber || imageIndex + 1}: ${error instanceof Error ? error.message : 'Question image could not be prepared.'}`)
        }
      }))

      const maxWidth = container.clientWidth - 56
      container.querySelectorAll<HTMLElement>('.katex-display .katex').forEach(equation => {
        const width = equation.getBoundingClientRect().width
        if (width > maxWidth) {
          const scale = Math.max(0.65, maxWidth / width)
          equation.style.fontSize = `${scale * 100}%`
        }
      })
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

      const renderedPage = await html2canvas(container, {
        backgroundColor: '#ffffff',
        scale: 2,
        scrollX: 0,
        scrollY: 0,
        useCORS: false,
        windowWidth: 794,
      })
      const pixelsPerMillimeter = renderedPage.width / contentWidth
      const pageSliceHeight = contentHeight * pixelsPerMillimeter

      for (let sourceY = 0, sliceIndex = 0; sourceY < renderedPage.height; sliceIndex += 1) {
        if (sliceIndex > 0) doc.addPage()

        const sliceHeight = Math.min(pageSliceHeight, renderedPage.height - sourceY)
        const pageSlice = document.createElement('canvas')
        pageSlice.width = renderedPage.width
        pageSlice.height = Math.ceil(sliceHeight)
        const context = pageSlice.getContext('2d')
        if (!context) throw new Error(`Q${entry.questionNumber}: PDF page could not be prepared.`)
        context.drawImage(
          renderedPage,
          0,
          sourceY,
          renderedPage.width,
          sliceHeight,
          0,
          0,
          pageSlice.width,
          pageSlice.height,
        )
        doc.addImage(
          pageSlice.toDataURL('image/png'),
          'PNG',
          marginX,
          marginTop,
          contentWidth,
          sliceHeight / pixelsPerMillimeter,
        )
        sourceY += sliceHeight
      }
    }
  } finally {
    root.unmount()
    container.remove()
  }
}
