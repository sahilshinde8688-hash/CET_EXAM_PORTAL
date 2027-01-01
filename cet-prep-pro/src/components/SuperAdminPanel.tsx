import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  Archive,
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Cpu,
  Database,
  Download,
  FileText,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  Search,
  Server,
  Settings,
  Shield,
  Sun,
  Trash2,
  Unlock,
  Users,
  Zap,
} from 'lucide-react'
import {
  adminSettingsAPI,
  superAdminAPI,
  authAPI,
  session,
  type ApiAnalytics,
  type BackupRecord,
  type SafeSystemConfig,
  type SecurityAlert,
  type ServerDiagnostics,
  type SuperAdminStats,
  type SystemLog,
  type SystemPerformancePoint,
  type SystemService,
} from '../lib/api'
import { getSavedTheme, setTheme } from '../theme'
import StorageOptimizationDashboard from './StorageOptimizationDashboard'
import '../superAdmin.css'

interface SuperAdminPanelProps {
  onExitSuperAdmin?: () => void
  onHome?: () => void
  onNotifications?: () => void
}

type NavKey = 'dashboard' | 'admins' | 'server' | 'server-control' | 'security' | 'api' | 'backup' | 'storage' | 'logs'
type SettingsTab = 'overview' | 'server-status' | 'services' | 'maintenance' | 'cache' | 'configuration'

interface AdminItem {
  id: string
  adminCode: string
  name: string
  email: string
  role: string
  status: string
  isLocked: boolean
  branch: string
  joined: string
  lockedReason: string | null
}

