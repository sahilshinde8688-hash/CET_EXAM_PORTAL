const db = require('./dbService')
const { evaluateAndSaveMockTestAttempt } = require('./mockTestEvaluation')
const { getMockTestScheduleState } = require('../utils/mockTestSchedule')
const { runDueEmailNotifications } = require('./emailNotificationService')
const { processNextGenerationJob } = require('./notesGenerationJobService')
const integrityService = require('./integrityService')
const notifications = require('./notificationService')

const SCHEDULE_SCAN_INTERVAL_MS = 15_000
const MCQ_SCAN_INTERVAL_MS = 5_000
const INTEGRITY_RETENTION_SCAN_INTERVAL_MS = 24 * 60 * 60 * 1000
const INTEGRITY_RETENTION_RETRY_INTERVAL_MS = 5 * 60 * 1000
let scanTimer = null
let scanInProgress = false
let mcqTimer = null
let mcqScanInProgress = false
let nextIntegrityRetentionScanAt = 0
let integrityRetentionScanInProgress = false

const runIntegrityRetentionScan = async now => {
  if (integrityRetentionScanInProgress || now < nextIntegrityRetentionScanAt) return
  integrityRetentionScanInProgress = true
  nextIntegrityRetentionScanAt = now + INTEGRITY_RETENTION_RETRY_INTERVAL_MS
  try {
    const deleted = await integrityService.cleanupExpired()
    nextIntegrityRetentionScanAt = Date.now() + INTEGRITY_RETENTION_SCAN_INTERVAL_MS
    if (deleted.findings || deleted.references || deleted.submissions) {
      console.info('[integrity-retention] Deleted expired content:', deleted)
    }
  } catch (error) {
    console.error('[integrity-retention] Cleanup failed; it will retry:', error.message)
  } finally {
    integrityRetentionScanInProgress = false
  }
}

const attemptDeadline = (attempt, assignment) => Math.min(
  new Date(assignment.endDateTime).getTime(),
  new Date(attempt.startedAt).getTime() + Number(assignment.duration) * 60_000,
)

const evaluateExpiredAttempts = async () => {
  const attempts = await db.getExpiredMockTestAttemptsNeedingEvaluation()
  const workerId = `${process.env.RENDER_INSTANCE_ID || process.pid}:${process.env.HOSTNAME || 'local'}`
  for (const attempt of attempts) {
    try {
      const claimed = await db.claimExpiredMockTestAttempt(attempt._id, workerId)
      if (!claimed) continue
      const assignment = await db.getMockTestAssignmentById(attempt.assignmentId)
      if (!assignment) {
        console.error(`[mock-test-scheduler] Missing assignment for expired attempt ${attempt._id}`)
        continue
      }
      await evaluateAndSaveMockTestAttempt(attempt, assignment)
      console.info(`[mock-test-scheduler] Evaluated expired attempt ${attempt._id}`)
    } catch (error) {
      console.error(`[mock-test-scheduler] Could not evaluate expired attempt ${attempt._id}:`, error.message)
    }
  }
}

const evaluateSubmittedAttemptsNeedingResult = async () => {
  const attempts = await db.getSubmittedMockTestAttemptsNeedingEvaluation()
  for (const attempt of attempts) {
    try {
      const assignment = await db.getMockTestAssignmentById(attempt.assignmentId)
      if (!assignment) {
        console.error(`[mock-test-scheduler] Missing assignment for submitted attempt ${attempt._id}`)
        continue
      }
      await evaluateAndSaveMockTestAttempt(attempt, assignment)
      console.info(`[mock-test-scheduler] Recovered result for submitted attempt ${attempt._id}`)
    } catch (error) {
      console.error(`[mock-test-scheduler] Could not recover submitted attempt ${attempt._id}:`, error.message)
    }
  }
}

const closeDueAttempts = async (assignment, now) => {
  const attempts = await db.getMockTestAttempts(assignment._id, undefined, { limit: 500 })
  for (const attempt of attempts) {
    if (attempt.status !== 'in_progress') continue
    const deadline = attemptDeadline(attempt, assignment)
    if (now < deadline) continue
    const expiredAt = new Date(deadline).toISOString()
    const timeSpent = Math.max(0, Math.floor((deadline - new Date(attempt.startedAt).getTime()) / 1000))
    const expired = await db.expireMockTestAttempt(attempt._id, expiredAt, timeSpent)
    if (expired) console.info(`[mock-test-scheduler] Closed attempt ${attempt._id} at its deadline`)
  }
}

