const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[character]))

const formatDuration = seconds => {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value < 0) return 'Not recorded'
  const minutes = Math.floor(value / 60)
  const remainingSeconds = Math.floor(value % 60)
  return `${minutes}m ${remainingSeconds}s`
}

const logoUrl = () => {
  const baseUrl = (process.env.FRONTEND_URL || process.env.CLIENT_URL || '').replace(/\/+$/, '')
  return baseUrl ? `${baseUrl}/logo.png` : null
}

const welcomeAnimation = () => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 24px">
  <tr><td align="center"><img src="cid:welcome-animation" alt="Welcome to CETNova" width="536" style="display:block;width:100%;max-width:536px;height:auto;border-radius:12px"></td></tr>
</table>`

const layout = (title, content) => `<!doctype html>
<html lang="en">
  <head><meta name="viewport" content="width=device-width, initial-scale=1"><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
  <body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#172033">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:24px 12px">
      <tr><td align="center">
        <table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#fff;border-radius:16px;overflow:hidden">
          <tr><td style="padding:24px 32px;background:#102a56;color:#fff">
            ${logoUrl()
    ? `<img src="${escapeHtml(logoUrl())}" alt="CETNova" width="140" style="display:block;width:140px;max-width:100%;height:auto;padding:6px;background:#fff;border-radius:6px">`
    : '<div style="font-size:22px;font-weight:700;letter-spacing:.3px">CETNova</div>'}
            <div style="margin-top:8px;color:#cbdaf2;font-size:13px">Prepare smarter. Perform better.</div>
          </td></tr>
          <tr><td style="padding:28px 32px">${content}</td></tr>
          <tr><td style="padding:18px 32px;background:#f8fafc;color:#64748b;font-size:12px;line-height:1.6">
            This is an automated message from CETNova. If you need help, contact your institution's support team.
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`

const button = (label, url) => `<p style="margin:24px 0"><a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 20px;background:#2563eb;color:#fff;text-decoration:none;border-radius:8px;font-weight:700">${escapeHtml(label)}</a></p>`

const idCardLayout = (title, content) => `<!doctype html>
<html lang="en">
  <head><meta name="viewport" content="width=device-width, initial-scale=1"><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
  <body style="margin:0;background:#f4633a;font-family:'Trebuchet MS',Verdana,Arial,sans-serif;color:#172033">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f4633a;padding:24px 12px 34px">
      <tr><td align="center">
        <table role="presentation" width="380" cellspacing="0" cellpadding="0" style="width:380px;max-width:100%">
          <tr><td>${content}</td></tr>
          <tr><td style="padding:24px 8px 0;color:#fff;font-size:12px;line-height:1.7;text-align:center">
            Keep this card private and do not forward this email.<br>
            If you did not expect this account, contact your institution's support team.
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body>
</html>`

