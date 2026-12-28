import katex from 'katex';

import type { AuthUser } from '@/services/apiClient';
import type { StudentExamReview } from '@/services/apiClient';

const mathDelimiterPattern = /\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeEntity(entity: string): string {
  const namedEntities: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&apos;': "'",
    '&#39;': "'",
    '&nbsp;': ' ',
  };
  const named = namedEntities[entity.toLowerCase()];
  if (named !== undefined) return named;
  const codePoint = entity.toLowerCase().startsWith('&#x')
    ? Number.parseInt(entity.slice(3, -1), 16)
    : Number.parseInt(entity.slice(2, -1), 10);
  return Number.isInteger(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : entity;
}

function plainText(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') {
    if (value && typeof value === 'object' && 'text' in value) {
      return plainText(value.text);
    }
    return '';
  }

  let text = value;
  for (let pass = 0; pass < 3; pass += 1) {
    text = text.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#\d+|#x[\da-f]+);/gi, decodeEntity);
  }
  return text
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]*>/g, '');
}

function renderMath(latex: string, display: boolean): string {
  try {
    const math = katex.renderToString(latex.trim(), {
      displayMode: display,
      output: 'mathml',
      strict: false,
      throwOnError: false,
      trust: false,
    });
    return display ? `<div class="math-display">${math}</div>` : math;
  } catch {
    return escapeHtml(latex);
  }
}

function renderContent(value: unknown): string {
  const text = plainText(value);
  let output = '';
  let offset = 0;
  for (const match of text.matchAll(mathDelimiterPattern)) {
    const start = match.index ?? 0;
    output += escapeHtml(text.slice(offset, start)).replace(/\r?\n/g, '<br>');
    output += renderMath(match[1] ?? match[2] ?? match[3] ?? match[4] ?? '', match[1] !== undefined || match[2] !== undefined);
    offset = start + match[0].length;
  }
  return output + escapeHtml(text.slice(offset)).replace(/\r?\n/g, '<br>');
}

function optionLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

function answerIndex(answer: number | string | undefined, optionsCount: number): number | null {
  if (answer === undefined) return null;
  if (typeof answer === 'string' && /^[A-Z]$/i.test(answer.trim())) {
    const index = answer.trim().toUpperCase().charCodeAt(0) - 65;
    return index >= 0 && index < optionsCount ? index : null;
  }
  const index = Number(answer);
  return Number.isInteger(index) && index >= 0 && index < optionsCount ? index : null;
}

function safeImageUrl(value: string | undefined): string | null {
  if (!value) return null;
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,/i.test(value)) return value;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function safeFileName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'Mock_Test';
}