const navItems: Array<{ key: NavKey; label: string; icon: typeof LayoutDashboard }> = [
  { key: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { key: 'admins', label: 'Admin Management', icon: Users },
  { key: 'server', label: 'System Settings', icon: Settings },
  { key: 'server-control', label: 'Server Control', icon: Server },
  { key: 'security', label: 'Security Center', icon: Shield },
  { key: 'api', label: 'API & Usage', icon: Zap },
  { key: 'backup', label: 'Backup & Restore', icon: Archive },
  { key: 'storage', label: 'Storage Optimization', icon: Database },
  { key: 'logs', label: 'System Logs', icon: FileText },
]

const formatBytes = (bytes: number) => {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unavailable'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unit]}`
}

const formatUptime = (seconds: number | null | undefined) => {
  if (!seconds && seconds !== 0) return 'Unavailable'
  const days = Math.floor(seconds / 86400)
  const hours = Math.floor((seconds % 86400) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return days ? `${days}d ${hours}h ${minutes}m` : `${hours}h ${minutes}m`
}

export default function SuperAdminPanel({ onExitSuperAdmin, onHome, onNotifications }: SuperAdminPanelProps) {
  const [activeNav, setActiveNav] = useState<NavKey>('dashboard')
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('overview')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [theme, setLocalTheme] = useState(getSavedTheme)
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null)

  const [stats, setStats] = useState<SuperAdminStats | null>(null)
  const [server, setServer] = useState<ServerDiagnostics | null>(null)
  const [admins, setAdmins] = useState<AdminItem[]>([])
  const [alerts, setAlerts] = useState<SecurityAlert[]>([])
  const [apiAnalytics, setApiAnalytics] = useState<ApiAnalytics | null>(null)
  const [performance, setPerformance] = useState<SystemPerformancePoint[]>([])
  const [services, setServices] = useState<SystemService[]>([])
  const [systemConfig, setSystemConfig] = useState<SafeSystemConfig | null>(null)
  const [maintenance, setMaintenance] = useState({ enabled: false, message: '' })
  const [maintenanceDraft, setMaintenanceDraft] = useState('')
  const [backups, setBackups] = useState<BackupRecord[]>([])
  const [logs, setLogs] = useState<SystemLog[]>([])
  const [activity, setActivity] = useState<Array<{ id: string; type: string; description: string; created_at: string }>>([])
  const [adminSearch, setAdminSearch] = useState('')
  const [adminFilter, setAdminFilter] = useState<'all' | 'active' | 'locked'>('all')
  const [showCreateAdmin, setShowCreateAdmin] = useState(false)
  const [newAdmin, setNewAdmin] = useState({ name: '', email: '', role: 'Basic Admin', branch: 'Byculla' })

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type })
    window.setTimeout(() => setToast(null), 3500)
  }, [])

  const loadData = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true)
    const results = await Promise.allSettled([
      superAdminAPI.getOverview(),
      superAdminAPI.getServerStatus(),
      superAdminAPI.getPerformance('24h'),
      superAdminAPI.getMaintenance(),
      superAdminAPI.getServices(),
      superAdminAPI.getApiAnalytics(500),
      superAdminAPI.getSecurityAlerts('all', 'all'),
      superAdminAPI.getBackups(),
      superAdminAPI.getSystemConfig(),
      superAdminAPI.getSystemLogs({ limit: 200 }),
      superAdminAPI.getActivity(),
    ])

    const [
      overview, serverResult, performanceResult, maintenanceResult, servicesResult,
      apiResult, securityResult, backupsResult, configResult, logsResult, activityResult,
    ] = results

    if (overview.status === 'fulfilled' && overview.value.success) {
      setStats(overview.value.stats)
      setAdmins(overview.value.admins.map(record => ({
        id: record.id,
        adminCode: record.admin_code || 'Unavailable',
        name: record.name || 'Unnamed administrator',
        email: record.email,
        role: record.admin_role || record.role || 'Unassigned',
        status: record.status || 'Unknown',
        isLocked: record.is_locked === true,
        branch: record.branch || 'Not assigned',
        joined: record.created_at || '',
        lockedReason: record.locked_reason,
      })))
    }
    if (serverResult.status === 'fulfilled' && serverResult.value.success) setServer(serverResult.value.server)
    if (performanceResult.status === 'fulfilled' && performanceResult.value.success) setPerformance(performanceResult.value.data)
    if (maintenanceResult.status === 'fulfilled' && maintenanceResult.value.success) {
      setMaintenance(maintenanceResult.value.data)
      setMaintenanceDraft(maintenanceResult.value.data.message)
    }
    if (servicesResult.status === 'fulfilled' && servicesResult.value.success) setServices(servicesResult.value.data)
    if (apiResult.status === 'fulfilled' && apiResult.value.success) setApiAnalytics(apiResult.value.analytics)
    if (securityResult.status === 'fulfilled' && securityResult.value.success) setAlerts(securityResult.value.alerts)
    if (backupsResult.status === 'fulfilled' && backupsResult.value.success) setBackups(backupsResult.value.backups)
    if (configResult.status === 'fulfilled' && configResult.value.success) setSystemConfig(configResult.value.data)
    if (logsResult.status === 'fulfilled' && logsResult.value.success) setLogs(logsResult.value.data)
    if (activityResult.status === 'fulfilled' && activityResult.value.success) setActivity(activityResult.value.data)

    setLoading(false)
    setRefreshing(false)
  }, [])

  useEffect(() => {
    void loadData()
    const interval = window.setInterval(() => void loadData(), 30_000)
    return () => window.clearInterval(interval)
  }, [loadData])

  const sectionTitle = navItems.find(item => item.key === activeNav)?.label || 'Dashboard'
  const activeCount = admins.filter(admin => !admin.isLocked).length
  const lockedCount = admins.filter(admin => admin.isLocked).length

  const filteredAdmins = useMemo(() => admins.filter(admin => {
    if (adminFilter === 'active' && admin.isLocked) return false
    if (adminFilter === 'locked' && !admin.isLocked) return false
    const query = adminSearch.toLowerCase()
    return !query || admin.adminCode.toLowerCase().includes(query) || admin.name.toLowerCase().includes(query) || admin.email.toLowerCase().includes(query) || admin.role.toLowerCase().includes(query)
  }), [admins, adminFilter, adminSearch])

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light'
    setTheme(next)
    setLocalTheme(next)
  }

  const handleLogout = async () => {
    try { await authAPI.logout() } catch {}
    session.clear()
    window.location.href = '/login'
  }

  const createAdmin = async () => {
    if (!newAdmin.name.trim() || !newAdmin.email.trim()) {
      showToast('Name and email are required.', 'error')
      return
    }
    try {
      const result = await adminSettingsAPI.createAdmin({
        name: newAdmin.name.trim(),
        email: newAdmin.email.trim(),
        role: newAdmin.role,
        branch: newAdmin.branch,
      })
      setAdmins(current => [{
        id: result.admin.id,
        adminCode: result.admin.admin_code,
        name: result.admin.name,
        email: result.admin.email,
        role: result.admin.admin_role || result.admin.role,
        status: result.admin.status || 'Unknown',
        isLocked: result.admin.is_locked === true,
        branch: result.admin.branch || newAdmin.branch,
        joined: result.admin.created_at || '',
        lockedReason: result.admin.locked_reason,
      }, ...current])
      setShowCreateAdmin(false)
      setNewAdmin({ name: '', email: '', role: 'Basic Admin', branch: 'Byculla' })
      showToast(`Administrator created. ID: ${result.admin.admin_code}. Temporary password: ${result.temporaryPassword}`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to create administrator.', 'error')
    }
  }

  const toggleAdminLock = async (admin: AdminItem) => {
    try {
      if (admin.isLocked) {
        await superAdminAPI.unlockAdmin(admin.id)
      } else {
        await superAdminAPI.lockAdmin(admin.id, 'Suspended by Super Admin')
      }
      setAdmins(current => current.map(item => item.id === admin.id
        ? { ...item, isLocked: !item.isLocked, lockedReason: item.isLocked ? null : 'Suspended by Super Admin' }
        : item))
      showToast(`Administrator ${admin.isLocked ? 'activated' : 'suspended'} successfully.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to update administrator.', 'error')
    }
  }

  const deleteAdmin = async (admin: AdminItem) => {
    if (!window.confirm(`Delete ${admin.name}? This action cannot be undone.`)) return
    try {
      await adminSettingsAPI.deleteAdmin(admin.id)
      setAdmins(current => current.filter(item => item.id !== admin.id))
      showToast('Administrator deleted.')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to delete administrator.', 'error')
    }
  }

  const forceLogoutAdmin = async (admin: AdminItem) => {
    if (!window.confirm(`Force logout all active sessions for ${admin.name}?`)) return
    try {
      await superAdminAPI.forceLogoutAdmin(admin.id)
      showToast(`Active sessions terminated for ${admin.name}.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to terminate sessions.', 'error')
    }
  }

  const saveMaintenance = async () => {
    if (maintenance.enabled && !window.confirm('Enable maintenance mode and restrict normal access?')) return
    if (!maintenance.enabled && !window.confirm('Disable maintenance mode and restore normal access?')) return
    try {
      await superAdminAPI.toggleMaintenance(maintenance.enabled, maintenanceDraft)
      setMaintenance(current => ({ ...current, message: maintenanceDraft }))
      showToast(`Maintenance mode ${maintenance.enabled ? 'enabled' : 'disabled'}.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to update maintenance mode.', 'error')
    }
  }

  const clearCache = async (type: 'application' | 'config' | 'view' | 'redis') => {
    try {
      await superAdminAPI.clearCache(type)
      showToast(`${type.charAt(0).toUpperCase() + type.slice(1)} cache cleared.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to clear cache.', 'error')
    }
  }

  const createBackup = async () => {
    try {
      const result = await superAdminAPI.triggerBackup('full_db')
      if (result.backup) setBackups(current => [result.backup, ...current])
      showToast('Database backup created.')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to create backup.', 'error')
    }
  }

  const resolveAlert = async (alert: SecurityAlert) => {
    try {
      await superAdminAPI.resolveSecurityAlert(alert.id)
      setAlerts(current => current.map(item => item.id === alert.id ? { ...item, status: 'resolved' } : item))
      showToast('Security alert resolved.')
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Unable to resolve alert.', 'error')
    }
  }

  const exportLogs = () => {
    const csv = [
      ['Time', 'Severity', 'Method', 'Endpoint', 'Status', 'Response ms', 'Message'].join(','),
      ...logs.map(log => [log.created_at, log.severity, log.method, log.endpoint, log.status_code, log.response_time_ms, log.message].map(value => `"${String(value ?? '').replace(/"/g, '""')}"`).join(',')),
    ].join('\n')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'cetnova-system-logs.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  const filteredLogs = useMemo(() => {
    const query = searchQuery.toLowerCase()
    if (!query) return logs
    return logs.filter(log =>
      log.endpoint.toLowerCase().includes(query) ||
      log.message.toLowerCase().includes(query) ||
      log.method.toLowerCase().includes(query)
    )
  }, [logs, searchQuery])

  const kpiCards = [
    { label: 'Registered students', value: stats?.totalStudents, icon: Users, tone: 'blue' },
    { label: 'Active users', value: stats?.todayAttempts, icon: Activity, tone: 'green' },
    { label: 'Administrators', value: stats?.totalAdmins, icon: Shield, tone: 'coral' },
    { label: 'Mock tests', value: stats?.totalMockTests, icon: FileText, tone: 'violet' },
  ]

  return (
    <div className={`sap-layout-root ${collapsed ? 'sap-is-collapsed' : ''}`}>
      {toast && (
        <div className={`sap-toast ${toast.type}`} role="status">
          {toast.type === 'success' ? <Shield size={16} /> : <AlertTriangle size={16} />}
          {toast.message}
        </div>
      )}
      {mobileNavOpen && <button className="sap-sidebar-backdrop" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}

      <aside className={`sap-sidebar ${mobileNavOpen ? 'sap-sidebar--mobile-open' : ''}`}>
        <div className="sap-sidebar-top">
          <button type="button" className="sap-sidebar-brand" onClick={onHome} aria-label="CETNova home">
            <img className="sap-brand-logo" src="/logo.png" alt="CETNova" />
            <span className="sap-brand-copy"><small>Super Admin</small></span>
          </button>
          <button className="sap-collapse-button" type="button" onClick={() => setCollapsed(value => !value)} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
            <ChevronLeft size={16} />
          </button>
        </div>

        <nav className="sap-nav-list" aria-label="Super Admin navigation">
          {navItems.map(item => {
            const Icon = item.icon
            return (
              <button
                key={item.key}
                type="button"
                className={`sap-nav-item ${activeNav === item.key ? 'active' : ''}`}
                onClick={() => { setActiveNav(item.key); setMobileNavOpen(false) }}
                title={collapsed ? item.label : undefined}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

        <div className="sap-sidebar-footer">
          {onExitSuperAdmin && (
            <button type="button" className="sap-back-button" onClick={onExitSuperAdmin}>
              <ChevronLeft size={16} /><span>Back to portal</span>
            </button>
          )}
          <button type="button" className="sap-profile-card" onClick={handleLogout}>
            <span className="sap-avatar">SA</span>
            <span className="sap-profile-copy"><strong>Super Admin</strong><small>Administrator</small></span>
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      <section className="sap-main">
        <header className="sap-topbar">
          <div className="sap-topbar-left">
            <button type="button" className="sap-mobile-menu" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>
            <div className="sap-breadcrumb"><span>CETNova</span><ChevronRight size={14} /><strong>{sectionTitle}</strong></div>
          </div>
          <div className="sap-topbar-actions">
            <label className="sap-global-search">
              <Search size={16} />
              <input value={searchQuery} onChange={event => setSearchQuery(event.target.value)} placeholder="Search this page" aria-label="Search this page" />
            </label>
            <button type="button" className="sap-icon-button" onClick={onNotifications} title="Notifications"><Bell size={18} /><span className="sap-unread-dot" /></button>
            <button type="button" className="sap-icon-button" onClick={toggleTheme} title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}>
              {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
            </button>
            <button type="button" className="sap-icon-button" title="Help"><CircleHelp size={18} /></button>
            <button type="button" className="sap-topbar-profile" onClick={handleLogout}>
              <span className="sap-avatar-small">SA</span><span>Super Admin</span><ChevronDown size={14} />
            </button>
          </div>
        </header>

        <main className="sap-body">
          <div className="sap-page-heading">
            <div><span className="sap-eyebrow">Control center</span><h1>{sectionTitle}</h1></div>
            <button type="button" className="sap-refresh-button" onClick={() => void loadData(true)} disabled={refreshing}>
              <RefreshCw size={16} className={refreshing ? 'sap-spin' : ''} /> {refreshing ? 'Refreshing' : 'Refresh'}
            </button>
          </div>

          {loading && !stats ? (
            <div className="sap-loading" aria-live="polite"><span /><span /><span /></div>
          ) : (
            <>
              {activeNav === 'dashboard' && (
                <>
                  <div className="sap-kpi-grid">
                    {kpiCards.map(card => {
                      const Icon = card.icon
                      return (
                        <article className="sap-kpi-card" key={card.label}>
                          <div className={`sap-kpi-icon ${card.tone}`}><Icon size={20} /></div>
                          <div><span>{card.label}</span><strong>{card.value?.toLocaleString() ?? 'Unavailable'}</strong></div>
                        </article>
                      )
                    })}
                  </div>
                  <div className="sap-dashboard-grid">
                    <section className="sap-panel sap-performance-panel">
                      <div className="sap-panel-header"><div><h2>System performance</h2><p>Last 24 hours</p></div></div>
                      {performance.length ? (
                        <div className="sap-mini-chart">
                          {performance.slice(-24).map((point, index) => (
                            <span key={`${point.bucket_start}-${index}`} title={`${point.cpu_usage ?? 0}% CPU`} style={{ height: `${Math.max(8, Math.min(100, point.cpu_usage ?? 0))}%` }} />
                          ))}
                        </div>
                      ) : <div className="sap-empty">No performance samples returned.</div>}
                    </section>
                    <section className="sap-panel">
                      <div className="sap-panel-header"><div><h2>System health</h2><p>Current server state</p></div></div>
                      <div className="sap-health-list">
                        <div><span>Server</span><strong className={server ? 'positive' : ''}>{server ? 'Available' : 'Unavailable'}</strong></div>
                        <div><span>Database</span><strong>{server?.database || 'Unavailable'}</strong></div>
                        <div><span>API requests today</span><strong>{stats?.todayApiCalls?.toLocaleString() ?? 'Unavailable'}</strong></div>
                        <div><span>Storage</span><strong>{stats?.serverQuick.memoryUsagePercent != null ? `${stats.serverQuick.memoryUsagePercent}% memory` : 'Unavailable'}</strong></div>
                      </div>
                    </section>
                  </div>
                  <section className="sap-panel">
                    <div className="sap-panel-header"><div><h2>Recent system activity</h2><p>Latest administrative and system events</p></div></div>
                    <div className="sap-activity-list">
                      {activity.map(item => (
                        <div className="sap-activity-row" key={item.id}><span className="sap-activity-icon"><Activity size={15} /></span><div><strong>{item.type}</strong><p>{item.description}</p></div><time>{new Date(item.created_at).toLocaleString()}</time></div>
                      ))}
                      {!activity.length && <div className="sap-empty">No system activity returned.</div>}
                    </div>
                  </section>
                </>
              )}

              {activeNav === 'admins' && (
                <section className="sap-panel">
                  <div className="sap-panel-header sap-admin-header sap-admins-panel-header">
                    <div><h2>Administrators</h2><p>{activeCount} active · {lockedCount} suspended</p></div>
                    <button type="button" className="sap-primary-button" onClick={() => setShowCreateAdmin(true)}>Create administrator</button>
                  </div>
                  <div className="sap-toolbar">
                    <label className="sap-inline-search"><Search size={16} /><input value={adminSearch} onChange={event => setAdminSearch(event.target.value)} placeholder="Search administrators" /></label>
                    <div className="sap-segmented">
                      {(['all', 'active', 'locked'] as const).map(filter => <button key={filter} type="button" className={adminFilter === filter ? 'active' : ''} onClick={() => setAdminFilter(filter)}>{filter}</button>)}
                    </div>
                  </div>
                  <div className="sap-table-wrap">
                    <table className="sap-table sap-admin-table">
                      <thead><tr><th>Administrator</th><th>Role</th><th>Branch</th><th>Status</th><th>Joined</th><th aria-label="Actions" /></tr></thead>
                      <tbody>
                        {filteredAdmins.map(admin => (
                          <tr key={admin.id}>
                            <td><strong>{admin.name}</strong><span>{admin.adminCode}</span><span>{admin.email}</span></td>
                            <td><span className="sap-role-badge">{admin.role}</span></td>
                            <td>{admin.branch}</td>
                            <td><span className={`sap-status-badge ${admin.isLocked ? 'locked' : 'active'}`}>{admin.isLocked ? 'Suspended' : 'Active'}</span></td>
                            <td>{admin.joined ? new Date(admin.joined).toLocaleDateString() : 'Unavailable'}</td>
                            <td className="sap-row-actions">
                              <button type="button" title={admin.isLocked ? 'Activate' : 'Suspend'} onClick={() => void toggleAdminLock(admin)}>{admin.isLocked ? <Unlock size={16} /> : <Lock size={16} />}</button>
                              <button type="button" title="Force logout" onClick={() => void forceLogoutAdmin(admin)}><LogOut size={16} /></button>
                              <button type="button" title="Delete" className="danger" onClick={() => void deleteAdmin(admin)}><Trash2 size={16} /></button>
                            </td>
                          </tr>
                        ))}
                        {!filteredAdmins.length && <tr><td colSpan={6}><div className="sap-empty">No administrators match this view.</div></td></tr>}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {activeNav === 'server' && (
                <section className="sap-panel sap-settings-panel">
                  <nav className="sap-settings-tabs">
                    {([
                      ['overview', 'Overview'], ['server-status', 'Server Status'], ['services', 'Service Management'],
                      ['maintenance', 'Maintenance'], ['cache', 'Cache'], ['configuration', 'Configuration'],
                    ] as Array<[SettingsTab, string]>).map(([key, label]) => (
                      <button type="button" key={key} className={settingsTab === key ? 'active' : ''} onClick={() => setSettingsTab(key)}>{label}</button>
                    ))}
                  </nav>

                  {(settingsTab === 'overview' || settingsTab === 'server-status') && (
                    <div className="sap-resource-grid">
                      {[
                        ['CPU usage', server?.cpuUsage != null ? `${server.cpuUsage.toFixed(1)}%` : 'Unavailable', server?.cpuCores ? `${server.cpuCores} cores` : 'Core count unavailable'],
                        ['Memory usage', server?.systemMemory.usagePercent != null ? `${server.systemMemory.usagePercent.toFixed(1)}%` : 'Unavailable', server?.systemMemory.totalMB ? `${server.systemMemory.usedMB ?? 0} / ${server.systemMemory.totalMB} MB` : 'Memory unavailable'],
                        ['Disk usage', server?.diskUsage != null ? `${server.diskUsage.toFixed(1)}%` : 'Unavailable', server?.diskTotalGB != null ? `${server.diskUsedGB ?? 0} / ${server.diskTotalGB} GB` : 'Disk unavailable'],
                        ['Server load', server?.loadLabel || 'Unavailable', server?.loadAverage != null ? `${server.loadAverage.toFixed(2)} average` : 'Load unavailable'],
                      ].map(([label, value, detail]) => (
                        <article className="sap-resource-card" key={label}><span>{label}</span><strong>{value}</strong><small>{detail}</small></article>
                      ))}
                      <article className="sap-resource-card"><span>Runtime</span><strong>{server?.nodeVersion || 'Unavailable'}</strong><small>{server?.environment || 'Environment unavailable'}</small></article>
                      <article className="sap-resource-card"><span>Uptime</span><strong>{formatUptime(server?.uptimeSeconds)}</strong><small>Process: {formatUptime(server?.processUptimeSeconds)}</small></article>
                      <article className="sap-resource-card"><span>Database</span><strong>{server?.database || 'Unavailable'}</strong><small>{server?.databaseVersion || 'Version unavailable'}</small></article>
                    </div>
                  )}

                  {settingsTab === 'services' && (
                    <div className="sap-service-grid">
                      {services.map(service => (
                        <article className="sap-service-card" key={service.id}>
                          <div><span className={`sap-service-dot ${service.status}`} /><strong>{service.name}</strong></div>
                          <span className={`sap-status-badge ${service.status === 'running' ? 'active' : 'locked'}`}>{service.status}</span>
                          {service.reason && <p>{service.reason}</p>}
                        </article>
                      ))}
                      {!services.length && <div className="sap-empty">No service status returned.</div>}
                    </div>
                  )}

                  {settingsTab === 'maintenance' && (
                    <div className="sap-maintenance-form">
                      <div className="sap-switch-row"><div><strong>Maintenance mode</strong><p>Restrict access to normal users while maintenance is active.</p></div><button type="button" className={`sap-switch ${maintenance.enabled ? 'active' : ''}`} aria-pressed={maintenance.enabled} onClick={() => setMaintenance(current => ({ ...current, enabled: !current.enabled }))}><span /></button></div>
                      <label>Announcement message<textarea value={maintenanceDraft} onChange={event => setMaintenanceDraft(event.target.value)} rows={5} /></label>
                      <button type="button" className="sap-primary-button" onClick={() => void saveMaintenance()}>Save changes</button>
                    </div>
                  )}

                  {settingsTab === 'cache' && (
                    <div className="sap-action-grid">
                      {(['application', 'config', 'view', 'redis'] as const).map(type => (
                        <article className="sap-action-card" key={type}><div><strong>{type === 'application' ? 'Application cache' : `${type} cache`}</strong><p>Clear the selected server cache type.</p></div><button type="button" onClick={() => void clearCache(type)}>Clear cache</button></article>
                      ))}
                    </div>
                  )}

                  {settingsTab === 'configuration' && (
                    <div className="sap-config-grid">
                      {systemConfig ? Object.entries(systemConfig).map(([key, value]) => (
                        <div key={key}><span>{key.replace(/([A-Z])/g, ' $1')}</span><strong>{typeof value === 'boolean' ? (value ? 'Enabled' : 'Disabled') : String(value)}</strong></div>
                      )) : <div className="sap-empty">No safe system configuration returned.</div>}
                    </div>
                  )}
                </section>
              )}

              {activeNav === 'server-control' && (
                <section className="sap-control-grid">
                  <article className="sap-panel sap-control-card"><div className="sap-control-icon"><Server size={22} /></div><span>Server status</span><strong>{server ? 'Operational' : 'Unavailable'}</strong><p>{server?.hostname || 'Hostname unavailable'} · {server?.platform || 'Platform unavailable'}</p></article>
                  <article className="sap-panel sap-control-card"><div className="sap-control-icon"><Cpu size={22} /></div><span>CPU</span><strong>{server?.cpuUsage != null ? `${server.cpuUsage.toFixed(1)}%` : 'Unavailable'}</strong><p>{server?.cpu.model || 'CPU model unavailable'}</p></article>
                  <article className="sap-panel sap-control-card"><div className="sap-control-icon"><Database size={22} /></div><span>Database</span><strong>{server?.database || 'Unavailable'}</strong><p>{server?.databaseVersion || 'Version unavailable'}</p></article>
                  <article className="sap-panel sap-control-card"><div className="sap-control-icon"><Activity size={22} /></div><span>Runtime</span><strong>{server?.nodeVersion || 'Unavailable'}</strong><p>Process uptime: {formatUptime(server?.processUptimeSeconds)}</p></article>
                </section>
              )}

              {activeNav === 'security' && (
                <>
                  <div className="sap-kpi-grid">
                    {[
                      ['Active alerts', stats?.activeAlertsCount, AlertTriangle],
                      ['Locked accounts', stats?.lockedAdmins, Lock],
                      ['Security events', alerts.length, Shield],
                      ['Resolved alerts', alerts.filter(alert => alert.status === 'resolved').length, Activity],
                    ].map(([label, value, Icon]) => (
                      <article className="sap-kpi-card" key={String(label)}><div className="sap-kpi-icon coral">{typeof Icon === 'function' ? <Icon size={20} /> : null}</div><div><span>{String(label)}</span><strong>{typeof value === 'number' ? value.toLocaleString() : 'Unavailable'}</strong></div></article>
                    ))}
                  </div>
                  <section className="sap-panel">
                    <div className="sap-panel-header"><div><h2>Security alerts</h2><p>Alerts returned by the security service</p></div></div>
                    <div className="sap-alert-list">
                      {alerts.map(alert => (
                        <article className="sap-alert-row" key={alert.id}>
                          <span className={`sap-severity ${alert.severity}`}>{alert.severity}</span>
                          <div><strong>{alert.alert_type}</strong><p>{alert.description}</p></div>
                          <time>{new Date(alert.created_at).toLocaleString()}</time>
                          {alert.status !== 'resolved' ? <button type="button" onClick={() => void resolveAlert(alert)}>Resolve</button> : <span className="sap-status-badge active">Resolved</span>}
                        </article>
                      ))}
                      {!alerts.length && <div className="sap-empty">No security alerts returned.</div>}
                    </div>
                  </section>
                </>
              )}

              {activeNav === 'api' && (
                <>
                  <div className="sap-kpi-grid">
                    {[
                      ['Total requests', apiAnalytics?.totalRequests],
                      ['Successful', apiAnalytics?.successfulRequests],
                      ['4xx errors', apiAnalytics?.clientErrors4xx],
                      ['5xx errors', apiAnalytics?.serverErrors5xx],
                      ['Average response', apiAnalytics?.averageResponseTimeMs != null ? `${apiAnalytics.averageResponseTimeMs.toFixed(0)} ms` : null],
                    ].map(([label, value]) => (
                      <article className="sap-kpi-card" key={String(label)}><div className="sap-kpi-icon blue"><Zap size={20} /></div><div><span>{String(label)}</span><strong>{typeof value === 'number' ? value.toLocaleString() : String(value ?? 'Unavailable')}</strong></div></article>
                    ))}
                  </div>
                  <section className="sap-panel">
                    <div className="sap-panel-header"><div><h2>Endpoint activity</h2><p>Most frequently requested endpoints</p></div></div>
                    <div className="sap-table-wrap"><table className="sap-table"><thead><tr><th>Endpoint</th><th>Method</th><th>Requests</th><th>Avg. response</th></tr></thead><tbody>
                      {apiAnalytics?.topEndpoints.map(endpoint => <tr key={`${endpoint.method}-${endpoint.endpoint}`}><td><code>{endpoint.endpoint}</code></td><td>{endpoint.method}</td><td>{endpoint.count.toLocaleString()}</td><td>{endpoint.avgResponseTimeMs.toFixed(0)} ms</td></tr>)}
                      {!apiAnalytics?.topEndpoints.length && <tr><td colSpan={4}><div className="sap-empty">No endpoint activity returned.</div></td></tr>}
                    </tbody></table></div>
                  </section>
                </>
              )}

              {activeNav === 'backup' && (
                <section className="sap-panel">
                  <div className="sap-panel-header sap-admin-header"><div><h2>Backups</h2><p>{backups.length} recorded backups</p></div><button type="button" className="sap-primary-button" onClick={() => void createBackup()}><Archive size={16} /> Create backup</button></div>
                  <div className="sap-table-wrap"><table className="sap-table"><thead><tr><th>Backup</th><th>Type</th><th>Size</th><th>Status</th><th>Created</th></tr></thead><tbody>
                    {backups.map(backup => <tr key={backup.id}><td><strong>{backup.file_name}</strong></td><td>{backup.backup_type}</td><td>{formatBytes(backup.file_size_bytes)}</td><td><span className={`sap-status-badge ${backup.status === 'completed' ? 'active' : 'locked'}`}>{backup.status}</span></td><td>{new Date(backup.created_at).toLocaleString()}</td></tr>)}
                    {!backups.length && <tr><td colSpan={5}><div className="sap-empty">No backups returned.</div></td></tr>}
                  </tbody></table></div>
                </section>
              )}

              {activeNav === 'storage' && <StorageOptimizationDashboard />}

              {activeNav === 'logs' && (
                <section className="sap-panel">
                  <div className="sap-panel-header sap-admin-header"><div><h2>System logs</h2><p>API and system event records</p></div><button type="button" className="sap-secondary-button" onClick={exportLogs}><Download size={16} /> Export CSV</button></div>
                  <div className="sap-table-wrap"><table className="sap-table"><thead><tr><th>Timestamp</th><th>Severity</th><th>Method</th><th>Endpoint</th><th>Status</th><th>Response</th><th>Message</th></tr></thead><tbody>
                    {filteredLogs.map(log => <tr key={log.id}><td>{new Date(log.created_at).toLocaleString()}</td><td><span className={`sap-severity ${log.severity}`}>{log.severity}</span></td><td><code>{log.method}</code></td><td><code>{log.endpoint}</code></td><td>{log.status_code}</td><td>{log.response_time_ms} ms</td><td>{log.message}</td></tr>)}
                    {!filteredLogs.length && <tr><td colSpan={7}><div className="sap-empty">No system logs match this view.</div></td></tr>}
                  </tbody></table></div>
                </section>
              )}
            </>
          )}
        </main>
      </section>

      {showCreateAdmin && (
        <div className="sap-modal-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) setShowCreateAdmin(false) }}>
          <div className="sap-modal" role="dialog" aria-modal="true" aria-labelledby="create-admin-title">
            <div className="sap-modal-header"><div><span className="sap-eyebrow">Access control</span><h2 id="create-admin-title">Create administrator</h2></div><button type="button" onClick={() => setShowCreateAdmin(false)} aria-label="Close">×</button></div>
            <div className="sap-modal-form">
              <label>Full name<input value={newAdmin.name} onChange={event => setNewAdmin(current => ({ ...current, name: event.target.value }))} /></label>
              <label>Email address<input type="email" value={newAdmin.email} onChange={event => setNewAdmin(current => ({ ...current, email: event.target.value }))} /></label>
              <label>Role<select value={newAdmin.role} onChange={event => setNewAdmin(current => ({ ...current, role: event.target.value }))}><option>Basic Admin</option></select></label>
              <label>Branch<select value={newAdmin.branch} onChange={event => setNewAdmin(current => ({ ...current, branch: event.target.value }))}><option>Byculla</option><option>Worli</option><option>Prabhadevi</option></select></label>
            </div>
            <div className="sap-modal-actions"><button type="button" className="sap-secondary-button" onClick={() => setShowCreateAdmin(false)}>Cancel</button><button type="button" className="sap-primary-button" onClick={() => void createAdmin()}>Create administrator</button></div>
          </div>
        </div>
      )}
    </div>
  )
}