const idCardWelcomeContent = ({ studentName, username, loginUrl, setupUrl, temporaryPassword }) => {
  const initial = escapeHtml(String(studentName || 'S').trim().charAt(0).toUpperCase() || 'S')
  const hasTemporaryPassword = Boolean(temporaryPassword)
  const credentialLabel = hasTemporaryPassword ? 'TEMPORARY PASSWORD' : 'PASSWORD SETUP'
  const credentialValue = hasTemporaryPassword ? temporaryPassword : 'Secure link ready'
  const actionUrl = hasTemporaryPassword ? loginUrl : setupUrl
  const actionLabel = hasTemporaryPassword ? 'Activate my ID card' : 'Set up my password'
  const instruction = hasTemporaryPassword
    ? 'Enter the User ID and temporary password from your card, then choose a new password.'
    : 'Use your User ID and the secure setup link below to create your private password.'

  return `${welcomeAnimation()}
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#fff;border-radius:22px;overflow:hidden">
      <tr><td align="center" style="padding:14px 0 10px"><div style="width:70px;height:12px;background:#1d2430;border-radius:8px"></div></td></tr>
      <tr><td style="background:#1d2430;padding:9px;text-align:center;font-size:12px;letter-spacing:3px;font-weight:bold;color:#fff">STUDENT ID &middot; ACCESS LEVEL 1</td></tr>
      <tr><td style="padding:22px 24px 8px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td width="92" valign="middle"><div style="width:80px;height:80px;line-height:80px;text-align:center;background:#1d2430;border:4px solid #f4633a;border-radius:50%;font-size:36px;font-weight:bold;color:#fff">${initial}</div></td>
            <td valign="middle">
              <div style="font-size:11px;letter-spacing:2px;color:#b8390f;font-weight:bold">NAME</div>
              <div style="font-size:24px;font-weight:bold;color:#1d2430;line-height:1.2">${escapeHtml(studentName)}</div>
              <div style="font-size:13px;color:#5b6270">CETNova student account</div>
            </td>
          </tr>
        </table>
      </td></tr>
      <tr><td style="padding:16px 24px 0">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr><td style="background:#fff1ec;border-left:7px solid #f4633a;padding:12px 16px">
            <div style="font-size:11px;letter-spacing:2px;font-weight:bold;color:#b8390f">USER ID</div>
            <div style="font-family:'Courier New',monospace;font-weight:bold;font-size:25px;color:#1d2430;word-break:break-all">${escapeHtml(username)}</div>
          </td></tr>
          <tr><td height="10" style="font-size:0">&nbsp;</td></tr>
          <tr><td style="background:#fff1ec;border-left:7px solid #f4633a;padding:12px 16px">
            <div style="font-size:11px;letter-spacing:2px;font-weight:bold;color:#b8390f">${credentialLabel}</div>
            <div style="font-family:'Courier New',monospace;font-weight:bold;font-size:${hasTemporaryPassword ? '25px' : '18px'};color:#1d2430;word-break:break-all">${escapeHtml(credentialValue)}</div>
          </td></tr>
        </table>
      </td></tr>
      <tr><td style="padding:20px 24px 24px">
        <div style="font-size:13px;letter-spacing:3px;font-weight:bold;color:#b8390f">HOW TO ACTIVATE</div>
        <div style="margin-top:12px;font-size:15px;line-height:1.45;color:#1d2430">${instruction}</div>
        <a href="${escapeHtml(actionUrl)}" style="display:block;margin-top:20px;background:#f4633a;color:#fff;text-align:center;text-decoration:none;font-size:18px;font-weight:bold;padding:18px;border-radius:40px">${escapeHtml(actionLabel)}</a>
      </td></tr>
    </table>`
}

const resultEmail = ({ studentName, testName, result, reportUrl }) => {
  const total = Number(result.totalMarks) || 0
  const score = Number(result.score) || 0
  const savedPercentage = Number(result.percentile)
  const percentage = result.percentile !== null && result.percentile !== undefined && Number.isFinite(savedPercentage)
    ? savedPercentage
    : total > 0 ? (score / total) * 100 : 0
  const attempted = (Number(result.correct) || 0) + (Number(result.incorrect) || 0)
  const accuracy = attempted > 0 ? (Number(result.correct) / attempted) * 100 : 0
  const submitted = result.attemptedAt
    ? new Date(result.attemptedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })
    : 'Not recorded'
  const content = `<h1 style="margin:0 0 12px;font-size:24px">Your exam result is ready</h1>
    <p style="line-height:1.6">Hello ${escapeHtml(studentName)}, your <strong>${escapeHtml(testName)}</strong> result has been finalized.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0;background:#f8fafc;border-radius:10px">
      <tr><td style="padding:18px 20px"><div style="color:#64748b;font-size:13px">MARKS OBTAINED</div><div style="margin-top:6px;font-size:28px;font-weight:700;color:#1d4ed8">${escapeHtml(score)} / ${escapeHtml(total)}</div></td>
      <td style="padding:18px 20px"><div style="color:#64748b;font-size:13px">PERCENTAGE</div><div style="margin-top:6px;font-size:28px;font-weight:700">${percentage.toFixed(1)}%</div></td></tr>
    </table>
    <p style="line-height:1.8"><strong>Submitted:</strong> ${escapeHtml(submitted)}<br>
    <strong>Correct:</strong> ${escapeHtml(result.correct ?? 0)} &nbsp; <strong>Incorrect:</strong> ${escapeHtml(result.incorrect ?? 0)} &nbsp; <strong>Unanswered:</strong> ${escapeHtml(result.unanswered ?? 0)}<br>
    <strong>Accuracy:</strong> ${accuracy.toFixed(1)}% &nbsp; <strong>Time taken:</strong> ${escapeHtml(formatDuration(result.duration))}</p>
    <p style="line-height:1.6">Review your report card and spend time understanding any questions you missed. Consistent review helps turn every practice test into progress.</p>
    ${button('View your report card', reportUrl)}`
  const text = `Hello ${studentName},\n\nYour ${testName} result is ready.\nMarks: ${score}/${total}\nPercentage: ${percentage.toFixed(1)}%\nCorrect: ${result.correct ?? 0}; incorrect: ${result.incorrect ?? 0}; unanswered: ${result.unanswered ?? 0}\nAccuracy: ${accuracy.toFixed(1)}%\nTime taken: ${formatDuration(result.duration)}\nSubmitted: ${submitted}\n\nReview incorrect answers in your report card: ${reportUrl}\n\nCETNova`
  return { subject: `Your ${testName} result is ready`, htmlContent: layout('Exam result', content), textContent: text }
}