export function createStudentSolutionsBookletHtml(
  review: StudentExamReview,
  student: AuthUser | null,
): string {
  const { result, questions } = review;
  if (!questions.length) throw new Error('No questions are available for this test result.');
  if (questions.some(question => !question.options.length
    || !Number.isInteger(question.correctIndex)
    || question.correctIndex < 0
    || question.correctIndex >= question.options.length)) {
    throw new Error('A question is missing its verified answer key. The booklet was not generated.');
  }

  let correctCount = 0;
  let incorrectCount = 0;
  let unansweredCount = 0;
  const renderedQuestions = questions.map((question, index) => {
    const selected = answerIndex(result.answers[question._id], question.options.length);
    const correct = selected === question.correctIndex;
    if (selected === null) unansweredCount += 1;
    else if (correct) correctCount += 1;
    else incorrectCount += 1;

    const userAnswer = selected === null ? 'Not answered' : `(${optionLetter(selected)})`;
    const correctAnswer = `(${optionLetter(question.correctIndex)})`;
    const imageUrl = safeImageUrl(question.imageUrl);
    if (question.imageUrl && !imageUrl) {
      throw new Error(`Question ${index + 1} has an unsupported image URL. The booklet was not generated.`);
    }
    const image = imageUrl
      ? `<img class="question-image" src="${escapeHtml(imageUrl)}" alt="${escapeHtml(question.imageAltText || 'Question illustration')}">`
      : '';
    const options = question.options.map((option, optionIndex) => {
      const isCorrect = optionIndex === question.correctIndex;
      const isSelectedWrong = optionIndex === selected && !correct;
      const className = isCorrect ? 'correct' : isSelectedWrong ? 'wrong' : '';
      const marker = isCorrect
        ? '<strong class="mark">Correct answer</strong>'
        : isSelectedWrong
          ? '<strong class="mark">Your answer</strong>'
          : '';
      return `<li class="${className}"><span class="option-key">${optionLetter(optionIndex)}.</span><span>${renderContent(option)}</span>${marker}</li>`;
    }).join('');
    const solution = question.solution
      ? `<div class="solution"><b>Solution</b><div>${renderContent(question.solution)}</div></div>`
      : '';
    const subject = question.subject || question.chapter || 'General';

    return `<article class="question">
      <h2>Question ${index + 1} <span>${escapeHtml(subject)}</span></h2>
      <div class="question-text">${renderContent(question.text)}</div>
      ${image}
      <ol class="options">${options}</ol>
      <p class="answer-line">Your answer: <b>${userAnswer}</b> &nbsp; Correct answer: <b class="answer-correct">${correctAnswer}</b></p>
      ${solution}
    </article>`;
  }).join('');

  const answerKey = questions.map((question, index) => (
    `<span>${index + 1}. ${optionLetter(question.correctIndex)}</span>`
  )).join('');
  const candidateName = student?.name?.trim() || 'Student';
  const studentId = student?.mhcetId || 'Not recorded';
  const attemptedAt = Number.isFinite(Date.parse(result.attemptedAt))
    ? new Date(result.attemptedAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })
    : 'Not recorded';
  const durationMinutes = Math.floor(Math.max(0, result.duration) / 60);
  const percentile = result.percentile > 0 ? `${result.percentile.toFixed(2)}%` : 'Not recorded';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(result.testName)} - CETNova Solutions Booklet</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 18px; color: #1b1f24; background: #fff; font: 10pt/1.45 Arial, sans-serif; }
    h1 { margin: 0 0 6px; font: bold 20pt Georgia, serif; }
    .candidate { margin: 0 0 14px; color: #4f5b69; }
    .stats { display: grid; grid-template-columns: repeat(4, 1fr); margin: 0 0 12px; border: 1px solid #cfd5dc; }
    .stats div { padding: 7px; border: 1px solid #cfd5dc; }
    .stats b { display: block; font-size: 12pt; }
    .question { margin: 0 0 12px; padding: 10px 0; border-bottom: 1px solid #cfd5dc; break-inside: avoid; page-break-inside: avoid; }
    .question h2 { margin: 0 0 5px; font-size: 11pt; }
    .question h2 span { float: right; color: #657181; font-size: 9pt; font-weight: normal; }
    .question-text { white-space: pre-wrap; overflow-wrap: anywhere; }
    .math-display { margin: 5px 0; text-align: center; }
    .question-image { display: block; max-width: 100%; max-height: 220px; margin: 8px auto; object-fit: contain; }
    .options { margin: 7px 0 0; padding: 0; list-style: none; }
    .options li { display: flex; gap: 7px; padding: 4px 6px; border-radius: 3px; }
    .options li.correct { color: #145c35; background: #e6f3ec; }
    .options li.wrong { color: #922b2b; background: #fbe9ea; }
    .option-key { flex: 0 0 20px; font-weight: bold; }
    .mark { margin-left: auto; white-space: nowrap; }
    .answer-line { margin: 6px 0 0; color: #46515e; }
    .answer-correct { color: #145c35; }
    .solution { margin: 7px 0 0 20px; padding-left: 8px; border-left: 2px solid #cfd5dc; }
    .answer-key { margin-top: 16px; padding-top: 10px; border-top: 2px solid #1b1f24; }
    .answer-key h2 { margin: 0 0 7px; font-size: 12pt; }
    .key-grid { display: grid; grid-template-columns: repeat(8, 1fr); gap: 4px; }
    .key-grid span { padding: 3px; border: 1px solid #cfd5dc; text-align: center; }
    @page { size: A4; margin: 12mm; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(result.testName)}</h1>
    <p class="candidate">${escapeHtml(candidateName)} · Roll no. ${escapeHtml(studentId)} · ${escapeHtml(attemptedAt)}</p>
    <section class="stats">
      <div>Score<b>${result.score} / ${result.totalMarks}</b></div>
      <div>Percentile<b>${escapeHtml(percentile)}</b></div>
      <div>Questions<b>${questions.length}</b></div>
      <div>Time taken<b>${durationMinutes} min</b></div>
      <div>Correct<b>${correctCount}</b></div>
      <div>Incorrect<b>${incorrectCount}</b></div>
      <div>Unanswered<b>${unansweredCount}</b></div>
      <div>Subject<b>${escapeHtml(result.subject)}</b></div>
    </section>
  </header>
  <main>${renderedQuestions}</main>
  <section class="answer-key">
    <h2>Quick answer key</h2>
    <div class="key-grid">${answerKey}</div>
  </section>
</body>
</html>`;
}

export function createBookletFileName(review: StudentExamReview, student: AuthUser | null): string {
  return `CETNova_${safeFileName(review.result.testName)}_${safeFileName(student?.name || 'Student')}.pdf`;
}
