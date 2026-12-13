const express = require('express')
const multer = require('multer')
const path = require('path')
const { TextDecoder } = require('util')
const integrity = require('../services/integrityService')
const { extractPdfPages, PdfTextError } = require('../services/pdfText')
const { protect } = require('../middleware/auth')
const { apiLimiter, uploadLimiter } = require('../middleware/rateLimit')
const { validateCsrfToken } = require('../middleware/csrf')

const router = express.Router()
const MAX_PDF_SIZE = 5 * 1024 * 1024
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_SIZE, files: 1 },
  fileFilter: (req, file, callback) => {
    const extension = path.extname(file.originalname || '').toLowerCase()
    const isPdf = extension === '.pdf' && file.mimetype === 'application/pdf'
    const isText = extension === '.txt' && file.mimetype === 'text/plain'
    if (!isPdf && !isText) {
      return callback(new Error('Only plain-text .txt files and PDF files with matching MIME types are supported.'))
    }
    return callback(null, true)
  },
})

router.use(protect)

const userId = user => user?.id || user?._id
const requireRole = (...roles) => (req, res, next) => {
  if (!roles.includes(req.user?.role)) {
    return res.status(403).json({
      success: false,
      message: roles.includes('student') && roles.includes('teacher')
        ? 'Only students, assigned teachers, and administrators may use this endpoint.'
        : roles.includes('teacher')
          ? 'Only assigned teachers and administrators may use this endpoint.'
          : 'You do not have permission to use this endpoint.',
    })
  }
  return next()
}

const sendError = (res, error, fallbackMessage) => {
  const status = Number.isInteger(error?.status) ? error.status : 500
  if (status >= 500) {
    console.error(`[integrity] ${fallbackMessage}:`, error?.message || error)
  }
  return res.status(status).json({
    success: false,
    code: error?.code || undefined,
    message: status >= 500 ? fallbackMessage : error.message,
  })
}

const asyncRoute = (fallbackMessage, handler, successStatus = 200) => async (req, res) => {
  try {
    const data = await handler(req)
    return res.status(successStatus).json({ success: true, data })
  } catch (error) {
    return sendError(res, error, fallbackMessage)
  }
}

const handleUpload = (req, res, next) => {
  upload.single('file')(req, res, error => {
    if (!error) return next()
    const tooLarge = error.code === 'LIMIT_FILE_SIZE'
    return res.status(tooLarge ? 413 : 400).json({
      success: false,
      message: tooLarge ? 'PDF files must be 5 MB or smaller.' : error.message || 'The uploaded file could not be read.',
    })
  })
}

const extractSubmission = async req => {
  if (!req.file) {
    return {
      content: req.body?.content,
      sourceType: 'text',
    }
    const extension = path.extname(req.file.originalname || '').toLowerCase()
    if (extension === '.txt' && req.file.mimetype === 'text/plain') {
      let content
      try {
        content = new TextDecoder('utf-8', { fatal: true }).decode(req.file.buffer)
      } catch {
        throw Object.assign(new Error('The text file is not valid UTF-8.'), { status: 400, code: 'INVALID_TEXT_ENCODING' })
      }
      if (content.includes('\u0000')) {
        throw Object.assign(new Error('The uploaded text file contains unsupported binary data.'), { status: 400, code: 'INVALID_TEXT_FILE' })
      }
      return { content, sourceType: 'text' }
    }
  }
  if (!req.file.buffer || req.file.buffer.length < 8
    || req.file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw Object.assign(new Error('The uploaded file does not contain a valid PDF signature.'), { status: 400, code: 'INVALID_PDF_SIGNATURE' })
  }
  const extracted = await extractPdfPages(req.file.buffer, { maxPages: 20 })
  if (extracted.truncated) {
    throw Object.assign(new Error('PDF submissions are limited to 20 pages.'), { status: 413, code: 'PDF_PAGE_LIMIT' })
  }
  if (!extracted.hasText) {
    throw Object.assign(new Error('This PDF contains no selectable text. Scanned PDFs are not supported in this pilot; paste the answer as text instead.'), { status: 422, code: 'PDF_HAS_NO_TEXT' })
  }
  const content = extracted.pages
    .map(page => page.lines.map(line => line.text).join('\n'))
    .filter(Boolean)
    .join('\n\n')
    .trim()
  return { content, sourceType: 'pdf' }
}

router.get('/assignments', apiLimiter, asyncRoute(
  'Assignments could not be loaded.',
  req => integrity.listAssignments(req.user),
))

router.post('/assignments', validateCsrfToken, apiLimiter, requireRole('teacher', 'admin'), asyncRoute(
  'The assignment could not be created.',
  req => integrity.createAssignment(req.user, req.body),
  201,
))

router.post('/assignments/:id/references', validateCsrfToken, uploadLimiter, requireRole('teacher', 'admin'), asyncRoute(
  'The approved reference could not be added.',
  req => integrity.addApprovedReference(req.user, req.params.id, req.body),
  201,
))

router.get('/reviewer-scopes', apiLimiter, requireRole('teacher', 'admin'), asyncRoute(
  'Teacher reviewer scopes could not be loaded.',
  req => integrity.listReviewerScopes(req.user),
))

router.post('/reviewer-scopes', validateCsrfToken, apiLimiter, requireRole('admin'), asyncRoute(
  'The teacher reviewer scope could not be assigned.',
  req => integrity.assignReviewerScope(req.user, req.body),
))

router.delete('/reviewer-scopes/:id', validateCsrfToken, apiLimiter, requireRole('admin'), asyncRoute(
  'The teacher reviewer scope could not be removed.',
  req => integrity.removeReviewerScope(req.user, req.params.id),
))

router.post('/assignments/:id/submissions', validateCsrfToken, uploadLimiter, requireRole('student'), handleUpload, asyncRoute(
  'The submission could not be analysed.',
  async req => {
    const { content, sourceType } = await extractSubmission(req)
    return integrity.createSubmission(req.user, req.params.id, content, sourceType)
  },
  201,
))

router.get('/submissions', apiLimiter, requireRole('student', 'teacher', 'admin'), asyncRoute(
  'Integrity submissions could not be loaded.',
  req => integrity.listSubmissions(req.user),
))

router.get('/submissions/:id', apiLimiter, requireRole('student', 'teacher', 'admin'), asyncRoute(
  'The integrity report could not be loaded.',
  req => integrity.getSubmission(req.user, req.params.id),
))

router.post('/submissions/:id/reviews', validateCsrfToken, apiLimiter, requireRole('teacher', 'admin'), asyncRoute(
  'The teacher review could not be saved.',
  req => integrity.addReview(req.user, req.params.id, req.body),
  201,
))

router.post('/submissions/:id/review-requests', validateCsrfToken, apiLimiter, requireRole('student'), asyncRoute(
  'The student review request could not be submitted.',
  req => integrity.requestReview(req.user, req.params.id, req.body),
  201,
))

router.post('/review-requests/:id/respond', validateCsrfToken, apiLimiter, requireRole('teacher', 'admin'), asyncRoute(
  'The student review request could not be answered.',
  req => integrity.respondToReviewRequest(req.user, req.params.id, req.body),
))

router.use((error, req, res, next) => {
  if (res.headersSent) return next(error)
  return sendError(res, error, 'The integrity request could not be completed.')
})

module.exports = router