const assignmentCompletionEmail = ({ studentName, testName, result, reportUrl }) => {
  const content = result
    ? `<h1 style="margin:0 0 12px;font-size:24px">Your final test report is ready</h1>
      <p style="line-height:1.6">Hello ${escapeHtml(studentName)}, <strong>${escapeHtml(testName)}</strong> has been completed.</p>
      <p style="line-height:1.6">Your individual report and complete solutions booklet are attached as a PDF.</p>
      <p style="line-height:1.6"><strong>Score:</strong> ${escapeHtml(result.score)} / ${escapeHtml(result.totalMarks)}<br>
      <strong>Correct:</strong> ${escapeHtml(result.correct ?? 0)} &nbsp; <strong>Incorrect:</strong> ${escapeHtml(result.incorrect ?? 0)} &nbsp; <strong>Unanswered:</strong> ${escapeHtml(result.unanswered ?? 0)}</p>
      ${button('Open your results', reportUrl)}`
    : `<h1 style="margin:0 0 12px;font-size:24px">Your test booklet is ready</h1>
      <p style="line-height:1.6">Hello ${escapeHtml(studentName)}, <strong>${escapeHtml(testName)}</strong> has been completed.</p>
      <p style="line-height:1.6">No attempt was recorded for you. The attached PDF contains the test booklet and solutions, with no student answers or score.</p>
      ${button('Open CETNova', reportUrl)}`
  const text = result
    ? `Hello ${studentName},\n\n${testName} has been completed. Your individual report and full solutions booklet are attached as a PDF.\nScore: ${result.score}/${result.totalMarks}\nCorrect: ${result.correct ?? 0}; incorrect: ${result.incorrect ?? 0}; unanswered: ${result.unanswered ?? 0}\n\nOpen your results: ${reportUrl}\n\nCETNova`
    : `Hello ${studentName},\n\n${testName} has been completed. No attempt was recorded for you. The attached PDF contains the test booklet and solutions, without student answers or a score.\nOpen CETNova: ${reportUrl}\n\nCETNova`
  return {
    subject: `Final ${testName} report and booklet`,
    htmlContent: layout('Final test report', content),
    textContent: text,
  }
}

const parentResultEmail = ({ studentName, testName, result, reportUrl }) => {
  const total = Number(result.totalMarks) || 0
  const score = Number(result.score) || 0
  const savedPercentage = Number(result.percentile)
  const percentage = result.percentile !== null && result.percentile !== undefined && Number.isFinite(savedPercentage)
    ? savedPercentage
    : total > 0 ? (score / total) * 100 : 0
  const content = `<h1 style="margin:0 0 12px;font-size:24px">A CETNova practice result is available</h1>
    <p style="line-height:1.6">A result for <strong>${escapeHtml(studentName)}</strong> is ready for <strong>${escapeHtml(testName)}</strong>.</p>
    <div style="margin:20px 0;padding:18px;background:#f8fafc;border-radius:10px">
      <div style="color:#64748b;font-size:13px">SCORE</div>
      <div style="margin-top:6px;font-size:26px;font-weight:700;color:#1d4ed8">${escapeHtml(score)} / ${escapeHtml(total)} (${percentage.toFixed(1)}%)</div>
    </div>
    <p style="line-height:1.6">Encourage ${escapeHtml(studentName)} to review the report and use any missed questions as a guide for further practice.</p>
    ${button('View secure report', reportUrl)}
    <p style="color:#64748b;font-size:12px;line-height:1.5">This private link expires in seven days. Please do not forward it.</p>`
  const text = `A CETNova practice result for ${studentName} is ready.\nTest: ${testName}\nScore: ${score}/${total} (${percentage.toFixed(1)}%)\nView the secure report (expires in seven days): ${reportUrl}\n\nCETNova`
  return { subject: `CETNova result update for ${studentName}`, htmlContent: layout('Student result update', content), textContent: text }
}

