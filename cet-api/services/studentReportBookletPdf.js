const PDFDocument = require('pdfkit')

const mathText = {
  '≤': '<=',
  '≥': '>=',
  '≠': '!=',
  '≈': '~=',
  '√': 'sqrt ',
  '∛': 'cbrt ',
  '∑': 'sum ',
  '∏': 'product ',
  '∫': 'integral ',
  '∞': 'infinity',
  'π': 'pi',
  'θ': 'theta',
  'Θ': 'Theta',
  'α': 'alpha',
  'β': 'beta',
  'γ': 'gamma',
  'δ': 'delta',
  'λ': 'lambda',
  'μ': 'mu',
  'σ': 'sigma',
  'ω': 'omega',
  '²': '^2',
  '³': '^3',
  '⁴': '^4',
  '⁵': '^5',
  '₀': '_0',
  '₁': '_1',
  '₂': '_2',
  '₃': '_3',
  '₄': '_4',
  '₅': '_5',
}

const latexSymbols = {
  alpha: 'alpha',
  beta: 'beta',
  gamma: 'gamma',
  delta: 'delta',
  epsilon: 'epsilon',
  theta: 'theta',
  lambda: 'lambda',
  mu: 'mu',
  pi: 'pi',
  rho: 'rho',
  sigma: 'sigma',
  phi: 'phi',
  omega: 'omega',
  Gamma: 'Gamma',
  Delta: 'Delta',
  Theta: 'Theta',
  Lambda: 'Lambda',
  Pi: 'Pi',
  Sigma: 'Sigma',
  Phi: 'Phi',
  Omega: 'Omega',
  times: ' x ',
  cdot: ' * ',
  div: ' / ',
  pm: ' +/- ',
  mp: ' -/+ ',
  le: '<=',
  leq: '<=',
  ge: '>=',
  geq: '>=',
  neq: '!=',
  ne: '!=',
  approx: '~=',
  equiv: '==',
  infty: 'infinity',
  sum: 'sum',
  prod: 'product',
  int: 'integral',
  partial: 'partial',
  nabla: 'nabla',
  to: ' -> ',
  rightarrow: ' -> ',
  leftarrow: ' <- ',
  Rightarrow: ' => ',
  Leftarrow: ' <= ',
  in: ' in ',
  notin: ' not in ',
  forall: 'for all ',
  exists: 'there exists ',
  degree: ' degrees',
  circ: ' degrees',
}

const readLatexGroup = (source, start, opening = '{', closing = '}') => {
  let cursor = start
  while (/\s/.test(source[cursor] || '') && cursor < source.length) cursor += 1
  if (source[cursor] !== opening) return null
  const contentStart = cursor + 1
  let depth = 1
  cursor += 1
  while (cursor < source.length) {
    if (source[cursor] === '\\') {
      cursor += 2
      continue
    }
    if (source[cursor] === opening) depth += 1
    if (source[cursor] === closing) depth -= 1
    if (depth === 0) {
      return { value: source.slice(contentStart, cursor), end: cursor + 1 }
    }
    cursor += 1
  }
  return null
}

