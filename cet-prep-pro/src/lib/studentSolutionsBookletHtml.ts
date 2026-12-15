import katex from 'katex'
import type { AuthUser, Question, TestResult } from './api'
import { getQuestionReviewData } from './examResultReview'

const number = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const escapeHtml = (value: unknown) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;')

const mathDelimiterPattern = /\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g

const normalizeBookletText = (value: unknown) => {
  const decodeEntity = (entity: string) => {
    const namedEntities: Record<string, string> = {
      '&amp;': '&',
      '&lt;': '<',
      '&gt;': '>',
      '&quot;': '"',
      '&apos;': "'",
      '&#39;': "'",
      '&nbsp;': ' ',
    }
    const named = namedEntities[entity.toLowerCase()]
    if (named !== undefined) return named
    const codePoint = entity.toLowerCase().startsWith('&#x')
      ? Number.parseInt(entity.slice(3, -1), 16)
      : Number.parseInt(entity.slice(2, -1), 10)
    return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : entity
  }

  let text = String(value ?? '')
  for (let pass = 0; pass < 3; pass += 1) {
    text = text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#\d+|#x[\da-f]+);/gi, decodeEntity)
  }
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<\/?(?:p|div|span|b|strong|i|em|u|s|sub|sup|ul|ol|li|blockquote|h[1-6]|table|thead|tbody|tfoot|tr|th|td|hr)\b[^>]*>/gi, '')
}

const renderTextWithMath = (value: unknown, solution = false) => {
  const text = normalizeBookletText(value)
  let html = ''
  let lastIndex = 0

  for (const match of text.matchAll(mathDelimiterPattern)) {
    const start = match.index ?? 0
    html += escapeHtml(text.slice(lastIndex, start)).replace(/\r?\n/g, '<br>')

    const lineStart = text.lastIndexOf('\n', start - 1) + 1
    const lineEnd = text.indexOf('\n', start + match[0].length)
    const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd)
    const surroundingText = line.replace(match[0], '').trim()
    const latex = match[1] ?? match[2] ?? match[3] ?? match[4] ?? ''
    const displayMode = match[1] !== undefined
      || match[2] !== undefined
      || (solution && (!surroundingText || latex.length > 32))
    try {
      const normalizedLatex = /\\begin\{/.test(latex) ? latex : latex.replace(/&/g, '\\quad ')
      const renderedMath = katex.renderToString(normalizedLatex, {
        displayMode,
        output: 'mathml',
        strict: false,
        throwOnError: true,
        trust: false,
      })
      html += displayMode ? `<div class="math-display">${renderedMath}</div>` : renderedMath
    } catch {
      html += escapeHtml(match[0])
    }

    lastIndex = start + match[0].length
  }

  return `${html}${escapeHtml(text.slice(lastIndex)).replace(/\r?\n/g, '<br>')}`
}

const safeFileName = (value: string) => value
  .normalize('NFKD')
  .replace(/[^\w.-]+/g, '_')
  .replace(/^_+|_+$/g, '')
  .slice(0, 48) || 'Test'

const formatDate = (value?: string | null) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleDateString('en-IN', { dateStyle: 'medium' })
  : 'Not recorded'

const formatDuration = (value: number) => value > 0
  ? `${Math.floor(value / 60)} min ${Math.floor(value % 60)} sec`
  : 'Not recorded'

const optionLetter = (index: number) => String.fromCharCode(65 + index)

type BookletQuestion = {
  q: Question
  originalIndex: number
  userAns: number | null
  isCorrect: boolean
  isIncorrect: boolean
  isUnanswered: boolean
}

const getBookletQuestions = (questions: Question[], answers: Record<string, number>) => {
  const review = getQuestionReviewData(questions, answers, 'all')
  return review.filteredQuestions.map(item => {
    const userAns = item.userAns !== null
      && Number.isInteger(item.userAns)
      && item.userAns >= 0
      && item.userAns < item.q.options.length
      ? item.userAns
      : null
    const isUnanswered = userAns === null
    const isCorrect = !isUnanswered && userAns === Number(item.q.correctIndex)
    return {
      q: item.q,
      originalIndex: item.originalIndex,
      userAns,
      isCorrect,
      isIncorrect: !isUnanswered && !isCorrect,
      isUnanswered,
    }
  })
}

