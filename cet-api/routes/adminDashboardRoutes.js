const express = require('express')
const router = express.Router()
const db = require('../services/dbService')
const { protect, adminOnly } = require('../middleware/auth')
const { getAuthorizedAdminBranch } = require('../utils/adminRoles')
const { apiLimiter } = require('../middleware/rateLimit')

router.get('/overview', protect, adminOnly, apiLimiter, async (req, res) => {
  try {
    const authorizedBranch = getAuthorizedAdminBranch(req.user)
    const overview = await db.getAdminDashboardOverview(
      authorizedBranch || (req.query.branch && req.query.branch !== 'All' ? req.query.branch : null)
    )
    res.json(overview)
  } catch (error) {
    console.error('Admin dashboard overview error:', error)
    res.status(500).json({ success: false, message: 'Failed to load dashboard overview.' })
  }
})

module.exports = router