const latexToReadableText = value => {
  let source = String(value)
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$\r\n]+)\$/g, '$1')
  if (!/\\[a-zA-Z]+|\\[()[\]]|\$\$?/.test(source)) return source

  let output = ''
  for (let index = 0; index < source.length;) {
    if (source[index] === '\\') {
      if (source[index + 1] === '\\') {
        output += '; '
        index += 2
        continue
      }

      const commandMatch = source.slice(index + 1).match(/^[a-zA-Z]+/)
      if (!commandMatch) {
        const escaped = source[index + 1]
        const escapedSymbols = { '(': '', ')': '', '[': '', ']': '', '{': '{', '}': '}', '%': '%', '&': '&', '$': '$' }
        output += Object.prototype.hasOwnProperty.call(escapedSymbols, escaped)
          ? escapedSymbols[escaped]
          : escaped || ''
        index += escaped ? 2 : 1
        continue
      }

      const command = commandMatch[0]
      let next = index + command.length + 1
      if (command === 'frac' || command === 'dfrac' || command === 'tfrac') {
        const numerator = readLatexGroup(source, next)
        const denominator = numerator && readLatexGroup(source, numerator.end)
        if (numerator && denominator) {
          output += `(${latexToReadableText(numerator.value)})/(${latexToReadableText(denominator.value)})`
          index = denominator.end
          continue
        }
      }
      if (command === 'sqrt') {
        let rootIndex = null
        let optionalStart = next
        while (/\s/.test(source[optionalStart] || '') && optionalStart < source.length) optionalStart += 1
        if (source[optionalStart] === '[') {
          const parsedIndex = readLatexGroup(source, optionalStart, '[', ']')
          if (parsedIndex) {
            rootIndex = latexToReadableText(parsedIndex.value)
            next = parsedIndex.end
          }
        }
        const radicand = readLatexGroup(source, next)
        if (radicand) {
          output += rootIndex ? `root(${rootIndex}, ${latexToReadableText(radicand.value)})` : `sqrt(${latexToReadableText(radicand.value)})`
          index = radicand.end
          continue
        }
      }
      if (['text', 'textrm', 'textit', 'textbf', 'mathrm', 'mathbf', 'mathit', 'mathbb', 'mathcal', 'operatorname', 'boxed', 'overline', 'underline', 'vec', 'hat', 'bar'].includes(command)) {
        const group = readLatexGroup(source, next)
        if (group) {
          const inner = latexToReadableText(group.value)
          output += command === 'overline' || command === 'underline' || command === 'vec' || command === 'hat' || command === 'bar'
            ? `${command}(${inner})`
            : inner
          index = group.end
          continue
        }
      }
      if (command === 'begin' || command === 'end') {
        const environment = readLatexGroup(source, next)
        if (environment) {
          const delimiters = {
            pmatrix: ['(', ')'],
            bmatrix: ['[', ']'],
            Bmatrix: ['{', '}'],
            vmatrix: ['|', '|'],
            Vmatrix: ['||', '||'],
          }
          const pair = delimiters[environment.value]
          if (command === 'begin') output += pair ? pair[0] : ''
          else output += pair ? pair[1] : ''
          index = environment.end
          continue
        }
      }

      if (['left', 'right', 'displaystyle', 'textstyle', 'scriptstyle', 'scriptscriptstyle', 'limits', 'nolimits'].includes(command)) {
        index = next
        continue
      }
      if (['quad', 'qquad', 'enspace', 'hspace'].includes(command)) {
        const spacing = command === 'hspace' ? readLatexGroup(source, next) : null
        output += ' '
        index = spacing ? spacing.end : next
        continue
      }
      if ([',', ';', ':', '!'].includes(source[next] || '')) {
        output += source[next] === '!' ? '' : ' '
        index = next + 1
        continue
      }
      output += latexSymbols[command] || command
      index = next
      continue
    }

    if (source[index] === '{') {
      const group = readLatexGroup(source, index)
      if (group) {
        output += latexToReadableText(group.value)
        index = group.end
        continue
      }
    }
    if (source[index] === '}') {
      index += 1
      continue
    }
    if (source[index] === '&') {
      output += ', '
      index += 1
      continue
    }
    if (source[index] === '$') {
      index += 1
      continue
    }
    output += source[index]
    index += 1
  }
  return output
    .replace(/[ \t]*([,;])[ \t]*/g, '$1 ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

const plainText = value => latexToReadableText(String(value ?? ''))
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(?:p|div|li|h[1-6])>/gi, '\n')
  .replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/gi, ' ')
  .replace(/&amp;/gi, '&')
  .replace(/&lt;/gi, '<')
  .replace(/&gt;/gi, '>')
  .replace(/&quot;/gi, '"')
  .replace(/&#39;|&apos;/gi, "'")
  .replace(/[–—−]/g, '-')
  .replace(/…/g, '...')
  .replace(/[≤≥≠≈√∛∑∏∫∞πΘθαβγδλμσω²³⁴⁵₀₁₂₃₄₅]/g, character => mathText[character])
  .replace(/[^\x09\x0a\x0d\x20-\x7e\xa0-\xff]/g, '?')
  .trim()

const ensureRoom = (document, height = 72) => {
  if (document.y > document.page.height - document.page.margins.bottom - height) document.addPage()
}

const writeLabel = (document, label, value) => {
  document.font('Helvetica-Bold').fontSize(10).text(label, { continued: true })
  document.font('Helvetica').text(` ${plainText(value)}`)
}

const createStudentReportBookletPdf = ({ studentName, testName, result, questions }) => new Promise((resolve, reject) => {
  const document = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `${testName} student report and booklet` } })
  const chunks = []
  document.on('data', chunk => chunks.push(chunk))
  document.once('error', reject)
  document.once('end', () => resolve(Buffer.concat(chunks)))

  document.fillColor('#14264b').font('Helvetica-Bold').fontSize(18).text(plainText(testName))
  document.moveDown(0.35)
  document.fillColor('#14264b').fontSize(14).text('Student report and solutions booklet')
  document.moveDown(0.8)
  writeLabel(document, 'Student:', studentName || 'Student')
  if (result) {
    writeLabel(document, 'Score:', `${Number(result.score) || 0} / ${Number(result.totalMarks) || 0}`)
    writeLabel(document, 'Percentage:', `${Number(result.totalMarks) > 0
      ? ((Number(result.score) / Number(result.totalMarks)) * 100).toFixed(1)
      : '0.0'}%`)
    writeLabel(document, 'Correct / incorrect / unanswered:', `${Number(result.correct) || 0} / ${Number(result.incorrect) || 0} / ${Number(result.unanswered) || 0}`)
    writeLabel(document, 'Time taken:', `${Math.floor((Number(result.duration) || 0) / 60)}m ${(Number(result.duration) || 0) % 60}s`)
    writeLabel(document, 'Submitted:', result.attemptedAt || 'Not recorded')
  } else {
    document.font('Helvetica-Bold').fontSize(11).fillColor('#a54b1b').text('No attempt was recorded for this student.')
  }
  if (result?.subjectWiseScores?.length) {
    document.moveDown(0.5)
    document.font('Helvetica-Bold').fontSize(12).fillColor('#14264b').text('Subject-wise report')
    result.subjectWiseScores.forEach(subject => {
      ensureRoom(document, 30)
      document.font('Helvetica').fontSize(9).fillColor('#27364f')
        .text(`${plainText(subject.subject)}: ${Number(subject.score) || 0} / ${Number(subject.maxScore) || 0} (${Number(subject.percentage) || 0}%)`)
    })
  }
  document.moveDown(0.8)
  document.font('Helvetica-Bold').fontSize(14).fillColor('#14264b').text('Questions, answers, and solutions')
  document.moveDown(0.5)

  const answers = result?.answers || {}
  questions.forEach((question, index) => {
    ensureRoom(document, 100)
    const options = Array.isArray(question.options) ? question.options : []
    const correctIndex = Number(question.correctIndex)
    const selectedIndex = answers[String(question._id)]
    document.moveDown(0.35)
    const category = [question.subject, question.chapter || question.topic].filter(Boolean).map(plainText).join(' - ')
    document.font('Helvetica-Bold').fontSize(11).fillColor('#14264b')
      .text(`Q${index + 1}.${category ? ` ${category} -` : ''} ${plainText(question.text || question.question || 'Question text unavailable')}`)
    if (question.imageAltText || question.imageUrl) {
      document.font('Helvetica-Oblique').fontSize(8).fillColor('#667085')
        .text(`Image reference: ${plainText(question.imageAltText || question.imageUrl)}`)
    }
    options.forEach((option, optionIndex) => {
      ensureRoom(document, 34)
      const marker = optionIndex === correctIndex ? ' [CORRECT]' : ''
      const yourAnswer = selectedIndex !== undefined && Number(selectedIndex) === optionIndex ? ' [YOUR ANSWER]' : ''
      document.font('Helvetica').fontSize(9).fillColor(optionIndex === correctIndex ? '#147a5a' : '#27364f')
        .text(`${String.fromCharCode(65 + optionIndex)}. ${plainText(option)}${marker}${yourAnswer}`, { indent: 12 })
    })
    if (!options.length || !Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      throw new Error(`Question ${index + 1} is missing valid options or a verified answer key.`)
    }
    if (selectedIndex === undefined) {
      document.font('Helvetica-Oblique').fontSize(9).fillColor('#667085').text('Your answer: Not answered', { indent: 12 })
    }
    if (question.solution) {
      ensureRoom(document, 50)
      document.font('Helvetica-Bold').fontSize(9).fillColor('#27364f').text('Solution:', { indent: 12, continued: true })
      document.font('Helvetica').text(` ${plainText(question.solution)}`, { indent: 12 })
    }
  })

  document.end()
})

module.exports = { createStudentReportBookletPdf, plainText }
