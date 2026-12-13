import { useEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent, type MouseEvent } from 'react'
import type { MobileNavigationProps, Page } from './Sidebar'
import ImageCropModal from './ImageCropModal'
import { authAPI, session, testsAPI, usersAPI, type AuthenticatorSetup, type AuthUser, type TestResult } from '../lib/api'
import { getAchievementBadges, getQuestionCount } from '../lib/achievementBadges'
import '../settings.css'

interface SettingsProps extends MobileNavigationProps { onNavigate?: (page: Page) => void }

interface ProfileForm {
  name: string
  phone: string
  branch: string
  batch: string
  examType: string
  guardianEmail: string
  parentResultEmailConsent: boolean
}

const createProfileForm = (user: AuthUser | null): ProfileForm => ({
  name: user?.name || '',
  phone: user?.phone || '',
  branch: user?.branch || '',
  batch: user?.batch?.toString() || '',
  examType: user?.examType || '',
  guardianEmail: user?.guardianEmail || '',
  parentResultEmailConsent: Boolean(user?.parentResultEmailConsent),
})

const finiteNumber = (value: number | undefined): number | null =>
  value !== undefined && Number.isFinite(value) ? value : null

const formatDate = (value?: string) => {
  if (!value) return 'Not available'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Not available'
    : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
}

const formatAttemptDate = (value: string) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Date unavailable'
    : date.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

const getAttemptDay = (value: string) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000)
}

const getCurrentStreak = (results: TestResult[]) => {
  const days = [...new Set(results
    .map(result => getAttemptDay(result.attemptedAt))
    .filter((day): day is number => day !== null))]
    .sort((a, b) => b - a)

  if (!days.length) return 0
  const today = getAttemptDay(new Date().toISOString())
  if (today === null || today - days[0] > 1) return 0

  let streak = 1
  for (let index = 1; index < days.length && days[index - 1] - days[index] === 1; index++) streak++
  return streak
}

const getInitials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'S'