const runMockTestScheduleScan = async () => {
  if (scanInProgress) return
  scanInProgress = true
  try {
    const now = Date.now()
    const activatedTests = await db.activateDueScheduledMockTests(new Date(now))
    for (const test of activatedTests) {
      console.info(`[mock-test-scheduler] Activated mock test ${test.id} (${test.title})`)
    }
    const assignments = await db.getMockTestAssignmentsToProcess()
    for (const assignment of assignments) {
      const startsAt = new Date(assignment.startDateTime).getTime()
      const endsAt = new Date(assignment.endDateTime).getTime()
      const currentWindowState = getMockTestScheduleState(startsAt, endsAt, now)
      if (assignment.schedulingStatus === 'scheduled') {
        if (currentWindowState === 'expired') {
          const expired = await db.transitionMockTestAssignment(assignment._id, 'scheduled', {
            schedulingStatus: 'expired',
            expiredAt: new Date(now).toISOString(),
          }, assignment)
          if (expired) console.info(`[mock-test-scheduler] Expired missed schedule ${assignment._id} without activating it`)
        } else if (currentWindowState === 'active') {
          const activated = await db.transitionMockTestAssignment(assignment._id, 'scheduled', {
            schedulingStatus: 'active',
            visibility: 'available',
            activatedAt: new Date(now).toISOString(),
          }, assignment)
          if (activated) {
            console.info(`[mock-test-scheduler] Activated assignment ${assignment._id}`)
            try {
              await notifications.notifyAssignmentStarted(assignment)
            } catch (error) {
              console.error(`[notifications] Could not notify students that assignment ${assignment._id} started:`, error.message)
            }
          }
        }
      } else if (assignment.schedulingStatus === 'active' && endsAt <= now) {
        const expired = await db.transitionMockTestAssignment(assignment._id, 'active', {
          schedulingStatus: 'expired',
          expiredAt: new Date(now).toISOString(),
        }, assignment)
        if (expired) console.info(`[mock-test-scheduler] Expired assignment ${assignment._id}`)
      }

      if (assignment.schedulingStatus === 'active' || endsAt <= now) {
        await closeDueAttempts(assignment, now)
      }
    }
    try {
      await notifications.processScheduledNotifications(assignments, now)
    } catch (error) {
      console.error('[notifications] Scheduled notification scan failed; it will retry:', error.message)
    }
    await evaluateExpiredAttempts()
    await evaluateSubmittedAttemptsNeedingResult()
    await runIntegrityRetentionScan(now)
    try {
      await runDueEmailNotifications()
    } catch (error) {
      console.error('[email-scheduler] Could not process queued notifications:', error.message)
    }
  } catch (error) {
    console.error('[mock-test-scheduler] Schedule scan failed; it will retry on the next scan:', error.message)
  } finally {
    scanInProgress = false
  }
}

const startMockTestScheduler = () => {
  if (!scanTimer) {
    console.info(`[mock-test-scheduler] Persistent schedule worker started; scanning every ${SCHEDULE_SCAN_INTERVAL_MS / 1000}s`)
    void runMockTestScheduleScan()
    scanTimer = setInterval(() => { void runMockTestScheduleScan() }, SCHEDULE_SCAN_INTERVAL_MS)
  }
  if (!mcqTimer) {
    console.info(`[mcq-generation] Persistent generation worker started; polling every ${MCQ_SCAN_INTERVAL_MS / 1000}s`)
    void runMcqGenerationScan()
    mcqTimer = setInterval(() => { void runMcqGenerationScan() }, MCQ_SCAN_INTERVAL_MS)
  }
}

const runMcqGenerationScan = async () => {
  if (mcqScanInProgress) return
  mcqScanInProgress = true
  try {
    await processNextGenerationJob()
  } catch (error) {
    console.error('[mcq-generation] Job scan failed; it will retry on the next scan:', error.message)
  } finally {
    mcqScanInProgress = false
  }
}

const stopMockTestScheduler = () => {
  if (scanTimer) {
    clearInterval(scanTimer)
    scanTimer = null
  }
  if (mcqTimer) {
    clearInterval(mcqTimer)
    mcqTimer = null
  }
}

module.exports = {
  attemptDeadline,
  runMcqGenerationScan,
  runMockTestScheduleScan,
  evaluateSubmittedAttemptsNeedingResult,
  startMockTestScheduler,
  stopMockTestScheduler,
}