const validateQuestions = (questions: Question[]) => {
  if (!questions.length) throw new Error('No questions are available for this test result.')
  if (questions.some(question => !Array.isArray(question.options) || !question.options.length
    || !Number.isInteger(Number(question.correctIndex))
    || Number(question.correctIndex) < 0
    || Number(question.correctIndex) >= question.options.length)) {
    throw new Error('A question is missing its answer options or verified answer key. The booklet was not generated.')
  }
}

export function createStudentSolutionsBookletHtml(
  result: TestResult,
  student: AuthUser | null,
  questions: Question[],
  generatedAt = new Date(),
) {
  validateQuestions(questions)

  const reviewedQuestions = getBookletQuestions(questions, result.answers || {})
  const calculated = reviewedQuestions.reduce((counts, item) => {
    if (item.isCorrect) counts.correct += 1
    else if (item.isIncorrect) counts.incorrect += 1
    else counts.unattempted += 1
    return counts
  }, { correct: 0, incorrect: 0, unattempted: 0 })
  const correct = number(result.correct ?? calculated.correct)
  const wrong = number(result.incorrect ?? calculated.incorrect)
  const skipped = number(result.unanswered ?? calculated.unattempted)
  const attempted = correct + wrong
  const percentile = number(result.percentile) > 0 ? number(result.percentile).toFixed(2) : 'Not recorded'
  const totalMarks = number(result.totalMarks)
  const marks = number(result.score)
  const generatedQuestions = new Map<string, BookletQuestion[]>()

  reviewedQuestions.forEach(question => {
    const subject = question.q.subject?.trim() || 'General'
    const group = generatedQuestions.get(subject) || []
    group.push(question)
    generatedQuestions.set(subject, group)
  })

  const renderQuestion = (item: BookletQuestion) => {
    const { q, originalIndex, userAns, isCorrect, isUnanswered } = item
    const correctIndex = Number(q.correctIndex)
    const status = isUnanswered
      ? '<span class="tag skip">– Skipped</span>'
      : isCorrect
        ? '<span class="tag ok">✓ Correct</span>'
        : '<span class="tag bad">✗ Wrong</span>'
    const longOptions = q.options.some(option => option.length > 22)
    const options = q.options.map((option, index) => {
      const isCorrectOption = index === correctIndex
      const isUserOption = userAns !== null && index === userAns
      const className = isCorrectOption ? 'correct' : isUserOption ? 'wrong' : ''
      const marker = isCorrectOption && isUserOption
        ? '<span class="mark">✓ yours</span>'
        : isCorrectOption
          ? '<span class="mark">✓ answer</span>'
          : isUserOption
            ? '<span class="mark">✗ yours</span>'
            : ''
      return `<li class="${className}">
        <span class="option-key">(${optionLetter(index)})</span>
        <span>${renderTextWithMath(option)}</span>${marker}
      </li>`
    }).join('')
    const image = q.imageUrl
      ? `<img class="question-image" src="${escapeHtml(q.imageUrl)}" alt="${escapeHtml(q.imageAltText || 'Question illustration')}" loading="lazy">`
      : ''
    const solution = q.solution
      ? `            <div class="solution"><b>Solution:</b> ${renderTextWithMath(q.solution, true)}</div>`
      : ''
    const questionStatusClass = isUnanswered ? 'skipped' : isCorrect ? 'is-correct' : 'is-incorrect'
    const yourAnswer = userAns === null ? '–' : optionLetter(userAns)
    const correctAnswer = optionLetter(correctIndex)
    return `<article class="question ${questionStatusClass}" data-question-number="${originalIndex + 1}">
      <div class="question-heading">
        <span class="question-number">Q${originalIndex + 1}.</span>
        <span class="question-text">${renderTextWithMath(q.text)}</span>
        ${status}
      </div>
      ${image}
      <ul class="options${longOptions ? ' options-long' : ''}">${options}</ul>
      <div class="answer-line">Your answer: <b class="${isCorrect ? 'answer-correct' : isUnanswered ? 'answer-skipped' : 'answer-wrong'}">${yourAnswer}</b>
        &nbsp; Correct: <b class="answer-correct">${correctAnswer}</b>
      </div>
      ${solution}
    </article>`
  }

  const questionMarkup = [...generatedQuestions.entries()].map(([subject, items]) => {
    const firstQuestionNumber = items[0].originalIndex + 1
    const lastQuestionNumber = items[items.length - 1].originalIndex + 1
    return `<h2 class="subject">${escapeHtml(subject)} <span>Questions ${firstQuestionNumber}–${lastQuestionNumber}</span></h2>
      ${items.map(renderQuestion).join('')}`
  }).join('')

  const answerKey = reviewedQuestions.map(item => {
    const answerClass = item.isUnanswered ? 'skipped-key' : item.isCorrect ? 'correct-key' : 'wrong-key'
    return `<span class="${answerClass}">${item.originalIndex + 1}–${optionLetter(Number(item.q.correctIndex))}</span>`
  }).join('')

  const testName = result.testName || 'Mock Test'
  const candidateName = student?.name?.trim() || 'Student'
  const studentId = student?.mhcetId || 'Not recorded'
  const timeTaken = formatDuration(number(result.duration))
  const date = formatDate(result.attemptedAt)
  const questionType = result.subject || student?.examType || 'Mock Test'
  const stats = [
    { label: 'Marks', value: `${number(marks)} / ${number(totalMarks)}`, highlight: true },
    { label: 'Percentile', value: percentile, highlight: true },
    { label: 'Questions', value: String(questions.length), highlight: false },
    { label: 'Attempted', value: String(attempted), highlight: false },
    { label: 'Correct', value: String(correct), highlight: false },
    { label: 'Wrong', value: String(wrong), highlight: false },
    { label: 'Skipped', value: String(skipped), highlight: false },
  ].map(item => `<div${item.highlight ? ' class="highlight"' : ''}>${escapeHtml(item.label)}<b>${escapeHtml(item.value)}</b></div>`).join('')

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(testName)} – Review Booklet | CET NOVA</title>
  <style>
    :root {
      color-scheme: light;
      --ink: #1b1f24;
      --muted: #5b6470;
      --line: #cfd5dc;
      --paper: #fff;
      --bg: #eef1f4;
      --accent: #17406b;
      --ok: #14673a;
      --bad: #a3262a;
      --okbg: #e6f3ec;
      --badbg: #fbe9ea;
      --font: "Segoe UI", Arial, sans-serif;
      --serif: Georgia, serif;
      --fs: 9.5pt;
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--ink); font-family: var(--font); }
    .toolbar { position: sticky; top: 0; z-index: 5; display: flex; flex-wrap: wrap; align-items: center; gap: 10px 22px; padding: 10px 18px; background: var(--accent); color: #fff; }
    .toolbar h1 { margin: 0 auto 0 0; font-size: 15px; font-weight: 600; }
    .toolbar label { display: flex; align-items: center; gap: 6px; cursor: pointer; font-size: 13px; }
    .toolbar select { padding: 3px 6px; border: 0; border-radius: 4px; font: inherit; font-size: 13px; }
    .toolbar button { padding: 8px 16px; border: 0; border-radius: 6px; background: #fff; color: var(--accent); cursor: pointer; font: inherit; font-size: 14px; font-weight: 600; }
    .toolbar button:focus-visible, .toolbar input:focus-visible, .toolbar select:focus-visible { outline: 3px solid #ffd45c; outline-offset: 2px; }
    .hint { width: 100%; color: #d6e3f1; font-size: 12px; }
    .sheet { max-width: 210mm; margin: 18px auto; padding: 12mm; background: var(--paper); box-shadow: 0 1px 6px #00000026; font-size: var(--fs); line-height: 1.4; }
    .cover { display: grid; grid-template-columns: 1fr auto; gap: 4px 20px; margin-bottom: 6px; padding-bottom: 6px; border-bottom: 2px solid var(--ink); }
    .cover h2 { margin: 0; font-family: var(--serif); font-size: 16pt; letter-spacing: -.01em; }
    .cover-sub { color: var(--muted); font-size: 9pt; }
    .candidate { text-align: right; font-size: 9pt; }
    .stats { display: flex; flex-wrap: wrap; margin-bottom: 8px; border: 1px solid var(--ink); }
    .stats div { flex: 1 1 85px; padding: 3px 8px; border-right: 1px solid var(--line); font-size: 8.5pt; }
    .stats b { display: block; font-size: 13pt; }
    .stats .highlight { background: #eef3f8; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .legend { margin-bottom: 8px; color: var(--muted); font-size: 8pt; }
    .questions { columns: 2; column-gap: 8mm; column-rule: 1px solid var(--line); }
    .subject { column-span: all; margin: 8px 0 6px; padding: 2px 8px; background: var(--ink); color: #fff; font-size: 10pt; font-weight: 600; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .subject span { float: right; font-size: 8pt; font-weight: 400; }
    .question { break-inside: avoid; page-break-inside: avoid; margin: 0 0 8px; padding-bottom: 6px; border-bottom: 1px dotted var(--line); }
    .question-heading { display: flex; align-items: flex-start; gap: 6px; }
    .question-number { min-width: 2.1em; font-weight: 700; }
    .question-text { flex: 1; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
    .math-display { display: block; max-width: 100%; margin: 4px 0; overflow-x: auto; text-align: center; }
    .tag { align-self: flex-start; margin-top: 2px; padding: 0 4px; border: 1px solid currentColor; border-radius: 3px; font-size: 7.5pt; font-weight: 700; white-space: nowrap; }
    .tag.ok { color: var(--ok); }
    .tag.bad { color: var(--bad); }
    .tag.skip { color: var(--muted); }
    .question-image { display: block; max-width: min(100%, 480px); max-height: 250px; margin: 6px auto; object-fit: contain; }
    .options { display: grid; grid-template-columns: 1fr 1fr; gap: 1px 8px; margin: 3px 0 0 2.1em; padding: 0; list-style: none; }
    .options-long { grid-template-columns: 1fr; }
    .options li { display: flex; gap: 4px; padding: 0 3px; border-radius: 2px; overflow-wrap: anywhere; }
    .options li > span:not(.option-key) { min-width: 0; }
    .options li.correct { background: var(--okbg); box-shadow: inset 2px 0 var(--ok); font-weight: 700; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .options li.wrong { background: var(--badbg); box-shadow: inset 2px 0 var(--bad); text-decoration: line-through; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .option-key { flex: 0 0 auto; font-weight: 600; }
    .mark { margin-left: auto; font-size: 8pt; white-space: nowrap; }
    .answer-line { margin: 3px 0 0 2.1em; font-size: 8.5pt; }
    .answer-correct { color: var(--ok); }
    .answer-wrong { color: var(--bad); }
    .answer-skipped { color: var(--muted); }
    .solution { min-width: 0; margin: 2px 0 0 2.1em; padding-left: 6px; border-left: 2px solid var(--line); color: #333; font-size: 8.5pt; white-space: pre-wrap; overflow-wrap: anywhere; }
    .hide-solutions .solution { display: none; }
    .attempted-only .question.skipped { display: none; }
    .answer-key { column-span: all; margin-top: 6px; padding-top: 4px; border-top: 2px solid var(--ink); break-inside: avoid; }
    .answer-key h3 { margin: 0 0 4px; font-size: 10pt; }
    .key-grid { display: grid; grid-template-columns: repeat(10, 1fr); gap: 2px; font-size: 8pt; }
    .key-grid span { padding: 1px 3px; border: 1px solid var(--line); text-align: center; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .key-grid .correct-key { background: var(--okbg); }
    .key-grid .wrong-key { background: var(--badbg); }
    .footer { margin-top: 8px; color: var(--muted); font-size: 8pt; text-align: center; }
    @media (max-width: 700px) {
      .toolbar { position: static; gap: 10px 14px; padding: 12px; }
      .toolbar h1 { width: 100%; }
      .sheet { margin: 0; padding: 10px; }
      .cover { grid-template-columns: 1fr; }
      .candidate { text-align: left; }
      .questions { columns: 1; }
      .key-grid { grid-template-columns: repeat(5, 1fr); }
    }
    @page { size: A4; margin: 9mm 9mm 11mm; }
    @media print {
      body { background: #fff; }
      .toolbar { display: none; }
      .sheet { max-width: none; margin: 0; padding: 0; box-shadow: none; }
      .questions { columns: auto !important; column-count: auto !important; column-width: auto !important; column-gap: normal; column-rule: none; }
      .subject { column-span: none; break-after: avoid; page-break-after: avoid; }
      .answer-key { column-span: none; }
      .question { break-inside: auto; page-break-inside: auto; }
      .math-display { overflow: visible; }
      .question-image { max-height: 180px; }
      .footer { display: none; }
    }
  </style>
</head>
<body>
  <nav class="toolbar" aria-label="Booklet options">
    <h1>Review booklet</h1>
    <label><input type="checkbox" id="option-attempted"> Attempted questions only</label>
    <label><input type="checkbox" id="option-solutions" checked> Include solutions</label>
    <label for="option-size">Text size
      <select id="option-size">
        <option value="8.5pt">Small (fewest pages)</option>
        <option value="9.5pt" selected>Normal</option>
        <option value="11pt">Large</option>
      </select>
    </label>
    <button id="print-booklet" type="button">Print Booklet</button>
  </nav>
  <main class="sheet" id="sheet">
    <header class="cover">
      <div>
        <h2>${escapeHtml(testName)} – Review booklet</h2>
        <div class="cover-sub">${escapeHtml(questionType)} &nbsp;|&nbsp; ${escapeHtml(date)} &nbsp;|&nbsp; Time taken ${escapeHtml(timeTaken)}</div>
      </div>
      <div class="candidate"><b>${escapeHtml(candidateName)}</b><br>Roll no. ${escapeHtml(studentId)}</div>
    </header>
    <section class="stats" aria-label="Test performance">
      ${stats}
    </section>
    <div class="legend">✓ correct &nbsp; ✗ wrong &nbsp; – not attempted. Highlighted option = correct answer; struck-through option = your answer.</div>
    <section class="questions" id="questions">
      ${questionMarkup}
      <section class="answer-key">
        <h3>Quick answer key</h3>
        <div class="key-grid">${answerKey}</div>
      </section>
    </section>
    <footer class="footer">CET NOVA · Student review booklet · Generated ${escapeHtml(formatDate(generatedAt.toISOString()))}</footer>
  </main>
  <script>
    const sheet = document.getElementById('sheet');
    document.getElementById('option-attempted').addEventListener('change', event => {
      sheet.classList.toggle('attempted-only', event.target.checked);
    });
    document.getElementById('option-solutions').addEventListener('change', event => {
      sheet.classList.toggle('hide-solutions', !event.target.checked);
    });
    document.getElementById('option-size').addEventListener('change', event => {
      document.documentElement.style.setProperty('--fs', event.target.value);
    });
    const printButton = document.getElementById('print-booklet');
    printButton.addEventListener('click', async () => {
      const label = printButton.textContent;
      printButton.disabled = true;
      try {
        await document.fonts.ready;
        const images = Array.from(document.images);
        for (const [index, image] of images.entries()) {
          image.loading = 'eager';
          await image.decode();
          printButton.textContent = images.length ? 'Preparing images ' + (index + 1) + '/' + images.length + '…' : 'Preparing print…';
        }
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        printButton.textContent = 'Opening print dialog…';
        window.print();
      } catch (error) {
        console.error('Unable to prepare the booklet for printing.', error);
        window.alert('The booklet could not be prepared for printing. Reload the HTML and try again.');
      } finally {
        printButton.disabled = false;
        printButton.textContent = label;
      }
    });
  </script>
</body>
</html>`
}

const blobToDataUrl = async (blob: Blob) => {
  if (!blob.type.startsWith('image/')) throw new Error('A question image URL did not return an image.')
  const image = new Image()
  const objectUrl = URL.createObjectURL(blob)
  try {
    image.src = objectUrl
    await image.decode()
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Question image could not be prepared for the booklet.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.82)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

const embedQuestionImages = async (questions: Question[]) => {
  const imageCache = new Map<string, Promise<string>>()
  return await Promise.all(questions.map(async (question, index) => {
    const sourceUrl = question.imageUrl
    if (!sourceUrl) return question
    let imageData = imageCache.get(sourceUrl)
    if (!imageData) {
      imageData = (async () => {
        if (sourceUrl.startsWith('data:image/')) {
          return await blobToDataUrl(await (await fetch(sourceUrl)).blob())
        }
        const imageUrl = new URL(sourceUrl, window.location.href)
        if (!['http:', 'https:'].includes(imageUrl.protocol)) {
          throw new Error('The image uses an unsupported URL.')
        }
        const response = await fetch(imageUrl.toString(), { credentials: 'omit' })
        if (!response.ok) throw new Error(`Image could not be loaded (${response.status}).`)
        return await blobToDataUrl(await response.blob())
      })()
      imageCache.set(sourceUrl, imageData)
    }
    try {
      return { ...question, imageUrl: await imageData }
    } catch (error) {
      throw new Error(`Q${index + 1}: ${error instanceof Error ? error.message : 'Question image could not be embedded.'}`)
    }
  }))
}

export async function downloadStudentSolutionsBookletHtml(
  result: TestResult,
  student: AuthUser | null,
  questions: Question[],
) {
  validateQuestions(questions)
  const questionsWithEmbeddedImages = await embedQuestionImages(questions)
  const html = createStudentSolutionsBookletHtml(result, student, questionsWithEmbeddedImages)
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `CET_NOVA_Review_Booklet_${safeFileName(result.testName || 'Mock_Test')}_${safeFileName(student?.name || 'Student')}.html`
  link.style.display = 'none'
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