export default function Settings({ onNavigate, mobileNavOpen, onOpenMobileNav }: SettingsProps) {
  const [user, setUser] = useState<AuthUser | null>(() => session.get<AuthUser>())
  const [results, setResults] = useState<TestResult[]>([])
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [photoUploading, setPhotoUploading] = useState(false)
  const [photoError, setPhotoError] = useState('')
  const [cropImage, setCropImage] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadErrors, setLoadErrors] = useState<string[]>([])
  const [form, setForm] = useState<ProfileForm>(() => createProfileForm(user))
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [passwordMessage, setPasswordMessage] = useState('')
  const [authenticatorMode, setAuthenticatorMode] = useState<'enable' | 'disable' | null>(null)
  const [authenticatorSetup, setAuthenticatorSetup] = useState<AuthenticatorSetup | null>(null)
  const [authenticatorPassword, setAuthenticatorPassword] = useState('')
  const [authenticatorCode, setAuthenticatorCode] = useState('')
  const [authenticatorError, setAuthenticatorError] = useState('')
  const [authenticatorBusy, setAuthenticatorBusy] = useState(false)
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [loggingOut, setLoggingOut] = useState(false)
  const heroPatternRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let active = true
    Promise.allSettled([usersAPI.me(), testsAPI.getMyResults()]).then(([profileResult, historyResult]) => {
      if (!active) return

      const errors: string[] = []
      if (profileResult.status === 'fulfilled') {
        setUser(profileResult.value)
        setForm(createProfileForm(profileResult.value))
        session.save(profileResult.value)
      } else {
        console.error('Failed to load student profile:', profileResult.reason)
        errors.push('Profile details could not be refreshed.')
      }

      if (historyResult.status === 'fulfilled') {
        setResults([...historyResult.value].sort((a, b) => new Date(b.attemptedAt).getTime() - new Date(a.attemptedAt).getTime()))
      } else {
        console.error('Failed to load student test history:', historyResult.reason)
        errors.push('Learning statistics could not be loaded.')
      }

      setLoadErrors(errors)
      setLoading(false)
    })

    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!editing) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        setForm(createProfileForm(user))
        setEditing(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [editing, saving, user])

  const averagePercentile = useMemo(() => {
    const values = results.map(result => finiteNumber(result.percentile)).filter((value): value is number => value !== null)
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
  }, [results])

  const accuracyData = useMemo(() => results.reduce((totals, result) => {
    const correct = finiteNumber(result.correct)
    const incorrect = finiteNumber(result.incorrect)
    if (correct === null || incorrect === null) return totals
    return { correct: totals.correct + Math.max(0, correct), attempted: totals.attempted + Math.max(0, correct) + Math.max(0, incorrect) }
  }, { correct: 0, attempted: 0 }), [results])
  const overallAccuracy = accuracyData.attempted ? accuracyData.correct / accuracyData.attempted * 100 : null
  const questionsSolved = results.reduce((total, result) => total + getQuestionCount(result), 0)
  const scorePercentages = results
    .filter(result => Number.isFinite(result.score) && Number.isFinite(result.totalMarks) && result.totalMarks > 0)
    .map(result => Math.max(0, Math.min(100, result.score / result.totalMarks * 100)))
  const averageScore = scorePercentages.length
    ? scorePercentages.reduce((sum, score) => sum + score, 0) / scorePercentages.length
    : null
  const highestScore = scorePercentages.length ? Math.max(...scorePercentages) : null
  const studyStreak = getCurrentStreak(results)
  const chartResults = [...results].slice(0, 7).reverse()
  const subjects = useMemo(() => {
    const totals = new Map<string, { score: number; max: number }>()
    results.forEach(result => result.subjectWiseScores?.forEach(item => {
      const current = totals.get(item.subject) || { score: 0, max: 0 }
      totals.set(item.subject, { score: current.score + item.score, max: current.max + item.maxScore })
    }))
    return [...totals.entries()]
      .map(([subject, value]) => ({ subject, percentage: value.max > 0 ? Math.max(0, Math.min(100, value.score / value.max * 100)) : 0 }))
      .filter(item => item.subject && Number.isFinite(item.percentage))
      .sort((a, b) => b.percentage - a.percentage)
  }, [results])

  const filteredResults = results
    .filter(result => `${result.testName} ${result.subject}`.toLowerCase().includes(query.trim().toLowerCase()))
    .slice(0, 5)

  const achievements = getAchievementBadges(results)
  const earnedAchievementCount = achievements.filter(achievement => achievement.earned).length

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const cleanName = form.name.trim()
    const batch = Number(form.batch)
    if (!cleanName) {
      setMessage('Enter your full name.')
      return
    }
    if (!Number.isInteger(batch) || batch <= 0) {
      setMessage('Enter a valid academic batch year.')
      return
    }

    setSaving(true)
    setMessage('')
    try {
      const response = await usersAPI.updateProfile({
        ...form,
        name: cleanName,
        batch,
        examType: form.examType || null,
        guardianEmail: form.guardianEmail.trim() || null,
      })
      setUser(response.user)
      setForm(createProfileForm(response.user))
      session.save(response.user)
      setEditing(false)
      setMessage('Your profile has been updated.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to save your profile. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  const cancelEdit = () => {
    setForm(createProfileForm(user))
    setMessage('')
    setEditing(false)
  }

  const handlePhotoChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPhotoError('Choose a JPG, PNG, or WebP image.')
      return
    }
    setPhotoError('')
    setCropImage(URL.createObjectURL(file))
  }

  const handleCroppedPhoto = async (file: File) => {
    if (cropImage) URL.revokeObjectURL(cropImage)
    setCropImage(null)
    setPhotoUploading(true)
    setPhotoError('')
    try {
      const response = await usersAPI.uploadMyPhoto(file)
      setUser(current => current ? { ...current, photo: response.photoUrl } : current)
      const savedUser = session.get<AuthUser>()
      if (savedUser) session.save({ ...savedUser, photo: response.photoUrl })
      setMessage('Your profile photo has been updated.')
    } catch (error) {
      console.error('Failed to upload profile photo:', error)
      setPhotoError(error instanceof Error ? error.message : 'Photo upload failed. Please try again.')
    } finally {
      setPhotoUploading(false)
    }
  }

  const cancelCrop = () => {
    if (cropImage) URL.revokeObjectURL(cropImage)
    setCropImage(null)
  }

  const exportResults = () => {
    const escapeCsv = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`
    const rows = [
      ['Test', 'Subject', 'Score', 'Percentile', 'Date'],
      ...results.map(result => [
        result.testName,
        result.subject,
        `${result.score}/${result.totalMarks}`,
        result.percentile,
        formatDate(result.attemptedAt),
      ]),
    ]
    const csv = rows.map(row => row.map(escapeCsv).join(',')).join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'cet-test-history.csv'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const updatePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setPasswordError('')
    setPasswordMessage('')
    if (newPassword.length < 8) {
      setPasswordError('Use at least 8 characters for your new password.')
      return
    }
    setPasswordSaving(true)
    try {
      await usersAPI.resetPassword(newPassword)
      setNewPassword('')
      setPasswordOpen(false)
      setPasswordMessage('Your password has been updated.')
    } catch (error) {
      setPasswordError(error instanceof Error ? error.message : 'Unable to update your password. Please try again.')
    } finally {
      setPasswordSaving(false)
    }
  }

  const startAuthenticatorSetup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setAuthenticatorError('')
    setAuthenticatorBusy(true)
    try {
      setAuthenticatorSetup(await authAPI.startAuthenticatorSetup(authenticatorPassword))
      setAuthenticatorPassword('')
    } catch (error) {
      setAuthenticatorError(error instanceof Error ? error.message : 'Unable to start authenticator setup.')
    } finally {
      setAuthenticatorBusy(false)
    }
  }

  const enableAuthenticator = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!authenticatorSetup) return
    setAuthenticatorError('')
    setAuthenticatorBusy(true)
    try {
      const result = await authAPI.verifyAuthenticatorSetup(authenticatorSetup.challengeToken, authenticatorCode)
      setUser(current => {
        if (!current) return current
        const updated = { ...current, totpEnabled: true }
        session.save(updated)
        return updated
      })
      setRecoveryCodes(result.backupCodes)
      setAuthenticatorSetup(null)
      setAuthenticatorMode(null)
      setAuthenticatorCode('')
    } catch (error) {
      setAuthenticatorError(error instanceof Error ? error.message : 'Unable to verify the authenticator code.')
    } finally {
      setAuthenticatorBusy(false)
    }
  }

  const disableAuthenticator = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setAuthenticatorError('')
    setAuthenticatorBusy(true)
    try {
      await authAPI.disableAuthenticator(authenticatorPassword, authenticatorCode)
      setUser(current => {
        if (!current) return current
        const updated = { ...current, totpEnabled: false }
        session.save(updated)
        return updated
      })
      setAuthenticatorPassword('')
      setAuthenticatorCode('')
      setAuthenticatorMode(null)
    } catch (error) {
      setAuthenticatorError(error instanceof Error ? error.message : 'Unable to disable authenticator protection.')
    } finally {
      setAuthenticatorBusy(false)
    }
  }

  const cancelAuthenticatorSetup = async () => {
    if (authenticatorSetup) {
      setAuthenticatorBusy(true)
      try {
        await authAPI.cancelAuthenticatorSetup(authenticatorSetup.challengeToken)
      } catch (error) {
        setAuthenticatorError(error instanceof Error ? error.message : 'Unable to cancel authenticator setup.')
        setAuthenticatorBusy(false)
        return
      }
      setAuthenticatorBusy(false)
    }
    setAuthenticatorSetup(null)
    setAuthenticatorPassword('')
    setAuthenticatorCode('')
    setAuthenticatorError('')
    setAuthenticatorMode(null)
  }

  const openAuthenticatorSettings = () => {
    setAuthenticatorMode(user?.totpEnabled ? 'disable' : 'enable')
    setAuthenticatorPassword('')
    setAuthenticatorCode('')
    setAuthenticatorError('')
    setRecoveryCodes([])
  }

  const logout = async () => {
    setLoggingOut(true)
    window.dispatchEvent(new CustomEvent('app:loading', { detail: true }))
    try {
      await authAPI.logout()
    } catch (error) {
      console.warn('Logout request failed; clearing the local session.', error)
    } finally {
      session.clear()
      window.dispatchEvent(new CustomEvent('app:loading', { detail: false }))
      onNavigate?.('signin')
      setLoggingOut(false)
    }
  }

  const username = user?.mhcetId || user?.email?.split('@')[0] || 'Student'
  const accountStatus = user?.status === 'approved' ? 'Active member' : user?.status || 'Account'
  const userPhoto = user?.photo

  const moveHeroPattern = (event: MouseEvent<HTMLElement>) => {
    const pattern = heroPatternRef.current
    const bounds = event.currentTarget.getBoundingClientRect()
    if (!pattern || !bounds.width || !bounds.height) return

    const x = ((event.clientX - bounds.left) / bounds.width - 0.5) * 2
    const y = ((event.clientY - bounds.top) / bounds.height - 0.5) * 2
    pattern.style.setProperty('--pointer-near-x', `${(-x * 18).toFixed(1)}px`)
    pattern.style.setProperty('--pointer-near-y', `${(-y * 12).toFixed(1)}px`)
    pattern.style.setProperty('--pointer-far-x', `${(-x * 9).toFixed(1)}px`)
    pattern.style.setProperty('--pointer-far-y', `${(-y * 6).toFixed(1)}px`)
  }

  const resetHeroPattern = () => {
    const pattern = heroPatternRef.current
    if (!pattern) return
    pattern.style.setProperty('--pointer-near-x', '0px')
    pattern.style.setProperty('--pointer-near-y', '0px')
    pattern.style.setProperty('--pointer-far-x', '0px')
    pattern.style.setProperty('--pointer-far-y', '0px')
  }

  return (
    <div className="settings-root settings-profile-root">
      {cropImage && (
        <ImageCropModal
          image={cropImage}
          onCancel={cancelCrop}
          onConfirm={handleCroppedPhoto}
          title="Adjust your profile photo"
          confirmLabel="Save photo"
        />
      )}

      <main className="settings-profile-workspace">
        <header className="profile-toolbar">
          <button
            type="button"
            className="profile-mobile-menu-btn"
            onClick={onOpenMobileNav}
            aria-label="Open navigation menu"
            aria-expanded={mobileNavOpen}
            aria-controls="student-navigation-drawer"
          >
            <span className="material-symbols-outlined">menu</span>
          </button>
          <label className="profile-search">
            <span className="material-symbols-outlined" aria-hidden="true">search</span>
            <input
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder="Search recent tests"
              aria-label="Search recent tests"
            />
          </label>
          <button type="button" className="profile-export" onClick={exportResults} disabled={!results.length}>
            <span className="material-symbols-outlined" aria-hidden="true">download</span>
            Export results
          </button>
          <button
            type="button"
            className="profile-export profile-export--subtle"
            onClick={() => window.dispatchEvent(new CustomEvent('cet:open-qr'))}
            title="Open the portal on your phone or use the QR scanner"
          >
            <span className="material-symbols-outlined" aria-hidden="true">qr_code_2</span>
            Phone QR
          </button>
        </header>

        {loadErrors.map(error => <p className="profile-load-error" role="status" key={error}>{error}</p>)}
        {message && <p className="profile-save-message" role="status">{message}</p>}

        <section
          className="profile-hero"
          aria-labelledby="student-profile-title"
          onMouseMove={moveHeroPattern}
          onMouseLeave={resetHeroPattern}
        >
          <div className="profile-hero-pattern" ref={heroPatternRef} aria-hidden="true" />
          <div className="profile-hero-copy">
            <div className="profile-photo-wrap">
              {userPhoto
                ? <img src={userPhoto} alt={`${user?.name || 'Student'} profile`} />
                : <div className="profile-avatar-fallback" aria-label={`${getInitials(user?.name || 'Student')} avatar`}>{getInitials(user?.name || 'Student')}</div>}
              <label className="profile-photo-btn" title="Update profile photo">
                <span className="material-symbols-outlined" aria-hidden="true">photo_camera</span>
                <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhotoChange} disabled={photoUploading} aria-label="Upload profile photo" />
              </label>
            </div>
            <div className="profile-hero-identity">
              <p className="profile-kicker">CET NOVA student profile</p>
              <h1 id="student-profile-title">{user?.name || 'Student profile'}</h1>
              <p className="profile-hero-email">{user?.email || 'Email unavailable'}</p>
              <div className="profile-hero-meta">
                <span><span className="material-symbols-outlined" aria-hidden="true">alternate_email</span>{username}</span>
                <span><span className="material-symbols-outlined" aria-hidden="true">badge</span>{user?.mhcetId || 'Student ID pending'}</span>
                <span><span className="material-symbols-outlined" aria-hidden="true">calendar_month</span>Member since {formatDate(user?.createdAt)}</span>
              </div>
            </div>
          </div>
          <div className="profile-hero-actions">
            <span className="profile-membership-badge"><span className="material-symbols-outlined" aria-hidden="true">verified</span>{accountStatus}</span>
            <button type="button" className="profile-edit-btn" onClick={() => { setMessage(''); setEditing(true) }}>
              <span className="material-symbols-outlined" aria-hidden="true">edit</span>Edit profile
            </button>
          </div>
          {photoUploading && <p className="profile-photo-status" role="status">Uploading photo…</p>}
          {photoError && <p className="profile-photo-error" role="alert">{photoError}</p>}
        </section>

        <div className="profile-page-content">
          <section className="profile-stat-grid" aria-label="Learning statistics">
            <article className="profile-stat-card">
              <span className="profile-stat-icon"><span className="material-symbols-outlined" aria-hidden="true">assignment_turned_in</span></span>
              <small>Mock tests</small><strong>{loading ? '—' : results.length}</strong><span>Completed attempts</span>
            </article>
            <article className="profile-stat-card">
              <span className="profile-stat-icon profile-stat-icon--purple"><span className="material-symbols-outlined" aria-hidden="true">quiz</span></span>
              <small>Questions solved</small><strong>{loading ? '—' : questionsSolved.toLocaleString()}</strong><span>Across submitted tests</span>
            </article>
            <article className="profile-stat-card">
              <span className="profile-stat-icon profile-stat-icon--green"><span className="material-symbols-outlined" aria-hidden="true">track_changes</span></span>
              <small>Answer accuracy</small><strong>{overallAccuracy === null ? '—' : `${overallAccuracy.toFixed(1)}%`}</strong><span>{accuracyData.attempted ? `${accuracyData.attempted.toLocaleString()} answered questions` : 'No answer breakdown available'}</span>
            </article>
            <article className="profile-stat-card">
              <span className="profile-stat-icon profile-stat-icon--amber"><span className="material-symbols-outlined" aria-hidden="true">trending_up</span></span>
              <small>Average score</small><strong>{averageScore === null ? '—' : `${averageScore.toFixed(1)}%`}</strong><span>Normalized across tests</span>
            </article>
            <article className="profile-stat-card">
              <span className="profile-stat-icon profile-stat-icon--blue"><span className="material-symbols-outlined" aria-hidden="true">military_tech</span></span>
              <small>Highest score</small><strong>{highestScore === null ? '—' : `${highestScore.toFixed(1)}%`}</strong><span>Best recorded result</span>
            </article>
            <article className="profile-stat-card">
              <span className="profile-stat-icon profile-stat-icon--orange"><span className="material-symbols-outlined" aria-hidden="true">local_fire_department</span></span>
              <small>Study streak</small><strong>{loading ? '—' : `${studyStreak} ${studyStreak === 1 ? 'day' : 'days'}`}</strong><span>Consecutive test days</span>
            </article>
          </section>

          <div className="profile-dashboard-grid">
            <div className="profile-dashboard-column">
              <section className="profile-card profile-detail-card">
                <div className="profile-card-heading">
                  <div><p className="profile-section-kicker">Your account</p><h2>Personal details</h2></div>
                  <span className="profile-card-heading-icon"><span className="material-symbols-outlined" aria-hidden="true">person</span></span>
                </div>
                <dl className="profile-detail-list">
                  <div><dt>Email address</dt><dd>{user?.email || '—'}</dd></div>
                  <div><dt>Phone number</dt><dd>{user?.phone || 'Not added'}</dd></div>
                  <div><dt>Student ID</dt><dd>{user?.mhcetId || 'Not assigned'}</dd></div>
                  <div><dt>Joined CET NOVA</dt><dd>{formatDate(user?.createdAt)}</dd></div>
                </dl>
              </section>

              <section className="profile-card profile-detail-card">
                <div className="profile-card-heading">
                  <div><p className="profile-section-kicker">Learning path</p><h2>Academic information</h2></div>
                  <span className="profile-card-heading-icon profile-card-heading-icon--purple"><span className="material-symbols-outlined" aria-hidden="true">school</span></span>
                </div>
                <dl className="profile-detail-list">
                  <div><dt>Learning center</dt><dd>{user?.branch || 'Not set'}</dd></div>
                  <div><dt>Academic batch</dt><dd>{user?.batch || 'Not set'}</dd></div>
                  <div><dt>Exam category</dt><dd>{user?.examType || 'Not set'}</dd></div>
                </dl>
              </section>

              <section className="profile-card profile-security-card">
                <div className="profile-card-heading">
                  <div><p className="profile-section-kicker">Account protection</p><h2>Security</h2></div>
                  <span className="profile-card-heading-icon profile-card-heading-icon--green"><span className="material-symbols-outlined" aria-hidden="true">shield</span></span>
                </div>
                <div className="profile-security-row">
                  <span className="material-symbols-outlined" aria-hidden="true">mark_email_read</span>
                  <div><strong>Email verification</strong><small>Verification status is not recorded by this account service.</small></div>
                  <span className="profile-neutral-status">Not tracked</span>
                </div>
                <div className="profile-security-row">
                  <span className="material-symbols-outlined" aria-hidden="true">phonelink_lock</span>
                  <div>
                    <strong>Google Authenticator</strong>
                    <small>{user?.role === 'admin'
                      ? 'Authenticator protection is required for administrator accounts.'
                      : 'Use a time-based code when signing in. You can turn this protection on or off.'}</small>
                  </div>
                  {user?.role === 'admin' ? (
                    <span className="profile-neutral-status">Required</span>
                  ) : (
                    <div className="profile-authenticator-controls">
                      <span className={`profile-neutral-status${user?.totpEnabled ? ' profile-authenticator-on' : ''}`}>
                        {loading ? 'Checking…' : user?.totpEnabled ? 'On' : 'Off'}
                      </span>
                      <button
                        type="button"
                        className="profile-text-button"
                        onClick={openAuthenticatorSettings}
                        disabled={loading || authenticatorBusy}
                      >
                        {user?.totpEnabled ? 'Turn off' : 'Turn on'}
                      </button>
                    </div>
                  )}
                </div>
                {authenticatorMode === 'enable' && !authenticatorSetup && (
                  <form className="profile-mfa-form" onSubmit={startAuthenticatorSetup}>
                    <label htmlFor="profile-authenticator-password">Current password</label>
                    <input
                      id="profile-authenticator-password"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={authenticatorPassword}
                      onChange={event => setAuthenticatorPassword(event.target.value)}
                    />
                    <p>Confirm your password to generate a QR code. The code expires after five minutes.</p>
                    {authenticatorError && <p className="profile-form-error" role="alert">{authenticatorError}</p>}
                    <div className="profile-mfa-actions">
                      <button type="button" className="profile-secondary-btn" onClick={cancelAuthenticatorSetup} disabled={authenticatorBusy}>Cancel</button>
                      <button className="profile-primary-btn" type="submit" disabled={authenticatorBusy}>
                        {authenticatorBusy ? 'Preparing…' : 'Continue'}
                      </button>
                    </div>
                  </form>
                )}
                {authenticatorMode === 'enable' && authenticatorSetup && (
                  <div className="profile-mfa-form">
                    <p>Scan this QR code with Google Authenticator, then enter the six-digit code it displays.</p>
                    <img className="profile-authenticator-qr" src={authenticatorSetup.qrCodeDataUrl} alt="Authenticator setup QR code" />
                    <p className="profile-authenticator-secret">Can’t scan it? Enter this key manually: <strong>{authenticatorSetup.manualSecret}</strong></p>
                    <form onSubmit={enableAuthenticator}>
                      <label htmlFor="profile-authenticator-setup-code">Authenticator code</label>
                      <input
                        id="profile-authenticator-setup-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="[0-9]{6}"
                        maxLength={6}
                        required
                        value={authenticatorCode}
                        onChange={event => setAuthenticatorCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                      />
                      {authenticatorError && <p className="profile-form-error" role="alert">{authenticatorError}</p>}
                      <div className="profile-mfa-actions">
                        <button type="button" className="profile-secondary-btn" onClick={cancelAuthenticatorSetup} disabled={authenticatorBusy}>Cancel setup</button>
                        <button className="profile-primary-btn" type="submit" disabled={authenticatorBusy || authenticatorCode.length !== 6}>
                          {authenticatorBusy ? 'Verifying…' : 'Verify and turn on'}
                        </button>
                      </div>
                    </form>
                  </div>
                )}
                {authenticatorMode === 'disable' && (
                  <form className="profile-mfa-form" onSubmit={disableAuthenticator}>
                    <label htmlFor="profile-authenticator-disable-password">Current password</label>
                    <input
                      id="profile-authenticator-disable-password"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={authenticatorPassword}
                      onChange={event => setAuthenticatorPassword(event.target.value)}
                    />
                    <label htmlFor="profile-authenticator-disable-code">Authenticator or recovery code</label>
                    <input
                      id="profile-authenticator-disable-code"
                      type="text"
                      autoComplete="one-time-code"
                      maxLength={64}
                      required
                      value={authenticatorCode}
                      onChange={event => setAuthenticatorCode(event.target.value)}
                    />
                    <p>Confirm your password and a current authenticator code to turn off two-step sign-in.</p>
                    {authenticatorError && <p className="profile-form-error" role="alert">{authenticatorError}</p>}
                    <div className="profile-mfa-actions">
                      <button type="button" className="profile-secondary-btn" onClick={cancelAuthenticatorSetup} disabled={authenticatorBusy}>Cancel</button>
                      <button className="profile-primary-btn" type="submit" disabled={authenticatorBusy}>
                        {authenticatorBusy ? 'Turning off…' : 'Turn off authenticator'}
                      </button>
                    </div>
                  </form>
                )}
                {recoveryCodes.length > 0 && (
                  <div className="profile-recovery-codes" role="status">
                    <strong>Save your recovery codes now</strong>
                    <p>Each code can be used once if you lose access to your authenticator. They won’t be shown again.</p>
                    <ul>{recoveryCodes.map(code => <li key={code}>{code}</li>)}</ul>
                    <button type="button" className="profile-secondary-btn" onClick={() => setRecoveryCodes([])}>Done</button>
                  </div>
                )}
                <div className="profile-security-row">
                  <span className="material-symbols-outlined" aria-hidden="true">lock</span>
                  <div><strong>Password</strong><small>Choose a new password for your CET NOVA account.</small></div>
                  <button type="button" className="profile-text-button" onClick={() => { setPasswordError(''); setPasswordMessage(''); setPasswordOpen(open => !open) }}>
                    {passwordOpen ? 'Cancel' : 'Change'}
                  </button>
                </div>
                {passwordOpen && (
                  <form className="profile-password-form" onSubmit={updatePassword}>
                    <label htmlFor="profile-new-password">New password</label>
                    <input
                      id="profile-new-password"
                      type="password"
                      autoComplete="new-password"
                      minLength={8}
                      required
                      value={newPassword}
                      onChange={event => setNewPassword(event.target.value)}
                    />
                    <p>Use at least 8 characters. Your password is never displayed here.</p>
                    {passwordError && <p className="profile-form-error" role="alert">{passwordError}</p>}
                    <button className="profile-primary-btn" type="submit" disabled={passwordSaving}>
                      {passwordSaving ? 'Updating…' : 'Update password'}
                    </button>
                  </form>
                )}
                {passwordMessage && <p className="profile-inline-success" role="status">{passwordMessage}</p>}
                <button type="button" className="profile-logout-btn" onClick={logout} disabled={loggingOut}>
                  <span className="material-symbols-outlined" aria-hidden="true">logout</span>
                  {loggingOut ? 'Signing out…' : 'Log out'}
                </button>
              </section>
            </div>

            <div className="profile-dashboard-column">
              <section className="profile-card profile-progress-card">
                <div className="profile-card-heading">
                  <div><p className="profile-section-kicker">Performance</p><h2>Overall progress</h2></div>
                  <span className="profile-period-label">From completed tests</span>
                </div>
                <div className="profile-progress-summary">
                  <div className="profile-progress-ring" style={{ '--progress-value': `${averagePercentile ?? 0}%` } as CSSProperties}>
                    <div><strong>{averagePercentile === null ? '—' : `${averagePercentile.toFixed(0)}%`}</strong><span>Avg. percentile</span></div>
                  </div>
                  <div className="profile-progress-copy">
                    <strong>{results.length ? 'Keep building your momentum' : 'Your progress starts here'}</strong>
                    <p>{results.length ? `Your average percentile is based on ${results.length} completed ${results.length === 1 ? 'test' : 'tests'}.` : 'Complete a mock test to see your real performance insights.'}</p>
                    <button type="button" className="profile-text-button" onClick={() => onNavigate?.('mocktests')}>Explore mock tests<span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></button>
                  </div>
                </div>
              </section>

              <section className="profile-card profile-trend-card">
                <div className="profile-card-heading">
                  <div><p className="profile-section-kicker">Your results</p><h2>Score trends</h2></div>
                  <span className="profile-period-label">{results.length} {results.length === 1 ? 'attempt' : 'attempts'}</span>
                </div>
                {chartResults.length ? (
                  <div className="profile-chart" role="img" aria-label={`Score trend across the latest ${chartResults.length} completed tests`}>
                    {chartResults.map((result, index) => {
                      const score = result.totalMarks > 0 ? Math.max(0, Math.min(100, result.score / result.totalMarks * 100)) : 0
                      return (
                        <div className="profile-chart-column" key={result._id} title={`${result.testName}: ${score.toFixed(1)}%`}>
                          <div className="profile-chart-bar-wrap"><div className="profile-chart-bar" style={{ height: `${Math.max(4, score)}%` }} /></div>
                          <small>{index === chartResults.length - 1 ? 'Latest' : `T${index + 1}`}</small>
                        </div>
                      )
                    })}
                  </div>
                ) : <div className="profile-empty">Complete a mock test to see your score trend.</div>}
              </section>

              <section className="profile-card profile-subject-card">
                <div className="profile-card-heading">
                  <div><p className="profile-section-kicker">By subject</p><h2>Subject performance</h2></div>
                </div>
                {subjects.length ? subjects.map(subject => (
                  <div className="profile-subject-row" key={subject.subject}>
                    <div><strong>{subject.subject}</strong><span>{subject.percentage.toFixed(0)}%</span></div>
                    <div className="profile-subject-track" role="progressbar" aria-label={`${subject.subject} performance`} aria-valuenow={Math.round(subject.percentage)} aria-valuemin={0} aria-valuemax={100}>
                      <i style={{ width: `${subject.percentage}%` }} />
                    </div>
                  </div>
                )) : <div className="profile-empty profile-empty--compact">Subject insights appear after a test with subject score data.</div>}
              </section>
            </div>
          </div>

          <section className="profile-card profile-activity-card">
            <div className="profile-card-heading">
              <div><p className="profile-section-kicker">Your learning journey</p><h2>Recent activity</h2></div>
              <button type="button" className="profile-text-button" onClick={() => onNavigate?.('results')}>View all<span className="material-symbols-outlined" aria-hidden="true">arrow_forward</span></button>
            </div>
            {filteredResults.length ? (
              <div className="profile-activity-list">
                {filteredResults.map(result => (
                  <article className="profile-activity-item" key={result._id}>
                    <span className="profile-activity-icon"><span className="material-symbols-outlined" aria-hidden="true">task_alt</span></span>
                    <div className="profile-activity-copy">
                      <strong>{result.testName || 'Mock test'} completed</strong>
                      <span>{result.subject || 'All subjects'} · {formatAttemptDate(result.attemptedAt)}</span>
                    </div>
                    <strong className="profile-activity-score">{Math.round(result.score)}<small>/{result.totalMarks}</small></strong>
                    <span className="profile-activity-status">Completed</span>
                  </article>
                ))}
              </div>
            ) : <div className="profile-empty profile-empty--compact">{query ? 'No completed tests match your search.' : 'Your completed mock tests will appear here.'}</div>}
          </section>

          <section className="profile-card profile-achievements-card">
            <div className="profile-card-heading">
              <div><p className="profile-section-kicker">Milestones</p><h2>Achievement badges</h2></div>
              <span className="profile-badge-count" aria-label={`${loading ? 'Loading' : earnedAchievementCount} of 25 badges earned`}>
                {loading ? '—' : earnedAchievementCount}<span> / 25 earned</span>
              </span>
            </div>
            <p className="profile-badge-caption">Badges use your recorded activity. Rank and cross-batch awards need verified data.</p>
            <div className="profile-achievement-grid">
              {achievements.map(achievement => (
                <article
                  className={`profile-achievement${achievement.earned ? ' is-earned' : ' is-locked'}${achievement.requiresLeaderboard ? ' is-leaderboard-pending' : ''}`}
                  key={achievement.id}
                >
                  <span className="profile-achievement-art">
                    <img
                      src={`${import.meta.env.BASE_URL}achievement-badges/${achievement.id}.webp`}
                      alt={`${achievement.title}: ${achievement.detail}`}
                      loading="lazy"
                      decoding="async"
                    />
                    {!achievement.earned && <span className="material-symbols-outlined profile-achievement-lock" aria-hidden="true">lock</span>}
                  </span>
                  <span className={`profile-achievement-status${achievement.earned ? ' is-earned' : ''}`}>
                    {achievement.earned
                      ? 'Earned'
                      : achievement.requiresLeaderboard
                        ? 'Rankings pending'
                        : achievement.pendingReason === 'batch-history'
                          ? 'Batch data pending'
                          : achievement.pendingReason === 'other-badges'
                            ? 'Other badges required'
                            : 'Locked'}
                  </span>
                </article>
              ))}
            </div>
          </section>
        </div>
      </main>

      {editing && (
        <div className="profile-modal-overlay" onMouseDown={event => { if (event.target === event.currentTarget && !saving) cancelEdit() }}>
          <section className="profile-edit-modal" role="dialog" aria-modal="true" aria-labelledby="profile-edit-title">
            <header className="profile-modal-header">
              <div><p className="profile-section-kicker">Account settings</p><h2 id="profile-edit-title">Edit your profile</h2></div>
              <button type="button" className="profile-modal-close" onClick={cancelEdit} disabled={saving} aria-label="Close edit profile">×</button>
            </header>
            <p className="profile-modal-intro">Keep your personal and academic information up to date.</p>
            <form className="profile-edit-form" onSubmit={saveProfile}>
              <label>Full name<input value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} maxLength={100} autoComplete="name" required /></label>
              <label>Email address<input value={user?.email || ''} readOnly aria-readonly="true" /><small>Email changes are managed by account support.</small></label>
              <label>Phone number<input type="tel" value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} maxLength={20} autoComplete="tel" /></label>
              <label>Learning center<select value={form.branch} onChange={event => setForm({ ...form, branch: event.target.value })} required><option value="" disabled>Select a center</option><option value="Byculla">Byculla</option><option value="Worli">Worli</option><option value="Prabhadevi">Prabhadevi</option></select></label>
              <label>Academic batch<input type="number" value={form.batch} onChange={event => setForm({ ...form, batch: event.target.value })} min={2000} max={2100} step={1} required /></label>
              <label>Exam category<select value={form.examType} onChange={event => setForm({ ...form, examType: event.target.value })}><option value="">Not set</option><option value="PCM">PCM</option><option value="PCB">PCB</option><option value="PCMB">PCMB</option></select></label>
              <label className="profile-edit-form-wide">Parent or guardian email<input type="email" value={form.guardianEmail} onChange={event => setForm({ ...form, guardianEmail: event.target.value })} autoComplete="email" /><small>Only used for result notifications if you consent and an administrator enables them.</small></label>
              <label className="profile-parent-consent profile-edit-form-wide"><input type="checkbox" checked={form.parentResultEmailConsent} onChange={event => setForm({ ...form, parentResultEmailConsent: event.target.checked })} />I consent to CET NOVA sending result summaries to this parent or guardian.</label>
              {message && <p className="profile-form-error profile-edit-form-wide" role="alert">{message}</p>}
              <div className="profile-modal-actions profile-edit-form-wide">
                <button type="button" className="profile-secondary-btn" onClick={cancelEdit} disabled={saving}>Cancel</button>
                <button className="profile-primary-btn" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}
