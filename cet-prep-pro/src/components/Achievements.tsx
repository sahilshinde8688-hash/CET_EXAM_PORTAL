import { useEffect, useMemo, useState } from 'react'
import { Award, LockKeyhole, Sparkles, X } from 'lucide-react'
import StudentTopbar from './StudentTopbar'
import type { MobileNavigationProps, Page } from './Sidebar'
import { testsAPI, usersAPI, type TestResult } from '../lib/api'
import { getAchievementBadges } from '../lib/achievementBadges'
import '../performance.css'

interface Props extends MobileNavigationProps {
  onNavigate?: (page: Page) => void
}

export default function Achievements({ onNavigate, mobileNavOpen, onOpenMobileNav }: Props) {
  const [results, setResults] = useState<TestResult[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [popupId, setPopupId] = useState<string | null>(null)
  const [serverXp, setServerXp] = useState(0)
  const [recording, setRecording] = useState(false)

  useEffect(() => {
    let cancelled = false
    testsAPI.getDashboardResults(true)
      .then(data => { if (!cancelled) setResults(data) })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Achievements could not be loaded.') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  const achievements = useMemo(() => getAchievementBadges(results), [results])
  const earned = achievements.filter(badge => badge.earned)
  const xp = serverXp || earned.length * 100
  const popup = achievements.find(badge => badge.id === popupId)

  useEffect(() => {
    if (loading || !earned.length || recording) return
    let cancelled = false
    setRecording(true)
    void usersAPI.getAchievements().then(async persisted => {
      const known = new Set(persisted.records.map(record => record.badge_id))
      setServerXp(persisted.xp)
      const newlyAwarded: string[] = []
      for (const badge of earned) {
        if (!known.has(badge.id)) {
          const response = await usersAPI.recordAchievement(badge.id)
          if (response.newlyAwarded) {
            newlyAwarded.push(badge.id)
            setServerXp(current => current + 100)
          }
        }
      }
      if (!cancelled && newlyAwarded.length) setPopupId(newlyAwarded[0])
    }).catch(reason => {
      if (!cancelled) console.error('Could not persist achievement records:', reason)
    }).finally(() => {
      if (!cancelled) setRecording(false)
    })
    return () => { cancelled = true }
  }, [loading, earned, recording])

  return (
    <div className="db-root">
      <main className="db-main">
        <StudentTopbar pageTitle="Achievements" onNavigate={onNavigate} mobileNavOpen={mobileNavOpen} onOpenMobileNav={onOpenMobileNav} />
        <div className="performance-content">
          <header className="performance-heading">
            <div><p>YOUR MILESTONES</p><h1>Achievements</h1><span>Badges earned only from your verified exam activity.</span></div>
            <div className="achievement-xp"><Award size={18} /><span>XP earned</span><strong>{xp}</strong></div>
          </header>

          {loading ? <div className="performance-state">Loading achievements…</div> : error ? <div className="performance-state is-error" role="alert">{error}</div> : (
            <section className="achievement-grid" aria-label="Achievement collection">
              {achievements.map(badge => (
                <article className={`achievement-card${badge.earned ? ' is-earned' : ''}`} key={badge.id}>
                  <span className="achievement-art">
                    <img src={`${import.meta.env.BASE_URL}achievement-badges/${badge.id}.webp`} alt="" loading="lazy" />
                    {!badge.earned && <LockKeyhole size={16} />}
                  </span>
                  <div><h2>{badge.title}</h2><p>{badge.detail}</p></div>
                  <span className="achievement-status">{badge.earned ? 'Unlocked · +100 XP' : badge.requiresLeaderboard ? 'Rank data required' : 'In progress'}</span>
                </article>
              ))}
            </section>
          )}
        </div>
      </main>

      {popup && (
        <div className="achievement-modal-backdrop" role="presentation" onMouseDown={() => setPopupId(null)}>
          <section className="achievement-modal" role="dialog" aria-modal="true" aria-labelledby="achievement-title" onMouseDown={event => event.stopPropagation()}>
            <button type="button" className="achievement-modal-close" onClick={() => setPopupId(null)} aria-label="Close"><X size={18} /></button>
            <div className="achievement-celebration"><Sparkles size={20} /><img src={`${import.meta.env.BASE_URL}achievement-badges/${popup.id}.webp`} alt="" /><Sparkles size={20} /></div>
            <p>Achievement unlocked</p>
            <h2 id="achievement-title">{popup.title}</h2>
            <span>{popup.detail}</span>
            <strong>+100 XP</strong>
            <button type="button" onClick={() => setPopupId(null)}>Continue</button>
          </section>
        </div>
      )}
    </div>
  )
}
