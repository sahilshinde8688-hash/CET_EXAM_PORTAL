import { lazy, startTransition, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { Chart as ChartInstance } from 'chart.js'
import { adminDashboardAPI, authAPI, session, usersAPI, AuthUser, type TestResult } from '../lib/api'
import { BRAND_COLORS, THEME_CHANGE_EVENT } from '../theme'
import ThemeToggle from './ThemeToggle'
import { supabase } from '../lib/supabaseClient'
import ExamIntegrityAlerts from './ExamIntegrityAlerts'
const StudentProfile = lazy(() => import('./StudentProfile'))
const QuestionBank = lazy(() => import('./QuestionBank'))
const AdminMockTests = lazy(() => import('./AdminMockTests'))
const AdminAnalysis = lazy(() => import('./AdminAnalysis'))
const AdminSettings = lazy(() => import('./AdminSettings'))
const SuperAdminPanel = lazy(() => import('./SuperAdminPanel'))
const AdminExamReports = lazy(() => import('./AdminExamReports'))
import '../admin.css'
import '../testInterface.css'
import '../questionBank.css'
import '../adminPanelTheme.css'

type Page = 'signin' | 'dashboard' | 'mocktests' | 'results' | 'analytics' | 'settings' | 'integrity' | 'admin'
type AdminView = 'overview' | 'registrations' | 'students' | 'questions' | 'mocktests' | 'reports' | 'analytics' | 'settings' | 'superadmin'

const adminPathToView = (pathname: string): AdminView => {
  if (pathname === '/admin/mock-tests') return 'mocktests'
  if (pathname === '/admin/exam-reports') return 'reports'
  if (pathname === '/admin/registrations') return 'registrations'
  if (pathname === '/admin/students') return 'students'
  if (pathname === '/admin/question-bank') return 'questions'
  if (pathname === '/admin/analytics') return 'analytics'
  if (pathname === '/admin/settings') return 'settings'
  if (pathname === '/admin/super-admin') return 'superadmin'
  return 'overview'
}

const adminViewToPath = (view: AdminView) => `/admin/${view === 'overview' ? 'dashboard' : view === 'mocktests' ? 'mock-tests' : view === 'reports' ? 'exam-reports' : view === 'questions' ? 'question-bank' : view === 'superadmin' ? 'super-admin' : view}`

interface AdminDashboardProps {
  onNavigate?: (page: Page | string) => void
  onLogout?: () => void
}

/* ─────────────────────────────────────────
  Dashboard Data
───────────────────────────────────────── */
type DashboardActivity = { icon: string; cls: string; title: string; sub: string; time: string }
const QUICK = [
  { icon: 'assignment_ind', label: 'Manage Faculty' },
  { icon: 'backup', label: 'Upload Data' },
  { icon: 'mail', label: 'Send Alerts' },
  { icon: 'settings_suggest', label: 'Server Settings' },
]
const NAV = [
  { icon: 'dashboard', label: 'Dashboard', view: 'overview' as AdminView },
  { icon: 'quiz', label: 'Mock Tests', view: 'mocktests' as AdminView },
  { icon: 'assessment', label: 'EXAM REPORTS', view: 'reports' as AdminView },
  { icon: 'how_to_reg', label: 'Registrations', view: 'registrations' as AdminView },
  { icon: 'group', label: 'Students', view: 'students' as AdminView },
  { icon: 'menu_book', label: 'Question Bank', view: 'questions' as AdminView },
  { icon: 'analytics', label: 'Analytics', view: 'analytics' as AdminView },
  { icon: 'settings', label: 'Settings', view: null },
]

/* ─────────────────────────────────────────
  Registered Students — LIVE DATA
───────────────────────────────────────── */
function RegisteredStudents({ onViewProfile, admin }: { onViewProfile: (id: string) => void; admin: AuthUser | null }) {
  const [students, setStudents] = useState<AuthUser[]>([])
  const [loading, setLoading] = useState(true)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [resending, setResending] = useState<string | null>(null)
  const [uploading, setUploading] = useState<string | null>(null)
  const [updatingClass, setUpdatingClass] = useState<string | null>(null)
  const [toast, setToast] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const isSuperAdmin = admin?.role === 'admin' && admin.adminRole === 'Super Admin'
  const [branchFilter, setBranchFilter] = useState(
    isSuperAdmin ? 'All' : (admin?.branch || 'All')
  )
  const [classFilter, setClassFilter] = useState('All')
  const [batchFilter, setBatchFilter] = useState('All')
  const [studentPage, setStudentPage] = useState(1)
  const [studentTotal, setStudentTotal] = useState(0)
  const [studentLoadError, setStudentLoadError] = useState('')
  const studentPageSize = 50

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast(''), 3500)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim())
      setStudentPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    setStudentPage(1)
  }, [branchFilter, batchFilter, classFilter])

  const fetchStudents = useCallback(async (refresh = false, active: () => boolean = () => true, signal?: AbortSignal) => {
    try {
      setLoading(true)
      const result = await usersAPI.getPage({
        page: studentPage,
        pageSize: studentPageSize,
        search: debouncedSearch,
        branch: branchFilter,
        batch: batchFilter,
        classLevel: classFilter,
        status: 'approved',
        refresh,
        signal,
      })
      if (!active()) return
      setStudents(result.users)
      setStudentTotal(result.total)
      setStudentLoadError('')
    } catch (error: unknown) {
      if (active()) setStudentLoadError(error instanceof Error ? error.message : 'Failed to load registered students.')
    } finally {
      if (active()) setLoading(false)
    }
  }, [studentPage, debouncedSearch, branchFilter, batchFilter, classFilter])

  useEffect(() => {
    let active = true
    let refreshTimer: number | undefined
    const controller = new AbortController()
    const scheduleRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        void fetchStudents(true, () => active, controller.signal)
      }, 250)
    }
    void fetchStudents(false, () => active, controller.signal)

    window.addEventListener('cet:registration', scheduleRefresh)
    window.addEventListener('storage', scheduleRefresh)
    const channel = supabase
      .channel('realtime_students_list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, scheduleRefresh)
      .subscribe()
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') scheduleRefresh()
    }
    window.addEventListener('focus', refreshOnFocus)

    return () => {
      active = false
      controller.abort()
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      window.removeEventListener('cet:registration', scheduleRefresh)
      window.removeEventListener('storage', scheduleRefresh)
      window.removeEventListener('focus', refreshOnFocus)
      void supabase.removeChannel(channel)
    }
  }, [fetchStudents])

  const distinctBatches = Array.from(new Set([
    '1',
    '2',
    ...students.map(s => String(s.batch || '')).filter(Boolean),
  ])).sort((left, right) => Number(left) - Number(right))

  const handleExportExcel = async () => {
    try {
      const { exportStudentsToExcel } = await import('../lib/exportExcel')
      const allApprovedStudents = await usersAPI.getAll('approved')
      const exportable = allApprovedStudents.filter(student =>
        (batchFilter === 'All' || String(student.batch) === String(batchFilter))
        && (classFilter === 'All' || student.classLevel === classFilter)
        && (branchFilter === 'All' || student.branch === branchFilter)
        && (!search.trim()
          || student.name.toLowerCase().includes(search.trim().toLowerCase())
          || student.email.toLowerCase().includes(search.trim().toLowerCase())
          || (student.mhcetId || '').toLowerCase().includes(search.trim().toLowerCase())),
      )
      await exportStudentsToExcel(exportable, {
        batch: batchFilter === 'All' ? undefined : batchFilter,
        classLevel: classFilter === 'All' ? undefined : classFilter,
        status: 'approved',
      })
      showToast('📥 Students Excel file downloaded successfully!')
    } catch (e: unknown) {
      showToast(`❌ Export failed: ${e instanceof Error ? e.message : 'Export failed'}`)
    }
  }

  const handleResendCredentials = async (id: string) => {
    setResending(id)
    try {
      const res = await usersAPI.resendCredentials(id)
      showToast(`✅ ${res.message}`)
    } catch (e: unknown) {
      showToast(`❌ ${e instanceof Error ? e.message : 'Failed to resend'}`)
    } finally {
      setResending(null)
    }
  }

  const handlePhotoUpload = async (studentId: string, name: string, file: File) => {
    setUploading(studentId)
    try {
      const res = await usersAPI.uploadPhoto(studentId, file)
      showToast(`📸 Photo uploaded for ${name}!`)
      // Update local state with new photo URL
      setStudents(prev => prev.map(s =>
        s._id === studentId ? { ...s, photo: res.photoUrl } : s
      ))
    } catch (e: unknown) {
      showToast(`❌ ${e instanceof Error ? e.message : 'Photo upload failed'}`)
    } finally {
      setUploading(null)
    }
  }

  const handleClassChange = async (studentId: string, classLevel: 'Class 11' | 'Class 12' | null) => {
    setUpdatingClass(studentId)
    try {
      await usersAPI.updateStudent(studentId, { classLevel })
      setStudents(prev => prev.map(student =>
        student._id === studentId ? { ...student, classLevel } : student
      ))
      showToast(classLevel ? `Class updated to ${classLevel}.` : 'Class cleared.')
    } catch (e: unknown) {
      showToast(`❌ ${e instanceof Error ? e.message : 'Failed to update class'}`)
    } finally {
      setUpdatingClass(null)
    }
  }

  const handleDelete = async (id: string, name: string) => {
    setDeleting(id)
    try {
      const result = await usersAPI.delete(id)
      showToast(`${name}: ${result.message}`)
      setStudents(s => s.filter(u => u._id !== id))
      setStudentTotal(total => Math.max(0, total - 1))
    } catch (e: unknown) {
      showToast(`❌ ${e instanceof Error ? e.message : 'Delete failed'}`)
    } finally {
      setDeleting(null)
      setConfirmId(null)
    }
  }

  const fmt = (iso?: string) => {
    if (!iso) return { date: '—', time: '—' }
    const d = new Date(iso)
    return {
      date: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
      time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    }
  }

  const filtered = students
  const pageCount = Math.max(1, Math.ceil(studentTotal / studentPageSize))

  return (
    <div className="rs2-root">
      {toast && <div className="rr-toast">{toast}</div>}

      {/* Header */}
      <div className="rs2-header">
        <div>
          <h2 className="rs2-title">Registered Students</h2>
          <p className="rs2-sub">All approved students — {studentTotal.toLocaleString()} total</p>
        </div>
        <div className="rs2-filters">
          <button
            type="button"
            className="rr-bulk-btn rr-bulk-btn--export"
            onClick={handleExportExcel}
            title="Download Excel file of students batch-wise"
          >
            <span className="material-symbols-outlined">table_view</span>
            Export Excel {classFilter !== 'All' ? `(${classFilter}${batchFilter !== 'All' ? `, Batch ${batchFilter}` : ''})` : batchFilter !== 'All' ? `(Batch ${batchFilter})` : 'Batch-wise'}
          </button>
          <button
            type="button"
            className="rr-bulk-btn"
            onClick={() => void fetchStudents(true)}
            disabled={loading}
            title="Refresh student list"
          >
            <span className="material-symbols-outlined">refresh</span>
            Refresh
          </button>
          <div className="rs2-search-wrap">
            <span className="material-symbols-outlined rs2-search-icon">search</span>
            <input className="rs2-search" placeholder="Search name, email, MHT-CET ID…"
              value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <select className="rs2-select" value={batchFilter} onChange={e => setBatchFilter(e.target.value)} title="Filter by batch">
            <option value="All">All Batches</option>
            {distinctBatches.map(b => (
              <option key={b} value={b}>Batch {b}</option>
            ))}
          </select>
          <select className="rs2-select" value={classFilter} onChange={e => setClassFilter(e.target.value)} title="Filter by class">
            <option value="All">All Classes</option>
            <option value="Class 11">Class 11</option>
            <option value="Class 12">Class 12</option>
          </select>
          <select className="rs2-select" value={branchFilter} onChange={e => setBranchFilter(e.target.value)} disabled={!isSuperAdmin}>
            {isSuperAdmin && <option value="All">All Branches</option>}
            <option value="Byculla">Byculla</option>
            <option value="Worli">Worli</option>
            <option value="Prabhadevi">Prabhadevi</option>
          </select>
        </div>
      </div>

      {studentLoadError && (
        <div className="rr-toast" role="alert">
          {studentLoadError}
          <button type="button" onClick={() => void fetchStudents(true)} disabled={loading}>Retry</button>
        </div>
      )}

      {/* Table */}
      <div className="rr-table-wrap">
        {loading ? (
          <div className="rr-loading"><div className="rr-spinner" /><p>Loading students…</p></div>
        ) : filtered.length === 0 ? (
          <div className="rr-empty">
            <span className="material-symbols-outlined">group_off</span>
            <p>{search || branchFilter !== 'All' ? 'No students match your filters.' : 'No registered students yet.'}</p>
          </div>
        ) : (
          <table className="rr-table">
            <thead>
              <tr className="rr-thead-row">
                <th className="rr-th">#</th>
                <th className="rr-th">PHOTO</th>
                <th className="rr-th">STUDENT NAME</th>
                <th className="rr-th">EMAIL ADDRESS</th>
                <th className="rr-th">MHT-CET ID</th>
                <th className="rr-th">BRANCH</th>
                <th className="rr-th">CLASS / BATCH</th>
                <th className="rr-th">REGISTERED ON</th>
                <th className="rr-th rr-th--right">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s, i) => {
                const dt = fmt(s.createdAt)
                const initial = s.name.charAt(0).toUpperCase()
                const isDel = deleting === s._id
                const isConfirming = confirmId === s._id
                const isUploading = uploading === s._id
                return (
                  <tr key={s._id} className={`rr-tbody-row${isDel ? ' rs2-row--deleting' : ''}`}
                    onClick={() => onViewProfile(s._id)} style={{ cursor: 'pointer' }}>
                    <td className="rr-td rs2-num">{i + 1}</td>

                    {/* Photo cell */}
                    <td className="rr-td" onClick={e => e.stopPropagation()}>
                      <div className="rs2-photo-wrap">
                        {s.photo ? (
                          <img src={s.photo} alt={s.name} className="rs2-photo-img" />
                        ) : (
                          <div className="rs2-photo-placeholder">{initial}</div>
                        )}
                        <label className={`rs2-photo-upload-btn${isUploading ? ' rs2-photo-upload-btn--loading' : ''}`}
                          title="Upload photo">
                          {isUploading
                            ? <div className="rr-btn-spinner" />
                            : <span className="material-symbols-outlined">photo_camera</span>
                          }
                          <input type="file" accept="image/*" className="rs2-photo-input"
                            disabled={isUploading}
                            onChange={e => {
                              const file = e.target.files?.[0]
                              if (file) handlePhotoUpload(s._id, s.name, file)
                              e.target.value = ''
                            }} />
                        </label>
                      </div>
                    </td>

                    <td className="rr-td">
                      <div className="rr-student">
                        <div>
                          <p className="rr-student-name">{s.name}</p>
                          <p className="rr-student-id">{s.phone || '—'}</p>
                        </div>
                      </div>
                    </td>
                    <td className="rr-td rr-td--email">{s.email}</td>
                    <td className="rr-td">
                      <span className="rs2-mhcet-id">{s.mhcetId || '—'}</span>
                    </td>
                    <td className="rr-td"><span className="rr-branch-badge">{s.branch}</span></td>
                    <td className="rr-td">
                      <select
                        className="rs2-select"
                        value={s.classLevel || ''}
                        disabled={updatingClass === s._id}
                        title="Select student class"
                        onClick={e => e.stopPropagation()}
                        onChange={e => {
                          const value = e.target.value
                          void handleClassChange(
                            s._id,
                            value === 'Class 11' || value === 'Class 12' ? value : null,
                          )
                        }}
                      >
                        <option value="">Class not set</option>
                        <option value="Class 11">Class 11</option>
                        <option value="Class 12">Class 12</option>
                      </select>
                      <p className="rr-time">Batch {s.batch || '—'}</p>
                    </td>
                    <td className="rr-td">
                      <p className="rr-date">{dt.date}</p>
                      <p className="rr-time">{dt.time}</p>
                    </td>
                    <td className="rr-td rr-td--right" onClick={e => e.stopPropagation()}>
                      {isConfirming ? (
                        <div className="rs2-confirm-row">
                          <span className="rs2-confirm-txt" title="This permanently deletes the student, test attempts, results, and related records. This cannot be undone.">
                            Delete all data?
                          </span>
                          <button className="rs2-confirm-yes" disabled={isDel}
                            onClick={() => handleDelete(s._id, s.name)}>
                            {isDel ? <div className="rr-btn-spinner" /> : 'Yes'}
                          </button>
                          <button className="rs2-confirm-no" onClick={() => setConfirmId(null)}>No</button>
                        </div>
                      ) : (
                        <div className="rs2-actions">
                          <button className="rs2-view-btn" title="Resend Credentials"
                            disabled={resending === s._id}
                            onClick={() => handleResendCredentials(s._id)}>
                            {resending === s._id ? <div className="rr-btn-spinner" /> : <span className="material-symbols-outlined">forward_to_inbox</span>}
                          </button>
                          <button className="rs2-view-btn" title="View profile"
                            onClick={() => onViewProfile(s._id)}>
                            <span className="material-symbols-outlined">visibility</span>
                          </button>
                          <button className="rs2-delete-btn" title="Delete student"
                            onClick={() => setConfirmId(s._id)}>
                            <span className="material-symbols-outlined">delete</span>
                            Delete
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {!loading && filtered.length > 0 && (
        <div className="rr-table-footer">
          <p className="rr-count">Showing {(studentPage - 1) * studentPageSize + 1}–{(studentPage - 1) * studentPageSize + filtered.length} of {studentTotal.toLocaleString()} students</p>
          <div className="rr-pagination">
            <button type="button" className="rr-bulk-btn" disabled={studentPage <= 1} onClick={() => setStudentPage(page => page - 1)}>Previous</button>
            <span> Page {studentPage} of {pageCount} </span>
            <button type="button" className="rr-bulk-btn" disabled={studentPage >= pageCount} onClick={() => setStudentPage(page => page + 1)}>Next</button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ─────────────────────────────────────────
  Registration Review Page — LIVE DATA
───────────────────────────────────────── */
function RegistrationReview({ admin }: { admin: AuthUser | null }) {
  const isSuperAdmin = admin?.role === 'admin' && admin.adminRole === 'Super Admin'
  const [students, setStudents] = useState<AuthUser[]>([])
  const [stats, setStats] = useState({ pending: 0, approved: 0, rejected: 0 })
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<string[]>([])
  const [actionMsg, setActionMsg] = useState('')
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [isBulkLoading, setIsBulkLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [branchFilter, setBranchFilter] = useState(isSuperAdmin ? 'All' : (admin?.branch || 'All'))
  const [batchFilter, setBatchFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending')
  const [viewingStudent, setViewingStudent] = useState<AuthUser | null>(null)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [loadError, setLoadError] = useState('')
  const pageSize = 50

  useEffect(() => {
    if (!isSuperAdmin) setBranchFilter(admin?.branch || 'All')
  }, [admin?.branch, isSuperAdmin])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchQuery.trim())
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchQuery])

  const fetchData = useCallback(async (refresh = false, active: () => boolean = () => true, signal?: AbortSignal) => {
    try {
      setLoading(true)
      const [users, s] = await Promise.all([
        usersAPI.getPage({
          page,
          pageSize,
          status: statusFilter === 'all' ? undefined : statusFilter,
          search: debouncedSearch,
          branch: branchFilter,
          batch: batchFilter,
          refresh,
          signal,
        }),
        usersAPI.stats({ branch: branchFilter, refresh, signal }),
      ])
      if (!active()) return
      setStudents(users.users)
      setTotal(users.total)
      setStats(s)
      setLoadError('')
    } catch (error) {
      if (!active()) return
      setLoadError(error instanceof Error ? error.message : 'Failed to load registrations.')
      console.error('Failed to load registrations', error)
    } finally {
      if (active()) setLoading(false)
    }
  }, [page, statusFilter, debouncedSearch, branchFilter, batchFilter])

  useEffect(() => {
    let active = true
    let refreshTimer: number | undefined
    const controller = new AbortController()
    const scheduleRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        usersAPI.invalidateCache()
        void fetchData(true, () => active, controller.signal)
      }, 250)
    }
    void fetchData(false, () => active, controller.signal)
    window.addEventListener('cet:registration', scheduleRefresh)
    window.addEventListener('storage', scheduleRefresh)
    const channel = supabase
      .channel('realtime_pending_registrations')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, () => {
        scheduleRefresh()
      })
      .subscribe()
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') scheduleRefresh()
    }
    window.addEventListener('focus', refreshOnFocus)

    return () => {
      active = false
      controller.abort()
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      window.removeEventListener('cet:registration', scheduleRefresh)
      window.removeEventListener('storage', scheduleRefresh)
      window.removeEventListener('focus', refreshOnFocus)
      void supabase.removeChannel(channel)
    }
  }, [fetchData])

  useEffect(() => {
    setSelected([])
    setPage(1)
  }, [statusFilter, branchFilter, batchFilter, debouncedSearch])

  const toggle = (id: string) =>
    setSelected(s => s.includes(id) ? s.filter(x => x !== id) : [...s, id])
  const toggleAll = () =>
    setSelected(s => s.length === filtered.length ? [] : filtered.map(s => s._id))

  const showMsg = (msg: string) => {
    setActionMsg(msg)
    setTimeout(() => setActionMsg(''), 4000)
  }

  const distinctBatches = Array.from(new Set(students.map(s => s.batch).filter(Boolean))).sort()

  const filtered = students

  const handleApprove = async (id: string, name: string) => {
    setActionLoading(id)
    try {
      const res = await usersAPI.approve(id)
      showMsg(`✅ ${name} approved! MHT-CET ID: ${res.mhcetId} — Credentials sent to email.`)
      await fetchData()
    } catch (e: unknown) {
      showMsg(`❌ ${e instanceof Error ? e.message : 'Failed to approve'}`)
    } finally {
      setActionLoading(null)
    }
  }

  const handleReject = async (id: string, name: string) => {
    setActionLoading(`reject-${id}`)
    try {
      await usersAPI.reject(id)
      showMsg(`🚫 ${name} rejected.`)
      await fetchData()
    } catch (e: unknown) {
      showMsg(`❌ ${e instanceof Error ? e.message : 'Failed to reject'}`)
    } finally {
      setActionLoading(null)
    }
  }

  const handleBulkApprove = async () => {
    if (selected.length === 0) return
    setIsBulkLoading(true)
    try {
      const res = await usersAPI.bulkApprove(selected)
      showMsg(`✅ ${res.message || `Successfully approved ${selected.length} students!`}`)
      setSelected([])
      await fetchData()
    } catch (e: unknown) {
      showMsg(`❌ ${e instanceof Error ? e.message : 'Bulk approval failed'}`)
    } finally {
      setIsBulkLoading(false)
    }
  }

  const handleBulkReject = async () => {
    if (selected.length === 0) return
    if (!window.confirm(`Are you sure you want to reject ${selected.length} applicant(s)?`)) return
    setIsBulkLoading(true)
    try {
      const res = await usersAPI.bulkReject(selected)
      showMsg(`🚫 ${res.message || `Rejected ${selected.length} applications.`}`)
      setSelected([])
      await fetchData()
    } catch (e: unknown) {
      showMsg(`❌ ${e instanceof Error ? e.message : 'Bulk rejection failed'}`)
    } finally {
      setIsBulkLoading(false)
    }
  }

  const handleExportExcel = async () => {
    try {
      const { exportStudentsToExcel } = await import('../lib/exportExcel')
      const allMatchingStudents = await usersAPI.getAll(statusFilter === 'all' ? undefined : statusFilter)
      const exportable = allMatchingStudents.filter(student =>
        (batchFilter === 'All' || String(student.batch) === String(batchFilter))
        && (!debouncedSearch
          || student.name.toLowerCase().includes(debouncedSearch.toLowerCase())
          || student.email.toLowerCase().includes(debouncedSearch.toLowerCase())
          || (student.phone || '').includes(debouncedSearch)
          || (student.mhcetId || '').toLowerCase().includes(debouncedSearch.toLowerCase())),
      )
      await exportStudentsToExcel(exportable, {
        batch: batchFilter === 'All' ? undefined : batchFilter,
        status: statusFilter === 'all' ? undefined : statusFilter,
      })
      showMsg('📥 Students Excel file downloaded successfully with all columns!')
    } catch (e: unknown) {
      showMsg(`❌ Export failed: ${e instanceof Error ? e.message : 'Unknown error'}`)
    }
  }

  const fmt = (iso: string) => {
    const d = new Date(iso)
    return {
      date: d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }),
      time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
    }
  }

  return (
    <div className="rr-root">

      {/* Toast message */}
      {actionMsg && (
        <div className="rr-toast">{actionMsg}</div>
      )}

      {/* Student Details Modal */}
      {viewingStudent && (
        <div className="rr-modal-backdrop" onClick={() => setViewingStudent(null)}>
          <div className="rr-modal-card" onClick={e => e.stopPropagation()}>
            <div className="rr-modal-header">
              <h3 className="rr-modal-title">
                <span className="material-symbols-outlined">badge</span>
                Student Registration Details
              </h3>
              <button className="rr-modal-close-btn" onClick={() => setViewingStudent(null)}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="rr-modal-body">
              <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 16 }}>
                <div className="rr-avatar" style={{ width: 52, height: 52, fontSize: 20 }}>
                  {viewingStudent.name?.charAt(0).toUpperCase()}
                </div>
                <div>
                  <h4 style={{ margin: '0 0 4px', fontSize: 17, color: 'var(--color-text-primary)' }}>{viewingStudent.name}</h4>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span className="rr-branch-badge">{viewingStudent.branch || 'Branch N/A'}</span>
                    <span style={{
                      padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700,
                      background: viewingStudent.status === 'approved' ? 'var(--color-surface)' : viewingStudent.status === 'rejected' ? 'var(--color-error-surface)' : 'var(--color-surface)',
                      color: viewingStudent.status === 'approved' ? 'var(--color-success)' : viewingStudent.status === 'rejected' ? 'var(--color-error)' : 'var(--color-text-primary)'
                    }}>
                      {viewingStudent.status?.toUpperCase() || 'PENDING'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rr-detail-grid">
                <div className="rr-detail-item">
                  <label>Email Address</label>
                  <span>{viewingStudent.email}</span>
                </div>
                <div className="rr-detail-item">
                  <label>Phone Number</label>
                  <span>{viewingStudent.phone || '—'}</span>
                </div>
                <div className="rr-detail-item">
                  <label>Batch</label>
                  <span>{viewingStudent.batch ? `Batch ${viewingStudent.batch}` : '—'}</span>
                </div>
                <div className="rr-detail-item">
                  <label>Registration Date</label>
                  <span>{viewingStudent.createdAt ? new Date(viewingStudent.createdAt).toLocaleString('en-IN') : '—'}</span>
                </div>
                <div className="rr-detail-item">
                  <label>Student Unique No. (MHT-CET ID)</label>
                  <span style={{ color: 'var(--color-primary)', fontWeight: 700 }}>{viewingStudent.mhcetId || 'Pending Generation'}</span>
                </div>
                <div className="rr-detail-item">
                  <label>Account setup</label>
                  <span>{viewingStudent.status === 'approved' ? 'Temporary password is the assigned MHT-CET ID; student must change it after sign-in' : 'Available after approval'}</span>
                </div>
              </div>
            </div>
            <div className="rr-modal-footer">
              <button
                type="button"
                className="rr-bulk-btn"
                onClick={() => setViewingStudent(null)}
              >
                Close
              </button>
              {viewingStudent.status === 'pending' && (
                <>
                  <button
                    type="button"
                    className="rr-bulk-btn rr-bulk-btn--reject"
                    onClick={() => {
                      const s = viewingStudent
                      setViewingStudent(null)
                      handleReject(s._id, s.name)
                    }}
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    className="rr-bulk-btn rr-bulk-btn--approve"
                    style={{ background: 'var(--color-primary)', color: 'var(--color-on-primary)', borderColor: 'var(--color-primary)' }}
                    onClick={() => {
                      const s = viewingStudent
                      setViewingStudent(null)
                      handleApprove(s._id, s.name)
                    }}
                  >
                    Approve Student
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Stats row */}
      <div className="rr-stats">
        <div className="rr-stat" onClick={() => setStatusFilter('pending')} style={{ cursor: 'pointer' }}>
          <span className="material-symbols-outlined rr-stat-icon rr-stat-icon--blue">pending_actions</span>
          <div>
            <p className="rr-stat-label">TOTAL PENDING</p>
            <p className="rr-stat-val">{stats.pending}</p>
          </div>
        </div>
        <div className="rr-divider" />
        <div className="rr-stat" onClick={() => setStatusFilter('approved')} style={{ cursor: 'pointer' }}>
          <span className="material-symbols-outlined rr-stat-icon rr-stat-icon--green">check_circle</span>
          <div>
            <p className="rr-stat-label">APPROVED</p>
            <p className="rr-stat-val">{stats.approved}</p>
          </div>
        </div>
        <div className="rr-divider" />
        <div className="rr-stat" onClick={() => setStatusFilter('rejected')} style={{ cursor: 'pointer' }}>
          <span className="material-symbols-outlined rr-stat-icon rr-stat-icon--red">warning</span>
          <div>
            <p className="rr-stat-label">REJECTED</p>
            <p className="rr-stat-val">{stats.rejected}</p>
          </div>
        </div>
      </div>

      {loadError && (
        <div className="rr-toast" role="alert">
          {loadError}
          <button type="button" onClick={() => void fetchData(true)} disabled={loading}>Retry</button>
        </div>
      )}

      {/* Toolbar */}
      <div className="rr-toolbar">
        <div className="rr-filters" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div className="rs2-search-wrap">
            <span className="material-symbols-outlined rs2-search-icon">search</span>
            <input
              className="rs2-search"
              placeholder="Search name, email, phone..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </div>

          <select
            className="rs2-select"
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as any)}
            title="Filter by status"
          >
            <option value="pending">Pending Registrations ({stats.pending})</option>
            <option value="approved">Approved Students ({stats.approved})</option>
            <option value="all">All Registrations</option>
          </select>

          <select
            className="rs2-select"
            value={branchFilter}
            onChange={event => setBranchFilter(event.target.value)}
            disabled={!isSuperAdmin}
            title="Filter by branch"
          >
            {isSuperAdmin && <option value="All">All Branches</option>}
            <option value="Worli">Worli</option>
            <option value="Byculla">Byculla</option>
            <option value="Prabhadevi">Prabhadevi</option>
          </select>

          <select
            className="rs2-select"
            value={batchFilter}
            onChange={e => setBatchFilter(e.target.value)}
            title="Filter by batch"
          >
            <option value="All">All Batches</option>
            {distinctBatches.map(b => (
              <option key={b} value={b}>Batch {b}</option>
            ))}
          </select>
        </div>

        <div className="rr-bulk-actions">
          <button
            type="button"
            className="rr-bulk-btn rr-bulk-btn--export"
            onClick={handleExportExcel}
            title="Download Excel file of students batch-wise with all columns"
          >
            <span className="material-symbols-outlined">table_view</span>
            Export Excel {batchFilter !== 'All' ? `(Batch ${batchFilter})` : 'Batch-wise'}
          </button>

          {statusFilter === 'pending' && (
            <>
              <button
                type="button"
                className="rr-bulk-btn rr-bulk-btn--reject"
                disabled={selected.length === 0 || isBulkLoading}
                onClick={handleBulkReject}
              >
                <span className="material-symbols-outlined">block</span>
                Bulk Reject ({selected.length})
              </button>
              <button
                type="button"
                className="rr-bulk-btn rr-bulk-btn--approve"
                disabled={selected.length === 0 || isBulkLoading}
                onClick={handleBulkApprove}
              >
                {isBulkLoading ? <div className="rr-btn-spinner" /> : <span className="material-symbols-outlined">check_circle</span>}
                Bulk Approve ({selected.length})
              </button>
            </>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="rr-table-wrap">
        {loading ? (
          <div className="rr-loading">
            <div className="rr-spinner" />
            <p>Loading registrations…</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="rr-empty">
            <span className="material-symbols-outlined">inbox</span>
            <p>No {statusFilter === 'all' ? '' : statusFilter} registrations found {batchFilter !== 'All' ? `in Batch ${batchFilter}` : ''}</p>
          </div>
        ) : (
          <table className="rr-table">
            <thead>
              <tr className="rr-thead-row">
                <th className="rr-th rr-th--check">
                  <input type="checkbox"
                    checked={selected.length === filtered.length && filtered.length > 0}
                    onChange={toggleAll} className="rr-checkbox" />
                </th>
                <th className="rr-th">STUDENT NAME</th>
                <th className="rr-th">EMAIL ADDRESS</th>
                <th className="rr-th">BATCH</th>
                <th className="rr-th">BRANCH</th>
                <th className="rr-th">DATE & TIME</th>
                <th className="rr-th rr-th--right">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((s) => {
                const dt = fmt(s.createdAt || new Date().toISOString())
                const initial = s.name.charAt(0).toUpperCase()
                const isApproving = actionLoading === s._id
                const isRejecting = actionLoading === `reject-${s._id}`
                return (
                  <tr key={s._id} className="rr-tbody-row">
                    <td className="rr-td rr-td--check">
                      <input type="checkbox"
                        checked={selected.includes(s._id)}
                        onChange={() => toggle(s._id)} className="rr-checkbox" />
                    </td>
                    <td className="rr-td">
                      <div className="rr-student">
                        <div className="rr-avatar">{initial}</div>
                        <div>
                          <p className="rr-student-name">{s.name}</p>
                          <p className="rr-student-id">{s.phone || s.mhcetId || s.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="rr-td rr-td--email">{s.email}</td>
                    <td className="rr-td">
                      <span className="rs2-mhcet-id">{s.batch ? `Batch ${s.batch}` : '—'}</span>
                    </td>
                    <td className="rr-td">
                      <span className="rr-branch-badge">{s.branch || '—'}</span>
                    </td>
                    <td className="rr-td">
                      <p className="rr-date">{dt.date}</p>
                      <p className="rr-time">{dt.time}</p>
                    </td>
                    <td className="rr-td rr-td--right">
                      <div className="rr-actions">
                        <button
                          type="button"
                          className="rr-action-btn rr-action-btn--view"
                          title="View Details"
                          onClick={() => setViewingStudent(s)}
                        >
                          <span className="material-symbols-outlined">visibility</span>
                        </button>
                        {s.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              className="rr-action-btn rr-action-btn--approve"
                              disabled={isApproving || isRejecting}
                              onClick={() => handleApprove(s._id, s.name)}
                              title="Approve Student"
                            >
                              {isApproving ? <div className="rr-btn-spinner" /> : 'Approve'}
                            </button>
                            <button
                              type="button"
                              className="rr-action-btn rr-action-btn--reject"
                              disabled={isApproving || isRejecting}
                              onClick={() => handleReject(s._id, s.name)}
                              title="Reject Student"
                            >
                              {isRejecting
                                ? <div className="rr-btn-spinner rr-btn-spinner--sm" />
                                : <span className="material-symbols-outlined">close</span>}
                            </button>
                          </>
                        )}
                        {s.status === 'approved' && (
                          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--color-success)', padding: '4px 8px' }}>
                            ✓ Approved
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer */}
      {!loading && filtered.length > 0 && (
        <div className="rr-table-footer">
          <p className="rr-count">Showing {(page - 1) * pageSize + 1}–{(page - 1) * pageSize + filtered.length} of {total.toLocaleString()} applicants</p>
          <div className="rr-pagination">
            <button type="button" className="rr-bulk-btn" disabled={page <= 1} onClick={() => setPage(current => current - 1)}>Previous</button>
            <span> Page {page} of {Math.max(1, Math.ceil(total / pageSize))} </span>
            <button type="button" className="rr-bulk-btn" disabled={page >= Math.ceil(total / pageSize)} onClick={() => setPage(current => current + 1)}>Next</button>
          </div>
        </div>
      )}

      {/* Info cards */}
      <div className="rr-info-grid">
        <div className="rr-info-card rr-info-card--blue">
          <div className="rr-info-header">
            <span className="material-symbols-outlined rr-info-icon">info</span>
            <span className="rr-info-title">Approval Process</span>
          </div>
          <p className="rr-info-text">
            Click <strong>Approve</strong> or use <strong>Bulk Approve</strong> to assign a unique MHT-CET ID, which is sent as the student's temporary password. Students must change it after signing in.
          </p>
        </div>
        <div className="rr-info-card rr-info-card--purple">
          <div className="rr-info-header">
            <span className="material-symbols-outlined rr-info-icon">table_view</span>
            <span className="rr-info-title">Batch Excel Export</span>
          </div>
          <p className="rr-info-text">
            Click <strong>Export Excel</strong> to download batch-wise spreadsheets containing student identity and enrollment details. Passwords are never included; approved students receive their temporary password by email.
          </p>
        </div>
      </div>
    </div>
  )
}

/* ─────────────────────────────────────────
  Main Admin Dashboard
───────────────────────────────────────── */
export default function AdminDashboard({ onNavigate, onLogout }: AdminDashboardProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const chartRef = useRef<ChartInstance<'line'> | null>(null)
  const [view, setView] = useState<AdminView>(() => adminPathToView(window.location.pathname))
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [viewProfileId, setViewProfileId] = useState<string | null>(null)
  const [questionIdsForTest, setQuestionIdsForTest] = useState<string[]>([])
  const [openCreateTestWizard, setOpenCreateTestWizard] = useState(false)
  const [overviewStats, setOverviewStats] = useState({
    totalStudents: 0,
    totalMockTests: 0,
    activeMockTests: 0,
    questionCount: 0,
    attemptsToday: 0,
  })
  const [testResults, setTestResults] = useState<TestResult[]>([])
  const [overviewLoadFailed, setOverviewLoadFailed] = useState(false)
  const [activities, setActivities] = useState<DashboardActivity[]>([])
  const [attemptCounts, setAttemptCounts] = useState<number[]>(() => Array(30).fill(0))
  const [yearlyAttemptCounts, setYearlyAttemptCounts] = useState<number[]>(() => Array(12).fill(0))
  const [chartRange, setChartRange] = useState<'30d' | 'yearly'>('30d')
  const [themeRevision, setThemeRevision] = useState(0)
  const [showAlertComposer, setShowAlertComposer] = useState(false)
  const [showServerSettings, setShowServerSettings] = useState(false)
  const [showNotifications, setShowNotifications] = useState(false)
  const [showHelpModal, setShowHelpModal] = useState(false)
  const [showActivitiesModal, setShowActivitiesModal] = useState(false)
  const [showControlRoomModal, setShowControlRoomModal] = useState(false)
  const [showAdminProfileModal, setShowAdminProfileModal] = useState(false)
  const [readNotifications, setReadNotifications] = useState(false)
  const [topbarSearch, setTopbarSearch] = useState('')
  const [alertMessage, setAlertMessage] = useState('')
  const [alertSent, setAlertSent] = useState(false)

  useEffect(() => {
    const handleThemeChange = () => setThemeRevision(revision => revision + 1)
    window.addEventListener(THEME_CHANGE_EVENT, handleThemeChange)
    return () => window.removeEventListener(THEME_CHANGE_EVENT, handleThemeChange)
  }, [])
  const [currentAdmin, setCurrentAdmin] = useState<AuthUser | null>(() => session.get<AuthUser>())
  const [pendingRegistrationCount, setPendingRegistrationCount] = useState(0)
  const [dashboardBranch, setDashboardBranch] = useState('All')
  const [adminProfileForm, setAdminProfileForm] = useState({ name: '', email: '', phone: '' })
  const [adminProfileSaving, setAdminProfileSaving] = useState(false)
  const [adminProfileMessage, setAdminProfileMessage] = useState('')
  const [adminPhotoError, setAdminPhotoError] = useState('')
  const [adminPhotoUploading, setAdminPhotoUploading] = useState(false)
  const [adminPhotoRemoving, setAdminPhotoRemoving] = useState(false)
  const isSuperAdmin = currentAdmin?.role === 'admin'
    && currentAdmin.adminRole === 'Super Admin'

  useEffect(() => {
    if (!currentAdmin) return
    let active = true
    let refreshTimer: number | undefined
    const controller = new AbortController()

    const loadPendingCount = async (refresh = false) => {
      try {
        const stats = await usersAPI.stats({
          branch: isSuperAdmin ? 'All' : currentAdmin.branch,
          refresh,
          signal: controller.signal,
        })
        if (active) setPendingRegistrationCount(stats.pending)
      } catch (error) {
        if (active && !(error instanceof DOMException && error.name === 'AbortError')) {
          console.error('Failed to load pending registration count:', error)
        }
      }
    }
    const scheduleRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        usersAPI.invalidateCache()
        void loadPendingCount(true)
      }, 250)
    }

    void loadPendingCount()
    window.addEventListener('cet:registration', scheduleRefresh)
    window.addEventListener('storage', scheduleRefresh)
    const channel = supabase
      .channel('sidebar_pending_registrations')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, scheduleRefresh)
      .subscribe()

    return () => {
      active = false
      controller.abort()
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      window.removeEventListener('cet:registration', scheduleRefresh)
      window.removeEventListener('storage', scheduleRefresh)
      void supabase.removeChannel(channel)
    }
  }, [currentAdmin, isSuperAdmin])

  const changeView = (nextView: AdminView) => {
    setMobileMenuOpen(false)
    if (nextView === 'superadmin' && !isSuperAdmin) return
    if (nextView === view) return
    window.history.pushState({ adminView: nextView }, '', adminViewToPath(nextView))
    startTransition(() => setView(nextView))
  }
  const clearQuestionIdsForTest = useCallback(() => setQuestionIdsForTest([]), [])

  useEffect(() => {
    if (view !== 'superadmin' || isSuperAdmin) return
    window.history.replaceState({ adminView: 'overview' }, '', adminViewToPath('overview'))
    setView('overview')
  }, [view, isSuperAdmin])

  useEffect(() => {
    const handleAdminPopState = () => startTransition(() => setView(adminPathToView(window.location.pathname)))
    window.addEventListener('popstate', handleAdminPopState)
    return () => window.removeEventListener('popstate', handleAdminPopState)
  }, [])

  useEffect(() => {
    const syncAdmin = async () => {
      const savedAdmin = session.get<AuthUser>()
      if (savedAdmin) {
        setCurrentAdmin(savedAdmin)
        setAdminProfileForm({
          name: savedAdmin.name || '',
          email: savedAdmin.email || '',
          phone: savedAdmin.phone || '',
        })
      }

      try {
        const me = await authAPI.me()
        if (me && typeof me === 'object') {
          session.save(me)
          setCurrentAdmin(me as AuthUser)
          setAdminProfileForm({
            name: (me as AuthUser).name || '',
            email: (me as AuthUser).email || '',
            phone: (me as AuthUser).phone || '',
          })
        }
      } catch {
        // Fall back to saved session data if the server is unavailable.
      }
    }

    syncAdmin()
  }, [])

  useEffect(() => {
    if (currentAdmin) {
      setAdminProfileForm({
        name: currentAdmin.name || '',
        email: currentAdmin.email || '',
        phone: currentAdmin.phone || '',
      })
    }
  }, [currentAdmin])

  const normalizeAdminName = (value?: string | null) => {
    const name = value?.trim()
    if (!name || name === 'System Administrator') return 'Administrator'
    return name
  }
  const adminName = normalizeAdminName(currentAdmin?.name)
  const adminRole = currentAdmin?.role === 'admin' ? 'Admin' : 'Exam Controller'
  const adminDisplayRole = currentAdmin?.adminRole || adminRole
  const adminPhoto = currentAdmin?.photo
  const adminInitials = adminName.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()

  useEffect(() => {
    if (view !== 'overview') return
    let cancelled = false
    let requestInFlight = false
    const controller = new AbortController()

    const loadOverview = async () => {
      if (cancelled || requestInFlight) return
      requestInFlight = true
      try {
        const overview = await adminDashboardAPI.getOverview({
          signal: controller.signal,
          branch: isSuperAdmin ? dashboardBranch : currentAdmin?.branch,
        })
        if (cancelled) return
        setOverviewStats(overview.stats)
        setTestResults(overview.testResults)
        setAttemptCounts(overview.dailyAttemptCounts)
        setYearlyAttemptCounts(overview.yearlyAttemptCounts)
        setOverviewLoadFailed(false)

        const now = Date.now()
        const recentResults = overview.testResults.filter(result => now - new Date(result.attemptedAt).getTime() <= 24 * 60 * 60 * 1000)
        setActivities(recentResults.slice(0, 8).map(result => ({
          icon: 'check_circle',
          cls: 'adb-act-purple',
          title: `${result.testName || 'Mock Test'} completed`,
          sub: `${typeof result.userId === 'object' && result.userId?.name ? result.userId.name : 'A student'} scored ${Math.round(result.score)}/${result.totalMarks}`,
          time: new Date(result.attemptedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
        })))
      } catch (error) {
        if (!cancelled) {
          setOverviewLoadFailed(true)
          console.error('Failed to load admin dashboard overview:', error)
        }
      } finally {
        requestInFlight = false
      }
    }

    void loadOverview()

    const expiryTimer = window.setInterval(() => {
      setActivities(current => current.filter(activity => activity.time !== 'RECENTLY'))
    }, 60 * 60 * 1000)
    const refreshTimer = window.setInterval(() => {
      if (!document.hidden) void loadOverview()
    }, 60_000)
    const refreshOnFocus = () => {
      if (!document.hidden) void loadOverview()
    }
    window.addEventListener('focus', refreshOnFocus)

    return () => {
      cancelled = true
      controller.abort()
      window.clearInterval(expiryTimer)
      window.clearInterval(refreshTimer)
      window.removeEventListener('focus', refreshOnFocus)
    }
  }, [view, dashboardBranch, isSuperAdmin, currentAdmin?.branch])

  useEffect(() => {
    if (view !== 'overview') return
    if (!canvasRef.current) return
    chartRef.current?.destroy()

    let cancelled = false
    const renderChart = async () => {
      const {
        Chart,
        CategoryScale,
        Filler,
        LineController,
        LineElement,
        LinearScale,
        PointElement,
        Tooltip,
      } = await import('chart.js')
      if (cancelled || !canvasRef.current) return
      Chart.register(CategoryScale, Filler, LineController, LineElement, LinearScale, PointElement, Tooltip)

      const ctx = canvasRef.current.getContext('2d')
      if (!ctx) return

    const grad = ctx.createLinearGradient(0, 0, 0, 340)
    grad.addColorStop(0, `rgba(${BRAND_COLORS.primaryRgb}, 0.35)`)
    grad.addColorStop(1, `rgba(${BRAND_COLORS.primaryRgb}, 0)`)

    let chartLabels: string[] = []
    let chartData: number[] = []

    if (chartRange === '30d') {
      chartLabels = Array.from({ length: 30 }, (_, i) => {
        const show = [0, 3, 6, 9, 12, 15, 18, 21, 24, 27]
        return show.includes(i) ? `Day ${i + 1}` : ''
      })
      chartData = attemptCounts
    } else {
      chartLabels = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
      chartData = yearlyAttemptCounts
    }

      chartRef.current = new Chart(ctx, {
      type: 'line',
      data: {
        labels: chartLabels,
        datasets: [{
          label: 'Test Attempts',
          data: chartData,
          borderColor: BRAND_COLORS.primary,
          borderWidth: 2.5,
          fill: true,
          backgroundColor: grad,
          tension: 0.4,
          pointRadius: 2,
          pointHoverRadius: 6,
          pointHoverBackgroundColor: BRAND_COLORS.surfaceSecondary,
          pointHoverBorderColor: BRAND_COLORS.primary,
          pointHoverBorderWidth: 2,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            mode: 'index',
            intersect: false,
            backgroundColor: BRAND_COLORS.primaryHover,
            titleFont: { size: 12, family: 'Inter' },
            bodyFont: { size: 12, family: 'Inter' },
            padding: 10,
            cornerRadius: 6,
          },
        },
        scales: {
          x: { grid: { display: false }, ticks: { font: { family: 'Inter', size: 10 }, color: BRAND_COLORS.textPrimary } },
          y: {
            grid: { color: 'rgba(0,0,0,0.05)' },
            ticks: {
              font: { family: 'Inter', size: 10 },
              color: BRAND_COLORS.textPrimary,
              callback: v => Number(v) >= 1000 ? `${Number(v) / 1000}k` : String(v),
            },
          },
        },
      },
      })
    }

    void renderChart().catch(error => console.error('Failed to load admin chart:', error))
    return () => {
      cancelled = true
      chartRef.current?.destroy()
      chartRef.current = null
    }
  }, [view, attemptCounts, chartRange, yearlyAttemptCounts, themeRevision])

  const topbarTitle = view === 'registrations'
    ? 'Student Approval & Registrations'
    : view === 'students'
    ? 'Registered Students'
    : view === 'questions'
    ? 'Question Bank Management'
    : view === 'mocktests'
    ? 'Mock Tests'
    : view === 'analytics'
    ? 'Analysis Dashboard'
    : view === 'settings'
    ? 'System Settings'
    : view === 'superadmin'
    ? 'Super Admin Control Center'
    : 'Admin Console'

  const handleQuickAction = (label: string) => {
    if (label === 'Manage Faculty') changeView('students')
    if (label === 'Upload Data') changeView('questions')
    if (label === 'Send Alerts') {
      setAlertSent(false)
      setShowAlertComposer(true)
    }
    if (label === 'Server Settings') setShowServerSettings(true)
  }

  const sendAlert = (event: React.FormEvent) => {
    event.preventDefault()
    if (!alertMessage.trim()) return
    setAlertSent(true)
    setAlertMessage('')
  }

  const handleLogout = async (e: React.MouseEvent) => {
    e.preventDefault()
    setMobileMenuOpen(false)
    try {
      await authAPI.logout()
    } catch (error) {
      console.warn('Logout failed, clearing local session anyway', error)
    }
    session.clear()
    if (onLogout) onLogout()
    else onNavigate?.('signin')
  }

  const handleAdminProfileSave = async (event: React.FormEvent) => {
    event.preventDefault()
    setAdminProfileSaving(true)
    setAdminProfileMessage('')

    try {
      const payload = {
        name: adminProfileForm.name.trim(),
        email: adminProfileForm.email.trim(),
        phone: adminProfileForm.phone.trim(),
      }

      const response = await usersAPI.updateProfile(payload)
      const updatedAdmin = response.user
      session.save(updatedAdmin)
      setCurrentAdmin(updatedAdmin)
      setAdminProfileMessage('Profile updated successfully.')
    } catch (error) {
      setAdminProfileMessage(error instanceof Error ? error.message : 'Unable to update profile.')
    } finally {
      setAdminProfileSaving(false)
    }
  }

  const handleAdminPhotoChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setAdminPhotoError('Please select a valid image file.')
      return
    }

    setAdminPhotoError('')
    setAdminPhotoUploading(true)

    try {
      const response = await usersAPI.uploadMyPhoto(file)
      const nextAdmin = currentAdmin ? { ...currentAdmin, photo: response.photoUrl } : null
      if (nextAdmin) {
        session.save(nextAdmin)
        setCurrentAdmin(nextAdmin)
      }
    } catch (error) {
      console.error('Admin photo upload failed:', error)
      setAdminPhotoError(error instanceof Error ? error.message : 'Photo upload failed.')
    } finally {
      setAdminPhotoUploading(false)
    }
  }

  const handleAdminPhotoRemove = async () => {
    if (!currentAdmin?.photo || adminPhotoRemoving) return
    setAdminPhotoError('')
    setAdminPhotoRemoving(true)

    try {
      await usersAPI.removeMyPhoto()
      const nextAdmin = { ...currentAdmin, photo: undefined }
      session.save(nextAdmin)
      setCurrentAdmin(nextAdmin)
      setAdminProfileMessage('Profile photo removed successfully.')
    } catch (error) {
      console.error('Admin photo removal failed:', error)
      setAdminPhotoError(error instanceof Error ? error.message : 'Photo removal failed.')
    } finally {
      setAdminPhotoRemoving(false)
    }
  }

  return (
    <>
      {showAdminProfileModal && (
        <div className="adb-dialog-backdrop" onClick={() => setShowAdminProfileModal(false)}>
          <div className="adb-admin-profile-modal" onClick={event => event.stopPropagation()}>
            <div className="adb-admin-profile-header">
              <div>
                <p className="adb-admin-profile-kicker">Profile</p>
                <h3>Administrator Account</h3>
              </div>
              <button type="button" className="adb-modal-close" onClick={() => setShowAdminProfileModal(false)}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <div className="adb-admin-profile-body">
              <div className="adb-admin-profile-photo-panel">
                <div className="adb-admin-profile-image-wrap">
                  {adminPhoto ? <img src={adminPhoto} alt={adminName} /> : <span className="adb-admin-profile-initial">A</span>}
                </div>
                <div className="adb-admin-photo-actions">
                  <label className="adb-admin-photo-picker">
                    <span className="material-symbols-outlined">add_a_photo</span>
                    <span>{adminPhotoUploading ? 'Uploading...' : 'Change photo'}</span>
                    <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handleAdminPhotoChange} disabled={adminPhotoUploading || adminPhotoRemoving} />
                  </label>
                  {currentAdmin?.photo && (
                    <button type="button" className="adb-admin-photo-remove" onClick={handleAdminPhotoRemove} disabled={adminPhotoUploading || adminPhotoRemoving}>
                      <span className="material-symbols-outlined">delete</span>
                      <span>{adminPhotoRemoving ? 'Removing...' : 'Remove photo'}</span>
                    </button>
                  )}
                </div>
                {adminPhotoError && <p className="adb-profile-error">{adminPhotoError}</p>}
              </div>

              <form className="adb-admin-profile-form" onSubmit={handleAdminProfileSave}>
                <div className="adb-field-row">
                  <label className="adb-field">
                    <span>Full name</span>
                    <input
                      type="text"
                      value={adminProfileForm.name}
                      onChange={event => setAdminProfileForm(current => ({ ...current, name: event.target.value }))}
                      required
                    />
                  </label>
                </div>

                <div className="adb-field-row adb-field-row--two">
                  <label className="adb-field">
                    <span>Email</span>
                    <input
                      type="email"
                      value={adminProfileForm.email}
                      onChange={event => setAdminProfileForm(current => ({ ...current, email: event.target.value }))}
                      required
                    />
                  </label>
                  <label className="adb-field">
                    <span>Phone</span>
                    <input
                      type="tel"
                      value={adminProfileForm.phone}
                      onChange={event => setAdminProfileForm(current => ({ ...current, phone: event.target.value }))}
                    />
                  </label>
                </div>

                <div className="adb-admin-profile-summary">
                  <div>
                    <span>Role</span>
                    <strong>{adminRole}</strong>
                  </div>
                  <div>
                    <span>Access</span>
                    <strong>Full admin access</strong>
                  </div>
                </div>

                {adminProfileMessage && <p className="adb-profile-message">{adminProfileMessage}</p>}

                <div className="adb-dialog-actions">
                  <button type="button" className="adb-dialog-secondary" onClick={() => setShowAdminProfileModal(false)}>Close</button>
                  <button type="submit" className="adb-dialog-primary" disabled={adminProfileSaving}>
                    {adminProfileSaving ? 'Saving...' : 'Save profile'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Alert Composer Modal ──────────────── */}
      {showAlertComposer && (
        <div className="adb-dialog-backdrop" onClick={() => setShowAlertComposer(false)}>
          <form className="adb-dialog" onSubmit={sendAlert} onClick={event => event.stopPropagation()}>
            <h3>Send Alert</h3>
            {alertSent ? <p className="adb-dialog-success">Alert sent successfully to all candidates.</p> : <>
              <label htmlFor="admin-alert-message">Message</label>
              <textarea id="admin-alert-message" value={alertMessage} onChange={event => setAlertMessage(event.target.value)} placeholder="Write an announcement for all students..." rows={4} required />
              <div className="adb-dialog-actions">
                <button type="button" onClick={() => setShowAlertComposer(false)}>Cancel</button>
                <button type="submit" className="adb-dialog-primary">Send Alert</button>
              </div>
            </>}
            {alertSent && <button type="button" className="adb-dialog-primary" onClick={() => setShowAlertComposer(false)}>Done</button>}
          </form>
        </div>
      )}

      {/* ── Server Settings Modal ─────────────── */}
      {showServerSettings && (
        <div className="adb-dialog-backdrop" onClick={() => setShowServerSettings(false)}>
          <div className="adb-dialog" onClick={event => event.stopPropagation()}>
            <h3>Platform & Server Settings</h3>
            <div className="adb-setting-row"><span>Backend API</span><strong className="adb-dialog-success">Online (Port 5000)</strong></div>
            <div className="adb-setting-row"><span>Database</span><strong>Supabase PostgreSQL</strong></div>
            <div className="adb-setting-row"><span>Auth & CSRF</span><strong>Strict Token Validation</strong></div>
            <div className="adb-setting-row"><span>Excel Export Engine</span><strong className="adb-dialog-success">SheetJS (.xlsx) Active</strong></div>
            <div className="adb-setting-row"><span>Environment</span><strong>{import.meta.env.MODE || 'development'}</strong></div>
            <div className="adb-dialog-actions"><button type="button" className="adb-dialog-primary" onClick={() => setShowServerSettings(false)}>Close</button></div>
          </div>
        </div>
      )}

      {/* ── Help & Support Modal ──────────────── */}
      {showHelpModal && (
        <div className="rr-modal-backdrop" onClick={() => setShowHelpModal(false)}>
          <div className="rr-modal-card" onClick={e => e.stopPropagation()} style={{ maxWidth: 600 }}>
            <div className="rr-modal-header">
              <h3 className="rr-modal-title">
                <span className="material-symbols-outlined">help</span>
                CET Admin Portal — Help & Documentation
              </h3>
              <button className="rr-modal-close-btn" onClick={() => setShowHelpModal(false)}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="rr-modal-body">
              <h4 style={{ margin: '0 0 8px', color: 'var(--color-primary)' }}>Student Approval & Excel Export</h4>
              <p style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-primary)', margin: '0 0 16px' }}>
                Under <strong>Registrations</strong>, review new student sign-ups. Click <strong>Approve</strong> or <strong>Bulk Approve</strong> to assign an official MHT-CET ID, which is used as the student's one-time temporary password. Students must change it after signing in. Use <strong>Resend setup email</strong> from a student's profile when a new setup link is needed. Excel exports contain student identity and enrollment details only; passwords are never exported.
              </p>

              <h4 style={{ margin: '0 0 8px', color: 'var(--color-primary)' }}>Mock Tests & Questions</h4>
              <p style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-primary)', margin: '0 0 16px' }}>
                Build full-length and subject-wise exams under <strong>Mock Tests</strong>. Add questions with LaTeX formulas, options, and full step-by-step solutions in the <strong>Question Bank</strong>.
              </p>

              <h4 style={{ margin: '0 0 8px', color: 'var(--color-primary)' }}>Exam Telemetry & Live Proctoring</h4>
              <p style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--color-text-primary)', margin: 0 }}>
                Click <strong>Enter Control Room</strong> from the overview to observe real-time candidate connections, proctoring alerts, and completion rates.
              </p>
            </div>
            <div className="rr-modal-footer">
              <button type="button" className="rr-bulk-btn" onClick={() => setShowHelpModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── View All Activities Modal ─────────── */}
      {showActivitiesModal && (
        <div className="rr-modal-backdrop" onClick={() => setShowActivitiesModal(false)}>
          <div className="rr-modal-card" onClick={e => e.stopPropagation()} style={{ maxWidth: 680 }}>
            <div className="rr-modal-header">
              <h3 className="rr-modal-title">
                <span className="material-symbols-outlined">history</span>
                All Recent Student Activities ({testResults.length})
              </h3>
              <button className="rr-modal-close-btn" onClick={() => setShowActivitiesModal(false)}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="rr-modal-body" style={{ maxHeight: '60vh', overflowY: 'auto' }}>
              {testResults.length === 0 ? (
                <p style={{ textAlign: 'center', color: 'var(--color-text-primary)' }}>No activities recorded yet.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {testResults.slice(0, 30).map((r) => {
                    const studentName = typeof r.userId === 'object' && r.userId?.name ? r.userId.name : 'Student'
                    const dt = new Date(r.attemptedAt).toLocaleString('en-IN')
                    return (
                      <div key={r._id} style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                        padding: '12px 14px', background: 'var(--color-surface)', borderRadius: 8, border: '1px solid var(--color-border)'
                      }}>
                        <div>
                          <strong style={{ fontSize: 14, color: 'var(--color-text-primary)' }}>{studentName}</strong>
                          <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--color-text-primary)' }}>{r.testName || 'Mock Test'} • {dt}</p>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <span style={{ fontWeight: 700, color: 'var(--color-primary)', fontSize: 14 }}>{Math.round(r.score)}/{r.totalMarks}</span>
                          <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--color-success)', fontWeight: 600 }}>{Number(r.percentile || 0).toFixed(1)}th %ile</p>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
            <div className="rr-modal-footer">
              <button type="button" className="rr-bulk-btn" onClick={() => setShowActivitiesModal(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Live Control Room Modal ───────────── */}
      {showControlRoomModal && (
        <div className="rr-modal-backdrop" onClick={() => setShowControlRoomModal(false)}>
          <div className="rr-modal-card" onClick={e => e.stopPropagation()} style={{ maxWidth: 640 }}>
            <div className="rr-modal-header" style={{ background: 'var(--color-primary-hover)', color: 'var(--color-on-primary)' }}>
              <h3 className="rr-modal-title" style={{ color: 'var(--color-on-primary)' }}>
                <span className="material-symbols-outlined" style={{ color: 'var(--color-success)' }}>monitoring</span>
                MHT-CET Phase 1 — Live Control Room
              </h3>
              <button className="rr-modal-close-btn" style={{ color: 'var(--color-text-primary)' }} onClick={() => setShowControlRoomModal(false)}>
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>
            <div className="rr-modal-body">
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 20 }}>
                <div style={{ padding: 12, background: 'var(--color-surface)', border: '1px solid var(--color-border-highlight)', borderRadius: 10, textAlign: 'center' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-success)', textTransform: 'uppercase' }}>Active Connections</span>
                  <h4 style={{ margin: '4px 0 0', fontSize: 20, color: 'var(--color-success)' }}>12,402</h4>
                </div>
                <div style={{ padding: 12, background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 10, textAlign: 'center' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-primary)', textTransform: 'uppercase' }}>Average Latency</span>
                  <h4 style={{ margin: '4px 0 0', fontSize: 20, color: 'var(--color-text-primary)' }}>24 ms</h4>
                </div>
                <div style={{ padding: 12, background: 'var(--color-surface-secondary)', border: '1px solid var(--color-surface-secondary)', borderRadius: 10, textAlign: 'center' }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--color-error)', textTransform: 'uppercase' }}>Errors Reported</span>
                  <h4 style={{ margin: '4px 0 0', fontSize: 20, color: 'var(--color-error)' }}>0</h4>
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6, fontSize: 13, fontWeight: 600 }}>
                  <span>Overall Exam Phase Completion</span>
                  <span>74% Complete</span>
                </div>
                <div style={{ height: 8, background: 'var(--color-border)', borderRadius: 4, overflow: 'hidden' }}>
                  <div style={{ width: '74%', height: '100%', background: 'var(--color-primary)', borderRadius: 4 }} />
                </div>
              </div>

              <div style={{ padding: 12, background: 'var(--color-surface)', borderRadius: 8, border: '1px solid var(--color-border)', fontSize: 13, color: 'var(--color-text-primary)' }}>
                <p style={{ margin: '0 0 6px' }}><strong>Proctoring Status:</strong> All automated browser fullscreen & focus tracking systems are armed and operating normally.</p>
                <p style={{ margin: 0 }}><strong>Security:</strong> CSRF and Rate Limiting protections are active on all exam submission endpoints.</p>
              </div>
            </div>
            <div className="rr-modal-footer">
              <button
                type="button"
                className="rr-bulk-btn"
                style={{ background: 'var(--color-primary)', color: 'var(--color-on-primary)', borderColor: 'var(--color-primary)' }}
                onClick={() => {
                  setShowControlRoomModal(false)
                  setShowAlertComposer(true)
                }}
              >
                Broadcast Announcement
              </button>
              <button type="button" className="rr-bulk-btn" onClick={() => setShowControlRoomModal(false)}>
                Exit Control Room
              </button>
            </div>
          </div>
        </div>
      )}

      {view === 'superadmin' && isSuperAdmin ? (
        <SuperAdminPanel
          onExitSuperAdmin={() => changeView('overview')}
          onHome={() => onNavigate?.('landing')}
        />
      ) : (
        <div className={`adb-root${viewProfileId ? ' adb-root--profile' : ''}${view === 'analytics' ? ' adb-root--analytics' : ''}`}>
          {/* Mobile Sidebar Backdrop */}
          {mobileMenuOpen && (
            <div
              className="adb-sidebar-backdrop"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
          )}

          {/* ── Sidebar ─────────────────────────── */}
          <aside className={`adb-sidebar${mobileMenuOpen ? ' adb-sidebar--mobile-open' : ''}`}>
            <div className="adb-brand">
              <a
                className="adb-brand-content"
                href="/"
                aria-label="CET Nova home"
                onClick={event => {
                  event.preventDefault()
                  onNavigate?.('landing')
                }}
              >
                <img className="adb-brand-logo" src="/logo.png" alt="CETNova" />
                <span className="adb-brand-copy">
                  <small>Admin</small>
                </span>
              </a>
              <button
                type="button"
                className="adb-sidebar-close-btn"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
              >
                <span className="material-symbols-outlined">close</span>
              </button>
            </div>

            <nav className="adb-nav">
              {NAV.map(item => (
                <a key={item.label} href="#"
                  className={`adb-nav-item${view === item.view ? ' adb-nav-item--active' : ''}`}
                  aria-label={item.label}
                  title={item.label}
                  onClick={e => {
                    e.preventDefault()
                    if (item.label === 'Settings') {
                      changeView('settings')
                      return
                    }
                    if (item.view) changeView(item.view)
                  }}
                >
                  <span className="material-symbols-outlined">{item.icon}</span>
                  <span>{item.label}</span>
                  {item.view === 'registrations' && pendingRegistrationCount > 0 && (
                    <span className="adb-nav-count" aria-label={`${pendingRegistrationCount} pending registrations`}>
                      {pendingRegistrationCount}
                    </span>
                  )}
                </a>
              ))}
            </nav>

            <div className="adb-sidebar-bottom">
              <button type="button" className="adb-admin-row adb-admin-row--button" onClick={() => setShowAdminProfileModal(true)}>
                {adminPhoto ? <img className="adb-admin-avatar" src={adminPhoto} alt={adminName} /> : <span className="adb-admin-avatar adb-admin-avatar--initial">A</span>}
                <div>
                  <p className="adb-admin-name">{adminName}</p>
                  <p className="adb-admin-role">{adminRole}</p>
                  {!isSuperAdmin && currentAdmin?.branch && (
                    <p className="adb-admin-role">Branch: {currentAdmin.branch}</p>
                  )}
                </div>
              </button>
              <a href="#" className="adb-logout-link" onClick={handleLogout}>
                <span className="material-symbols-outlined">logout</span>
                <span>Logout</span>
              </a>
            </div>
          </aside>

          {/* ── Main ────────────────────────────── */}
          <main className="adb-main">
            <header className="adb-topbar">
              <div className="adb-topbar-left">
                <button
                  type="button"
                  className="adb-mobile-menu-btn"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label="Open navigation menu"
                >
                  <span className="material-symbols-outlined">menu</span>
                </button>
                <button
                  type="button"
                  className="adb-topbar-brand adb-topbar-home"
                  onClick={() => onNavigate?.('landing')}
                  aria-label="CET Nova home"
                >
                  <span>CETNova</span>
                </button>
                <span className="material-symbols-outlined adb-topbar-chevron" aria-hidden="true">chevron_right</span>
                <span className="adb-topbar-sub">{topbarTitle}</span>
              </div>
              <div className="adb-topbar-right" style={{ position: 'relative' }}>
                <div className="adb-search">
                  <input
                    className="adb-search-input"
                    placeholder="Search data…"
                    type="text"
                    value={topbarSearch}
                    onChange={e => setTopbarSearch(e.target.value)}
                  />
                  <span className="material-symbols-outlined adb-search-icon">search</span>
                </div>

                <button
                  type="button"
                  className="adb-icon-btn"
                  title="Academic integrity review"
                  aria-label="Open academic integrity review"
                  onClick={() => onNavigate?.('integrity')}
                >
                  <span className="material-symbols-outlined">verified_user</span>
                </button>

                <button
                  type="button"
                  className="adb-icon-btn"
                  style={{ position: 'relative' }}
                  title="Notifications"
                  onClick={() => setShowNotifications(prev => !prev)}
                >
                  <span className="material-symbols-outlined">notifications</span>
                  {!readNotifications && (
                    <span style={{
                      position: 'absolute', top: 6, right: 6, width: 8, height: 8,
                      borderRadius: '50%', background: 'var(--color-error)'
                    }} />
                  )}
                </button>

                <ThemeToggle />
                <button
                  type="button"
                  className="adb-icon-btn"
                  title="Help & Guidelines"
                  onClick={() => setShowHelpModal(true)}
                >
                  <span className="material-symbols-outlined">help</span>
                </button>

                <button
                  type="button"
                  className="adb-topbar-account"
                  onClick={() => setShowAdminProfileModal(true)}
                  aria-label={`Open ${adminName}'s profile`}
                >
                  {adminPhoto
                    ? <img className="adb-topbar-avatar" src={adminPhoto} alt="" />
                    : <span className="adb-topbar-avatar adb-topbar-avatar--initial">{adminInitials}</span>}
                  <span className="adb-topbar-account-copy">
                    <strong>{adminName}</strong>
                    <small>{adminDisplayRole}</small>
                  </span>
                  <span className="material-symbols-outlined adb-topbar-account-chevron" aria-hidden="true">expand_more</span>
                </button>

                {/* Notifications popover */}
                {showNotifications && (
                  <div className="adb-notif-dropdown">
                    <div className="adb-notif-header">
                      <h4>Admin Notifications</h4>
                      <button className="adb-notif-clear-btn" onClick={() => setReadNotifications(true)}>
                        Mark all as read
                      </button>
                    </div>
                    <div className="adb-notif-list">
                      <div className="adb-notif-item">
                        <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)' }}>how_to_reg</span>
                        <div>
                          <strong>Student Approvals Active</strong>
                          <p style={{ margin: '2px 0 0', color: 'var(--color-text-primary)' }}>Check the registrations tab to review pending candidates.</p>
                        </div>
                      </div>
                      <div className="adb-notif-item">
                        <span className="material-symbols-outlined" style={{ color: 'var(--color-success)' }}>table_view</span>
                        <div>
                          <strong>Excel Export Ready</strong>
                          <p style={{ margin: '2px 0 0', color: 'var(--color-text-primary)' }}>Download batch-wise student spreadsheets with passwords anytime.</p>
                        </div>
                      </div>
                      <div className="adb-notif-item">
                        <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)' }}>quiz</span>
                        <div>
                          <strong>{overviewStats.totalMockTests} Active Mock Exams</strong>
                          <p style={{ margin: '2px 0 0', color: 'var(--color-text-primary)' }}>Platform ready for incoming candidate attempts.</p>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </header>

            <div className="adb-content">
              <Suspense fallback={null}>
              {view === 'overview' && (
                <>
                  {/* Welcome */}
                  <div className="adb-welcome">
                    <div>
                      <h1 className="adb-page-title">Dashboard Overview</h1>
                      <p className="adb-page-sub">Performance metrics and platform health for the last 30 days.</p>
                      {isSuperAdmin ? (
                        <label className="adb-page-sub">
                          Branch:{' '}
                          <select value={dashboardBranch} onChange={event => setDashboardBranch(event.target.value)}>
                            <option value="All">All Branches</option>
                            <option value="Worli">Worli</option>
                            <option value="Byculla">Byculla</option>
                          </select>
                        </label>
                      ) : currentAdmin?.branch ? (
                        <p className="adb-page-sub">Branch: {currentAdmin.branch}</p>
                      ) : null}
                      {overviewLoadFailed && <p role="alert" className="adb-page-sub">Some dashboard data could not be loaded. Available metrics are shown.</p>}
                    </div>
                    <button
                      type="button"
                      className="adb-new-btn"
                      onClick={() => {
                        setOpenCreateTestWizard(true)
                        changeView('mocktests')
                      }}
                    >
                      <span className="material-symbols-outlined">add</span>Create Test
                    </button>
                  </div>

                  {/* Stats */}
                  <div className="adb-stats">
                    {[
                      { icon: 'group', cls: 'adb-si-blue', badge: 'Live', bcls: 'adb-badge-green', label: 'TOTAL STUDENTS', val: overviewStats.totalStudents.toLocaleString() },
                      { icon: 'rocket_launch', cls: 'adb-si-purple', badge: 'Active', bcls: 'adb-badge-green', label: 'ACTIVE EXAMS', val: overviewStats.activeMockTests.toLocaleString() },
                      { icon: 'database', cls: 'adb-si-teal', badge: 'Live', bcls: 'adb-badge-blue', label: 'QUESTION COUNT', val: overviewStats.questionCount.toLocaleString() },
                      { icon: 'today', cls: 'adb-si-green', badge: 'Today', bcls: 'adb-badge-green', label: 'ATTEMPTS TODAY', val: overviewStats.attemptsToday.toLocaleString() },
                    ].map(s => (
                      <div key={s.label} className="adb-stat-card">
                        <div className="adb-stat-top">
                          <div className={`adb-stat-icon ${s.cls}`}>
                            <span className="material-symbols-outlined">{s.icon}</span>
                          </div>
                          <span className={`adb-badge ${s.bcls}`}>{s.badge}</span>
                        </div>
                        <p className="adb-stat-label">{s.label}</p>
                        <p className="adb-stat-val">{s.val}</p>
                      </div>
                    ))}
                  </div>

                  <ExamIntegrityAlerts />

                  {/* Chart + Activity */}
                  <div className="adb-mid">
                    <div className="adb-card adb-chart-card">
                      <div className="adb-chart-hdr">
                        <h4 className="adb-card-title">Daily Test Attempts</h4>
                        <div className="adb-chart-tabs">
                          <button
                            type="button"
                            className={`adb-tab ${chartRange === '30d' ? 'adb-tab--on' : ''}`}
                            onClick={() => setChartRange('30d')}
                          >
                            Last 30 Days
                          </button>
                          <button
                            type="button"
                            className={`adb-tab ${chartRange === 'yearly' ? 'adb-tab--on' : ''}`}
                            onClick={() => setChartRange('yearly')}
                          >
                            Yearly
                          </button>
                        </div>
                      </div>
                      <div className="adb-chart-area"><canvas ref={canvasRef} /></div>
                    </div>
                    <div className="adb-card adb-act-card">
                      <div className="adb-act-hdr"><h4 className="adb-card-title">Recent Activity</h4></div>
                      <div className="adb-act-list">
                        {activities.length ? activities.map((a, i) => (
                          <div key={i} className="adb-act-row">
                            <div className={`adb-act-dot ${a.cls}`}>
                              <span className="material-symbols-outlined">{a.icon}</span>
                            </div>
                            <div className="adb-act-body">
                              <p className="adb-act-title">{a.title}</p>
                              <p className="adb-act-sub">{a.sub}</p>
                              <span className="adb-act-time">{a.time}</span>
                            </div>
                          </div>
                        )) : <p className="adb-act-empty">No recent activity in the last 24 hours.</p>}
                      </div>
                      <div className="adb-act-footer">
                        <button
                          type="button"
                          className="adb-view-all"
                          onClick={() => setShowActivitiesModal(true)}
                        >
                          View All Activities
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Bottom */}
                  <div className="adb-bottom">
                    <div className="adb-card adb-quick-card">
                      <h4 className="adb-card-title">Quick Actions</h4>
                      <div className="adb-quick-grid">
                        {QUICK.map(q => (
                          <button key={q.label} className="adb-quick-btn" onClick={() => handleQuickAction(q.label)}>
                            <span className="material-symbols-outlined adb-quick-icon">{q.icon}</span>
                            <span className="adb-quick-label">{q.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="adb-card adb-exam-card">
                      <div className="adb-exam-blob" />
                      <h4 className="adb-card-title">Ongoing: MHT-CET Phase 1</h4>
                      <div className="adb-live"><span className="adb-live-dot" /><span>LIVE MONITORING</span></div>
                      <div className="adb-progress-row"><span>Progress (Completion)</span><span>74%</span></div>
                      <div className="adb-progress-track"><div className="adb-progress-fill" style={{ width: '74%' }} /></div>
                      <div className="adb-exam-meta">
                        <div><p className="adb-meta-label">Active Connections</p><p className="adb-meta-val">12,402</p></div>
                        <div><p className="adb-meta-label">Errors Reported</p><p className="adb-meta-val adb-meta-val--red">0</p></div>
                      </div>
                      <button
                        type="button"
                        className="adb-control-btn"
                        onClick={() => setShowControlRoomModal(true)}
                      >
                        <span className="material-symbols-outlined">monitoring</span>Enter Control Room
                      </button>
                    </div>
                  </div>
                </>
              )}

              {view === 'registrations' && <RegistrationReview admin={currentAdmin} />}
              {view === 'students' && (
                viewProfileId
                  ? <StudentProfile studentId={viewProfileId} onBack={() => setViewProfileId(null)} />
                  : <RegisteredStudents onViewProfile={setViewProfileId} admin={currentAdmin} />
              )}
              {view === 'questions' && <QuestionBank searchQuery={topbarSearch} onCreateTest={(ids) => {
                setQuestionIdsForTest(ids)
                changeView('mocktests')
              }} />}
              {view === 'mocktests' && <AdminMockTests
                initialQuestionIds={questionIdsForTest}
                onInitialQuestionSelectionConsumed={clearQuestionIdsForTest}
                openCreateWizard={openCreateTestWizard}
                onCreateWizardOpened={() => setOpenCreateTestWizard(false)}
              />}
              {view === 'reports' && <AdminExamReports />}
              {view === 'analytics' && <AdminAnalysis />}
              {view === 'settings' && <AdminSettings />}
              </Suspense>
            </div>
          </main>

          {/* ── Admin Mobile Bottom Nav Bar ────────────────────────────── */}
          <nav className="adb-mobile-bottom-nav" aria-label="Admin mobile quick navigation">
            <button
              type="button"
              className={`adb-mob-nav-btn${view === 'overview' ? ' adb-mob-nav-btn--active' : ''}`}
              onClick={() => changeView('overview')}
            >
              <span className="material-symbols-outlined">dashboard</span>
              <span>Overview</span>
            </button>
            <button
              type="button"
              className={`adb-mob-nav-btn${view === 'mocktests' ? ' adb-mob-nav-btn--active' : ''}`}
              onClick={() => changeView('mocktests')}
            >
              <span className="material-symbols-outlined">quiz</span>
              <span>Mocks</span>
            </button>
            <button
              type="button"
              className={`adb-mob-nav-btn${view === 'registrations' ? ' adb-mob-nav-btn--active' : ''}`}
              onClick={() => changeView('registrations')}
            >
              <span className="material-symbols-outlined">how_to_reg</span>
              <span>Regs</span>
            </button>
            <button
              type="button"
              className={`adb-mob-nav-btn${view === 'students' ? ' adb-mob-nav-btn--active' : ''}`}
              onClick={() => changeView('students')}
            >
              <span className="material-symbols-outlined">group</span>
              <span>Students</span>
            </button>
            <button
              type="button"
              className="adb-mob-nav-btn"
              onClick={() => setMobileMenuOpen(true)}
            >
              <span className="material-symbols-outlined">menu_open</span>
              <span>Menu</span>
            </button>
          </nav>
        </div>
      )}
    </>
  )
}
