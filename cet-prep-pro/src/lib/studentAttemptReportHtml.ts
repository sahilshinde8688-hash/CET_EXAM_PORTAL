import type { AuthUser, Question, TestResult } from './api'
import { getResultTypeLabel } from './myResults'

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

const formatNumber = (value: number) => value.toLocaleString('en-IN', { maximumFractionDigits: 2 })
const blankLine = '<span class="missing-line" aria-label="Not provided"></span>'

const formatDate = (value?: string | null) => {
  if (!value || !Number.isFinite(Date.parse(value))) return null
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(new Date(value)).replace(/\//g, '-')
}

const formatDateTime = (value: Date) => new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
}).format(value).replace(/\//g, '-')

const formatDuration = (value: number) => value > 0
  ? `${Math.floor(value / 60)} min ${Math.floor(value % 60)} sec`
  : null

const renderValue = (value?: string | null) => value?.trim() ? escapeHtml(value) : blankLine

const safeFileName = (value: string) => value
  .normalize('NFKD')
  .replace(/[^\w.-]+/g, '_')
  .replace(/^_+|_+$/g, '')
  .slice(0, 48) || 'Student'

type SubjectPerformance = {
  subject: string
  questionCount: number
  attempted: number
  correct: number
  score: number
  maxScore: number
}

const getSubjectPerformance = (result: TestResult, questions: Question[]): SubjectPerformance[] => {
  const answers = result.answers || {}
  const subjects = new Map<string, SubjectPerformance>()

  questions.forEach(question => {
    const subjectName = question.subject?.trim() || 'Other'
    const subjectKey = subjectName.toLocaleLowerCase()
    const subject = subjects.get(subjectKey) || {
      subject: subjectName,
      questionCount: 0,
      attempted: 0,
      correct: 0,
      score: 0,
      maxScore: 0,
    }
    subject.questionCount += 1
    const marks = number(question.marks)
    subject.maxScore += marks

    const answer = answers[question._id]
    if (answer !== undefined && answer !== null) {
      subject.attempted += 1
      if (Number(answer) === Number(question.correctIndex)) {
        subject.correct += 1
        subject.score += marks
      } else {
        subject.score -= number(question.negativeMarks)
      }
    }
    subjects.set(subjectKey, subject)
  })

  const recordedScores = new Map(
    (result.subjectWiseScores || []).map(subject => [subject.subject.trim().toLocaleLowerCase(), subject]),
  )

  return [...subjects.values()].map(subject => {
    const recorded = recordedScores.get(subject.subject.toLocaleLowerCase())
    return recorded
      ? {
          ...subject,
          score: number(recorded.score),
          maxScore: number(recorded.maxScore),
        }
      : subject
  })
}

const toDataUrl = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  }
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`
}

export function createStudentAttemptReportHtml(
  result: TestResult,
  student: AuthUser | null,
  questions: Question[],
  generatedAt = new Date(),
  logoDataUrl?: string,
) {
  if (!questions.length) throw new Error('No questions are available for this test result.')

  const score = number(result.score)
  const maxScore = number(result.totalMarks)
  const totalQuestions = number(result.totalQuestions) || questions.length
  const answers = result.answers || {}
  const calculated = questions.reduce((counts, question) => {
    const answer = answers[question._id]
    if (answer !== undefined && answer !== null && Number(answer) === Number(question.correctIndex)) {
      counts.correct += 1
    } else if (answer !== undefined && answer !== null) {
      counts.incorrect += 1
    }
    return counts
  }, { correct: 0, incorrect: 0 })
  const correct = result.correct ?? calculated.correct
  const incorrect = result.incorrect ?? calculated.incorrect
  const attempted = correct + incorrect
  const accuracy = attempted ? `${(correct / attempted * 100).toFixed(1)}%` : null
  const percentile = number(result.percentile) > 0 ? number(result.percentile).toFixed(2) : null
  const scorePercentage = maxScore > 0 ? `${(score / maxScore * 100).toFixed(1)}%` : null
  const subjects = getSubjectPerformance(result, questions)
  const subjectRows = subjects.map(subject => {
    const sectionAccuracy = subject.attempted
      ? `${(subject.correct / subject.attempted * 100).toFixed(1)}%`
      : null
    return `<tr>
      <td>${escapeHtml(subject.subject)}</td>
      <td class="right">${subject.attempted} / ${subject.questionCount}</td>
      <td class="right">${subject.correct}</td>
      <td class="right">${formatNumber(subject.score)} / ${formatNumber(subject.maxScore)}</td>
      <td class="right">${renderValue(sectionAccuracy)}</td>
    </tr>`
  }).join('')
  const candidateDetails: Array<{ label: string; value: string | null }> = [
    { label: "Candidate's Full Name:", value: student?.name?.trim() || null },
    { label: 'Email', value: student?.email?.trim() || null },
    { label: 'Phone', value: student?.phone?.trim() || null },
    { label: 'CET Course / Category', value: student?.examType?.trim() || student?.branch?.trim() || result.subject || null },
    { label: 'Examination', value: result.testName || null },
    { label: 'Test Type', value: getResultTypeLabel(result) },
    { label: 'Total Score', value: `${formatNumber(score)} / ${formatNumber(maxScore)}` },
    { label: 'Score Percentage', value: scorePercentage },
    { label: 'Test Date', value: formatDate(result.attemptedAt) },
    { label: 'Time Taken', value: formatDuration(number(result.duration)) },
    { label: 'Test Mode', value: 'Online' },
    { label: 'Report Generated', value: formatDateTime(generatedAt) },
  ]
  if (percentile) candidateDetails.splice(7, 0, { label: 'CET Nova Mock Percentile', value: percentile })
  const detailRows = candidateDetails.map(detail => `<tr>
    <td class="label">${escapeHtml(detail.label)}</td>
    <td>${renderValue(detail.value)}</td>
  </tr>`).join('')
  const topFields = [
    ['CET ID', student?.mhcetId || null],
    ['Result ID', result._id || result.id || null],
    ['Exam Category', student?.examType || student?.branch || result.subject || null],
  ]
  const topRow = topFields.map(([label, value]) => `<td class="top-label">${escapeHtml(label)}</td><td>${renderValue(value)}</td>`).join('')
  const reportTitle = `CET NOVA - ${result.testName || 'MHT-CET Mock Test'} Score Card`
  const profileName = student?.name?.trim() || 'Student'
  const nameParts = profileName.split(/\s+/).filter(Boolean)
  const profileInitials = (nameParts.length > 1
    ? `${nameParts[0][0]}${nameParts[nameParts.length - 1][0]}`
    : nameParts[0].slice(0, 2)).toUpperCase()
  const logo = logoDataUrl
    ? `<img id="logo" src="${escapeHtml(logoDataUrl)}" alt="CET Nova – Learn, Prepare, Excel">`
    : '<div class="brand-fallback">CET NOVA</div>'
  const watermark = logoDataUrl
    ? `<img class="watermark" src="${escapeHtml(logoDataUrl)}" alt="" aria-hidden="true">`
    : ''

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(reportTitle)}</title>
  <style>
    :root { color-scheme: light; box-sizing: border-box; padding-top: env(safe-area-inset-top, 0px); padding-bottom: env(safe-area-inset-bottom, 0px); }
    html { scroll-padding-top: env(safe-area-inset-top, 0px); }
    *, *::before, *::after { box-sizing: inherit; }
    body { margin: 0; padding: 8px 12px; background: #fff; color: #111; font: 14px/1.45 Arial, Helvetica, sans-serif; }
    .card { position: relative; max-width: 780px; margin: 0 auto; overflow: hidden; border: 1px solid #9a9a9a; background: #fff; }
    .watermark { position: absolute; z-index: 0; top: 52%; left: 50%; width: 70%; transform: translate(-50%, -50%); opacity: .08; pointer-events: none; }
    .card > *:not(.watermark) { position: relative; z-index: 1; }
    .head { display: flex; justify-content: center; align-items: center; min-height: 76px; padding: 6px 14px; border-bottom: 1px solid #9a9a9a; }
    .head img { height: 64px; max-width: 100%; object-fit: contain; }
    .brand-fallback { color: #21396b; font-size: 24px; font-weight: 800; letter-spacing: 1px; }
    .org { padding: 5px 12px; border-bottom: 1px solid #9a9a9a; text-align: center; font-weight: 700; }
    .org .red { color: #e0301e; font-size: 14px; }
    .org div { font-size: 12.5px; line-height: 1.3; }
    .score-title { padding: 6px; border-bottom: 1px solid #9a9a9a; text-align: center; font-weight: 700; }
    table { width: 100%; border-collapse: collapse; }
    td, th { padding: 10px 8px; border: 1px solid #9a9a9a; background: transparent; text-align: left; vertical-align: middle; }
    .card table { margin-top: -1px; border-right: 0; border-left: 0; }
    .card td:first-child, .card th:first-child { border-left: 0; }
    .card td:last-child, .card th:last-child { border-right: 0; }
    .label { width: 40%; font-weight: 700; }
    .top td { height: 62px; }
    .top-label { font-weight: 700; text-align: center; }
    .missing-line { display: inline-block; width: min(100%, 150px); min-width: 70px; height: 1em; border-bottom: 1px solid #777; vertical-align: bottom; }
    .detail-body { display: grid; grid-template-columns: minmax(0, 1fr) 170px; border-bottom: 1px solid #9a9a9a; }
    .detail-body table td { height: 46px; }
    .side { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; margin-top: -1px; padding: 14px 12px; border-left: 1px solid #9a9a9a; text-align: center; }
    .profile-avatar { display: grid; width: 42px; height: 42px; flex: 0 0 42px; place-items: center; border: 1px solid #f2dedb; border-radius: 50%; background: #fff5f3; color: #e0301e; font-size: 12px; font-weight: 700; }
    .profile-name { max-width: 145px; color: #253657; font-size: 12px; overflow-wrap: anywhere; }
    .profile-id { color: #777; font-size: 10px; }
    .section-title { padding: 9px; border-top: 1px solid #9a9a9a; text-align: center; font-weight: 700; }
    .right { text-align: right; white-space: nowrap; }
    .notes { padding: 12px 14px 22px; border-top: 1px solid #9a9a9a; font-size: 12.5px; }
    .notes ul { margin: 8px 0 0; padding-left: 34px; }
    .notes li { margin-bottom: 6px; }
    .wrap { overflow-x: auto; }
    .screen-controls { display: flex; justify-content: flex-end; width: min(100%, 780px); margin: 0 auto 8px; }
    .save-pdf { padding: 9px 14px; border: 0; border-radius: 6px; background: #e0301e; color: #fff; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
    .save-pdf:hover { background: #bd291b; }
    @media (max-width: 640px) {
      .detail-body { grid-template-columns: 1fr; }
      .side { flex-direction: row; flex-wrap: wrap; justify-content: center; border-top: 1px solid #9a9a9a; border-left: 0; }
      .label { width: 42%; }
      .top { min-width: 700px; }
      .top td { padding: 8px 4px; font-size: 12px; }
      .detail-body table { min-width: 0; }
    }
    @page { size: A4; margin: 8mm; }
    @media print {
      body { padding: 0; }
      .screen-controls { display: none !important; }
      .watermark { position: fixed; top: 50%; left: 50%; width: 62%; opacity: .08; }
      .detail-body table td { height: 32px; padding: 5px 8px; }
      .top td { height: 44px; }
      td, th { padding: 6px 8px; }
      .notes { padding: 8px 14px 12px; }
      .notes li { margin-bottom: 3px; }
      .side { gap: 8px; padding: 10px; }
      .wrap { overflow: visible; }
      tr { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="screen-controls">
    <button class="save-pdf" type="button" onclick="window.print()">Print Report</button>
  </div>
  <main class="card">
    ${watermark}
    <header class="head">${logo}</header>
    <div class="org"><span class="red">CET Nova Academy</span><div>MHT-CET Mock Test Cell · Student Performance Report</div></div>
    <div class="score-title">${escapeHtml(reportTitle)}</div>
    <div class="wrap"><table class="top"><tbody><tr>${topRow}</tr></tbody></table></div>
    <div class="detail-body">
      <table class="candidate-details"><tbody>
        ${detailRows}
      </tbody></table>
      <aside class="side" aria-label="Student profile">
        <div class="profile-avatar" role="img" aria-label="Profile initials ${escapeHtml(profileInitials)}">${escapeHtml(profileInitials)}</div>
        <strong class="profile-name">${escapeHtml(profileName)}</strong>
        <span class="profile-id">${renderValue(student?.mhcetId)}</span>
      </aside>
    </div>
    <div class="section-title">Section-wise Performance</div>
    <div class="wrap">
      <table class="section-performance">
        <thead><tr><th scope="col">Section</th><th class="right" scope="col">Attempted</th><th class="right" scope="col">Correct</th><th class="right" scope="col">Score</th><th class="right" scope="col">Accuracy</th></tr></thead>
        <tbody>
          ${subjectRows}
          <tr>
            <th scope="row">Total</th>
            <th class="right">${attempted} / ${totalQuestions}</th>
            <th class="right">${correct}</th>
            <th class="right">${formatNumber(score)} / ${formatNumber(maxScore)}</th>
            <th class="right">${renderValue(accuracy)}</th>
          </tr>
        </tbody>
      </table>
    </div>
    <footer class="notes">
      *Personal details are shown only when provided in the student account or test record.
      <ul>
        <li>This score is valid only for this CET NOVA practice test attempt.</li>
        <li>This is a practice test result and is not an official MHT-CET score card.</li>
        <li>CET NOVA percentile is not the same as percentage of marks obtained.</li>
      </ul>
    </footer>
  </main>
</body>
</html>`
}

export async function downloadStudentAttemptReportHtml(
  result: TestResult,
  student: AuthUser | null,
  questions: Question[],
) {
  const logoResponse = await fetch(`${import.meta.env?.BASE_URL || '/'}logo.png`)
  if (!logoResponse.ok) throw new Error('CETNova logo could not be loaded for the scorecard.')
  const logoBlob = await logoResponse.blob()
  if (!logoBlob.type.startsWith('image/')) throw new Error('CETNova logo is not a valid image.')

  const html = createStudentAttemptReportHtml(result, student, questions, new Date(), await toDataUrl(logoBlob))
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `CET_NOVA_Scorecard_${safeFileName(result.testName || 'Examination')}_${safeFileName(student?.name || 'Student')}.html`
  link.style.display = 'none'
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}
