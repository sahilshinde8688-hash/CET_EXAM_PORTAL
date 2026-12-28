import { useEffect, useRef, useState } from 'react'
import { mockTestAssignmentsAPI, type MockTestFullscreenExitEvent } from '../lib/api'
import './examIntegrityAlerts.css'

const ALERT_POLL_INTERVAL_MS = 2_000
const ALERT_LOOKBACK_MS = 24 * 60 * 60 * 1_000
const MAX_VISIBLE_ALERTS = 20

const activityLabel = (reason: MockTestFullscreenExitEvent['reason']): string => {
  switch (reason) {
    case 'copy_detected': return 'Student is trying to copy exam content'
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

const playAlertTone = (context: AudioContext) => {
  const now = context.currentTime
  const oscillator = context.createOscillator()
  const gain = context.createGain()

  oscillator.type = 'sine'
  oscillator.frequency.setValueAtTime(880, now)
  oscillator.frequency.setValueAtTime(660, now + 0.14)
  gain.gain.setValueAtTime(0.0001, now)
  gain.gain.exponentialRampToValueAtTime(0.12, now + 0.025)
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3)
  oscillator.connect(gain)
  gain.connect(context.destination)
  oscillator.start(now)
  oscillator.stop(now + 0.3)
}

export default function ExamIntegrityAlerts() {
  const [events, setEvents] = useState<MockTestFullscreenExitEvent[]>([])
  const [error, setError] = useState('')
  const [soundEnabled, setSoundEnabled] = useState(false)
  const [soundError, setSoundError] = useState('')
  const [newEventIds, setNewEventIds] = useState<Set<string>>(() => new Set())
  const audioContextRef = useRef<AudioContext | null>(null)
  const soundEnabledRef = useRef(false)

  useEffect(() => {
    let active = true
    let requestInFlight = false
    let hasCompletedInitialPoll = false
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
          if (hasCompletedInitialPoll) {
            setNewEventIds(current => new Set(
              [...current, ...freshEvents.map(event => event.id)].slice(-MAX_VISIBLE_ALERTS),
            ))
            const audioContext = audioContextRef.current
            if (soundEnabledRef.current && audioContext) {
              if (audioContext.state === 'running') {
                playAlertTone(audioContext)
              } else {
                void audioContext.resume()
                  .then(() => playAlertTone(audioContext))
                  .catch(soundError => {
                    if (active) setSoundError(`Alert sound could not play: ${messageOf(soundError)}`)
                  })
              }
            }
          }
        }
        hasCompletedInitialPoll = true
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

  useEffect(() => () => {
    const audioContext = audioContextRef.current
    if (audioContext && audioContext.state !== 'closed') {
      void audioContext.close().catch(closeError => {
        console.warn('Could not close the exam alert audio context:', closeError)
      })
    }
  }, [])

  const toggleSound = async () => {
    if (soundEnabledRef.current) {
      soundEnabledRef.current = false
      setSoundEnabled(false)
      return
    }

    if (typeof window.AudioContext !== 'function') {
      setSoundError('This browser does not support alert sound.')
      return
    }

    try {
      const audioContext = audioContextRef.current || new window.AudioContext()
      await audioContext.resume()
      audioContextRef.current = audioContext
      soundEnabledRef.current = true
      setSoundEnabled(true)
      setSoundError('')
    } catch (enableError) {
      setSoundError(`Alert sound could not be enabled: ${messageOf(enableError)}`)
    }
  }

  return (
    <section className="eia-panel" aria-labelledby="exam-integrity-alerts-title">
      <header className="eia-header">
        <div className="eia-heading">
          <span className="eia-live-indicator" aria-hidden="true" />
          <div>
            <h2 id="exam-integrity-alerts-title">Live exam integrity alerts</h2>
            <p>New student activity appears here as it happens.</p>
          </div>
        </div>
        <button
          className={`eia-sound-toggle${soundEnabled ? ' eia-sound-toggle--enabled' : ''}`}
          type="button"
          aria-pressed={soundEnabled}
          onClick={() => void toggleSound()}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {soundEnabled ? 'volume_up' : 'volume_off'}
          </span>
          {soundEnabled ? 'Mute alert sound' : 'Enable alert sound'}
        </button>
      </header>
      {error && <p className="eia-error" role="alert">{error}</p>}
      {soundError && <p className="eia-sound-error" role="status">{soundError}</p>}
      {events.length === 0 && !error && (
        <p className="eia-empty" role="status">
          No exam integrity events reported in the last 24 hours.
        </p>
      )}
      {events.length > 0 && (
        <ul className="eia-list" aria-live="polite" aria-relevant="additions">
          {[...events].reverse().map(event => (
            <li
              key={event.id}
              className={[
                'eia-alert',
                event.reason === 'copy_detected' ? 'eia-alert--copy' : '',
                newEventIds.has(event.id) ? 'eia-alert--entering' : '',
              ].filter(Boolean).join(' ')}
            >
              <div className="eia-alert-heading">
                <div className="eia-student-line">
                  <strong className="eia-student-name">{event.studentName}</strong>
                  <span className="eia-separator" aria-hidden="true">·</span>
                  <span className="eia-exam-name">{event.examName}</span>
                </div>
                {event.reason === 'copy_detected' && <span className="eia-copy-badge">Copy attempt</span>}
              </div>
              <p className="eia-activity">
                {activityLabel(event.reason)}
                {event.violationNumber !== null ? ` · Violation ${event.violationNumber}` : ''}
              </p>
              <small className="eia-meta">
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
