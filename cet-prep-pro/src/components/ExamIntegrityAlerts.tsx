import { useEffect, useState } from 'react'
import { mockTestAssignmentsAPI, type MockTestFullscreenExitEvent } from '../lib/api'

const ALERT_POLL_INTERVAL_MS = 2_000
const ALERT_LOOKBACK_MS = 24 * 60 * 60 * 1_000
const MAX_VISIBLE_ALERTS = 20

const activityLabel = (reason: MockTestFullscreenExitEvent['reason']): string => {
  switch (reason) {
    case 'app_background': return 'Student left the exam app'
    case 'app_foreground': return 'Student returned to the exam app'
    case 'system_ui_visible': return 'System navigation was opened'
    case 'screenshot_detected': return 'Screenshot detected'
    case 'screen_recording_detected': return 'Screen recording detected'
    case 'screen_recording_stopped': return 'Screen recording stopped'
    case 'network_disconnected': return 'Network disconnected'
    case 'network_reconnected': return 'Network reconnected'
    case 'unexpected_exam_exit': return 'Unexpected exam exit'
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Unknown error'
}

export default function ExamIntegrityAlerts() {
  const [events, setEvents] = useState<MockTestFullscreenExitEvent[]>([])
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let requestInFlight = false
    let cursor = new Date(Date.now() - ALERT_LOOKBACK_MS).toISOString()
    const seenEventIds = new Set<string>()

    const checkAlerts = async () => {
      if (requestInFlight) return
      requestInFlight = true
      try {
        const result = await mockTestAssignmentsAPI.getFullscreenExitEvents(cursor)
        if (!active) return
        if (!result.success || !Array.isArray(result.events) || !Number.isFinite(Date.parse(result.nextCursor))) {
          throw new Error('The server returned an invalid exam alert response.')
        }

        const freshEvents = result.events.filter(event => {
          if (seenEventIds.has(event.id)) return false
          seenEventIds.add(event.id)
          return true
        })
        if (Date.parse(result.nextCursor) > Date.parse(cursor)) cursor = result.nextCursor
        if (freshEvents.length) {
          setEvents(current => [...current, ...freshEvents].slice(-MAX_VISIBLE_ALERTS))
        }
        setError('')
      } catch (pollError) {
        if (active) setError(`Live exam alerts unavailable: ${messageOf(pollError)}`)
      } finally {
        requestInFlight = false
      }
    }

    void checkAlerts()
    const timer = window.setInterval(() => void checkAlerts(), ALERT_POLL_INTERVAL_MS)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  return (
    <section
      aria-labelledby="exam-integrity-alerts-title"
      style={{
        padding: 18,
        marginBottom: 20,
        border: '1px solid var(--color-border)',
        borderRadius: 12,
        background: 'var(--color-surface)',
      }}
    >
      <h2 id="exam-integrity-alerts-title" style={{ margin: '0 0 12px', fontSize: 18 }}>
        Live exam integrity alerts
      </h2>
      {error && <p role="alert" style={{ color: 'var(--color-error)' }}>{error}</p>}
      {events.length === 0 && !error && (
        <p role="status" style={{ margin: 0, color: 'var(--color-text-secondary)' }}>
          No exam integrity events reported in the last 24 hours.
        </p>
      )}
      {events.length > 0 && (
        <ul aria-live="polite" style={{ display: 'grid', gap: 10, padding: 0, margin: 0, listStyle: 'none' }}>
          {[...events].reverse().map(event => (
            <li
              key={event.id}
              style={{
                padding: 12,
                border: '1px solid var(--color-border)',
                borderRadius: 8,
              }}
            >
              <strong>{event.studentName}</strong>
              {' · '}{event.examName}
              <div>{activityLabel(event.reason)}
                {event.violationNumber !== null ? ` · Violation ${event.violationNumber}` : ''}
              </div>
              <small>
                {new Date(event.occurredAt).toLocaleString('en-IN')}
                {' · Status: '}{event.examStatus}
                {event.autoSubmitted ? ' · Automatically submitted' : ''}
              </small>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