const welcomeEmail = ({ studentName, username, loginUrl, setupUrl, temporaryPassword }) => {
  if (temporaryPassword) {
    const content = idCardWelcomeContent({ studentName, username, loginUrl, temporaryPassword })
    const text = `Welcome to CETNova, ${studentName}!\nUsername: ${username}\nTemporary password: ${temporaryPassword}\nSign in: ${loginUrl}\nYou’ll be prompted to set a new password after signing in. This temporary password remains active until you change it. Do not share it.`
    return { subject: 'Welcome to CETNova — your temporary password', htmlContent: idCardLayout('Your CETNova student ID card', content), textContent: text }
  }

  const content = idCardWelcomeContent({ studentName, username, loginUrl, setupUrl })
  const text = `Welcome to CETNova, ${studentName}!\nUsername: ${username}\nSet your password using this single-use link (expires in 24 hours): ${setupUrl}\nLogin: ${loginUrl}\nIf the link expires, ask your administrator to resend the setup email.`
  return { subject: 'Welcome to CETNova — set up your account', htmlContent: idCardLayout('Your CETNova student ID card', content), textContent: text }
}

const passwordChangedEmail = ({ studentName, loginUrl }) => {
  const content = `<h1 style="margin:0 0 12px;font-size:24px">Your password was changed</h1>
    <p style="line-height:1.6">Hello ${escapeHtml(studentName)}, this is a security notice confirming that the password for your CETNova account was changed.</p>
    <p style="line-height:1.6">If you did not make this change, contact your institution's support team immediately.</p>
    ${button('Go to CETNova sign in', loginUrl)}`
  const text = `Hello ${studentName}, the password for your CETNova account was changed. If you did not make this change, contact your institution's support team immediately. Sign in: ${loginUrl}`
  return { subject: 'CETNova account password changed', htmlContent: layout('Password changed', content), textContent: text }
}

const applicationRejectionEmail = ({ studentName, reason, loginUrl }) => {
  const content = `<h1 style="margin:0 0 12px;font-size:24px">An update about your CETNova application</h1>
    <p style="line-height:1.6">Hello ${escapeHtml(studentName)},</p>
    <p style="line-height:1.6">We are unable to approve your application at this time.</p>
    <p style="line-height:1.6"><strong>Reason:</strong> ${escapeHtml(reason)}</p>
    <p style="line-height:1.6">If you believe this decision is an error, contact your institution's support team.</p>
    ${button('Visit CETNova', loginUrl)}`
  const text = `Hello ${studentName},\n\nWe are unable to approve your application at this time.\nReason: ${reason}\n\nIf you believe this decision is an error, contact your institution's support team.\nVisit CETNova: ${loginUrl}\n\nCETNova`
  return { subject: 'CETNova application update', htmlContent: layout('Application update', content), textContent: text }
}

const adminTestEmail = ({ adminName, loginUrl }) => {
  const content = `<h1 style="margin:0 0 12px;font-size:24px">Email delivery test</h1>
    <p style="line-height:1.6">Hello ${escapeHtml(adminName)},</p>
    <p style="line-height:1.6">CETNova's transactional email service accepted this test message.</p>
    ${button('Open CETNova', loginUrl)}`
  const text = `Hello ${adminName},\n\nCETNova's transactional email service accepted this test message.\nOpen CETNova: ${loginUrl}\n\nCETNova`
  return { subject: 'CETNova email test', htmlContent: layout('Email delivery test', content), textContent: text }
}

module.exports = {
  escapeHtml,
  resultEmail,
  assignmentCompletionEmail,
  parentResultEmail,
  welcomeEmail,
  passwordChangedEmail,
  applicationRejectionEmail,
  adminTestEmail,
}
