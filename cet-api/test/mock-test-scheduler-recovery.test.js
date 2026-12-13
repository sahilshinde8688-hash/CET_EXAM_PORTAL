const test = require('node:test')
const assert = require('node:assert/strict')
const Module = require('node:module')

const pendingAttempt = {
  _id: 'attempt-1',
  assignmentId: 'assignment-1',
  status: 'submitted',
  resultId: null,
}
const assignment = { _id: 'assignment-1', mockTestName: 'CET practice' }
const evaluationCalls = []
const db = {
  getSubmittedMockTestAttemptsNeedingEvaluation: async () => [pendingAttempt],
  getMockTestAssignmentById: async id => id === assignment._id ? assignment : null,
}

const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (request === './dbService') return db
  if (request === './mockTestEvaluation') {
    return {
      evaluateAndSaveMockTestAttempt: async (attempt, sourceAssignment) => {
        evaluationCalls.push({ attempt, assignment: sourceAssignment })
      },
    }
  }
  if (request === './emailNotificationService') return { runDueEmailNotifications: async () => {} }
  if (request === './notesGenerationJobService') return { processNextGenerationJob: async () => {} }
  if (request === './integrityService') return { cleanupExpired: async () => ({ findings: 0, references: 0, submissions: 0 }) }
  if (request === './notificationService') return {}
  return originalLoad.call(this, request, parent, isMain)
}

let evaluateSubmittedAttemptsNeedingResult
try {
  ;({ evaluateSubmittedAttemptsNeedingResult } = require('../services/mockTestScheduler'))
} finally {
  Module._load = originalLoad
}

test('scheduler evaluates submitted attempts whose result link is missing', async () => {
  evaluationCalls.length = 0

  await evaluateSubmittedAttemptsNeedingResult()

  assert.deepEqual(evaluationCalls, [{ attempt: pendingAttempt, assignment }])
})
