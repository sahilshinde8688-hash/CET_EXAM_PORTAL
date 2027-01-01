import { useEffect, useMemo, useState } from 'react'
import { Bell, CheckCheck, ChevronLeft, ChevronRight, Search, Trash2, X } from 'lucide-react'
import { notificationsAPI, type StudentNotification } from '../lib/api'
import StudentTopbar from './StudentTopbar'
import './notification-center.css'

type Role = 'student' | 'admin' | 'super_admin'

interface Props {
  role: Role
  onNavigate?: (targetPage: string) => void
  mobileNavOpen?: boolean
  onOpenMobileNav?: () => void
}

const PAGE_SIZE = 20
const categoryLabels: Record<StudentNotification['category'], string> = {
  exam_update: 'Exam',
  test_assignment: 'Test assignment',
  result: 'Result',
  reminder: 'Reminder',
  system_alert: 'System',
}

export default function NotificationCenterPage({ role, onNavigate, mobileNavOpen = false, onOpenMobileNav }: Props) {
  const [notifications, setNotifications] = useState<StudentNotification[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState<'all' | 'unread' | 'read' | 'important' | 'system'>('all')
  const [category, setCategory] = useState<'all' | StudentNotification['category']>('all')
  const [sort, setSort] = useState<'newest' | 'oldest'>('newest')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [unreadCount, setUnreadCount] = useState(0)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const response = await notificationsAPI.list(100, 0)
      setNotifications(response.notifications)
      setTotal(response.total)
      setUnreadCount(response.unreadCount)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Notifications could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void load() }, [])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return notifications
      .filter(item => !query || `${item.title} ${item.message}`.toLowerCase().includes(query))
      .filter(item => category === 'all' || item.category === category)
      .filter(item => {
        if (status === 'unread') return !item.readAt
        if (status === 'read') return Boolean(item.readAt)
        if (status === 'important') return item.category === 'system_alert' || item.category === 'test_assignment'
        if (status === 'system') return item.category === 'system_alert'
        return true
      })
      .sort((left, right) => {
        const delta = Date.parse(left.createdAt) - Date.parse(right.createdAt)
        return sort === 'newest' ? -delta : delta
      })
  }, [notifications, search, category, status, sort])

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const visible = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)

  useEffect(() => setPage(1), [search, status, category, sort])

  const markRead = async (item: StudentNotification) => {
    if (item.readAt) return
    setBusyId(item._id)
    try {
      const response = await notificationsAPI.markRead(item._id)
      setNotifications(current => current.map(value => value._id === item._id ? response.notification : value))
      setUnreadCount(count => Math.max(0, count - 1))
    } finally {
      setBusyId(null)
    }
  }

  const openNotification = async (item: StudentNotification) => {
    await markRead(item)
    if (item.targetPage) onNavigate?.(item.targetPage)
  }

  const deleteNotification = async (id: string) => {
    setBusyId(id)
    try {
      await notificationsAPI.delete(id)
      setNotifications(current => current.filter(item => item._id !== id))
      setTotal(count => Math.max(0, count - 1))
    } finally {
      setBusyId(null)
    }
  }

  const clearAll = async () => {
    setBusyId('clear')
    try {
      await notificationsAPI.clearAll()
      setNotifications([])
      setTotal(0)
      setUnreadCount(0)
      setConfirmClear(false)
    } finally {
      setBusyId(null)
    }
  }

  const markAllRead = async () => {
    setBusyId('all')
    try {
      await notificationsAPI.markAllRead()
      const readAt = new Date().toISOString()
      setNotifications(current => current.map(item => item.readAt ? item : { ...item, readAt }))
      setUnreadCount(0)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <main className={role === 'student' ? 'db-main' : undefined}>
      {role === 'student' && <StudentTopbar pageTitle="Notifications" onNavigate={target => onNavigate?.(target)} mobileNavOpen={mobileNavOpen} onOpenMobileNav={onOpenMobileNav || (() => {})} />}
      <div className="ncp-page">
      <header className="ncp-header">
        <div>
          <span className="ncp-eyebrow">{role === 'student' ? 'STUDENT' : role === 'super_admin' ? 'SUPER ADMIN' : 'ADMIN'} · NOTIFICATION CENTER</span>
          <h1>Notifications</h1>
          <p>Stay updated with tests, results, account activity and platform alerts.</p>
        </div>
        <div className="ncp-header-actions">
          <button type="button" className="ncp-button ncp-button--subtle" disabled={!unreadCount || busyId === 'all'} onClick={() => void markAllRead()}><CheckCheck size={16} />Mark all read</button>
          <button type="button" className="ncp-button ncp-button--danger" disabled={!total || busyId === 'clear'} onClick={() => setConfirmClear(true)}><Trash2 size={16} />Clear all</button>
        </div>
      </header>

      <section className="ncp-toolbar" aria-label="Notification filters">
        <label className="ncp-search"><Search size={17} /><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search notifications" /></label>
        <select value={status} onChange={event => setStatus(event.target.value as typeof status)}>
          <option value="all">All notifications</option><option value="unread">Unread</option><option value="read">Read</option><option value="important">Important</option><option value="system">System</option>
        </select>
        <select value={category} onChange={event => setCategory(event.target.value as typeof category)}>
          <option value="all">All types</option>{Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <select value={sort} onChange={event => setSort(event.target.value as typeof sort)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select>
      </section>

      {loading ? <div className="ncp-state">Loading notifications…</div> : error ? <div className="ncp-state ncp-state--error" role="alert">{error}<button type="button" onClick={() => void load()}>Retry</button></div> : !visible.length ? (
        <div className="ncp-state"><Bell size={28} /><strong>No notifications found</strong><span>Try another filter or search.</span></div>
      ) : (
        <div className="ncp-list">
          {visible.map(item => (
            <article className={`ncp-card ncp-card--${item.category}${item.readAt ? '' : ' is-unread'}`} key={item._id}>
              <button type="button" className="ncp-card-open" onClick={() => void openNotification(item)}>
                <span className="ncp-card-icon"><Bell size={18} /></span>
                <span className="ncp-card-copy">
                  <span className="ncp-card-heading"><strong>{item.title}</strong>{!item.readAt && <i>Unread</i>}</span>
                  <span>{item.message}</span>
                  <small>{categoryLabels[item.category]} · {new Date(item.createdAt).toLocaleString()}</small>
                </span>
              </button>
              <div className="ncp-card-actions">
                {!item.readAt && <button type="button" disabled={busyId === item._id} onClick={() => void markRead(item)}><CheckCheck size={16} />Mark read</button>}
                <button type="button" disabled={busyId === item._id} onClick={() => void deleteNotification(item._id)}><Trash2 size={15} />Delete</button>
              </div>
            </article>
          ))}
        </div>
      )}

      {!loading && pageCount > 1 && <div className="ncp-pagination"><button type="button" disabled={page === 1} onClick={() => setPage(value => value - 1)}><ChevronLeft size={16} />Previous</button><span>Page {page} of {pageCount}</span><button type="button" disabled={page === pageCount} onClick={() => setPage(value => value + 1)}>Next<ChevronRight size={16} /></button></div>}

      {confirmClear && <div className="ncp-confirm-backdrop" role="presentation"><section className="ncp-confirm" role="dialog" aria-modal="true" aria-labelledby="ncp-clear-title"><button type="button" className="ncp-confirm-close" aria-label="Close" onClick={() => setConfirmClear(false)}><X size={18} /></button><h2 id="ncp-clear-title">Clear all notifications?</h2><p>This permanently removes every notification from your account.</p><div><button type="button" className="ncp-button ncp-button--subtle" onClick={() => setConfirmClear(false)}>Cancel</button><button type="button" className="ncp-button ncp-button--danger" disabled={busyId === 'clear'} onClick={() => void clearAll()}>Clear all</button></div></section></div>}
      </div>
    </main>
  )
}
