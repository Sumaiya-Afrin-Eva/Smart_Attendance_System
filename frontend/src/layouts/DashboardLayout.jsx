import { useState, useRef, useEffect } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell, BookOpen, CalendarDays, ChevronLeft, ChevronRight, ClipboardCheck, FileText,
  GraduationCap, LayoutDashboard, LogOut, Menu, Radio, Settings,
  Scan, ScrollText, ShieldAlert, UserRound, Users, X, Clock,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'


export const NAV = {
  teacher: [
    { to: '/teacher', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/teacher/routine', label: 'Class Routine', icon: CalendarDays },
    { to: '/teacher/my-courses', label: 'Your courses', icon: BookOpen },
    { to: '/teacher/history', label: 'Class History', icon: FileText },
    { to: '/teacher/analytics', label: 'Analytics', icon: Radio },
    { to: '/teacher/settings', label: 'Settings', icon: Settings },
  ],
  student: [
    { to: '/student', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/student/routine', label: 'My Routine', icon: CalendarDays },
    { to: '/student/attendance', label: 'My Attendance', icon: ClipboardCheck },
    { to: '/student/courses', label: 'My Courses', icon: BookOpen },
    { to: '/student/profile', label: 'Academic Profile', icon: UserRound },
  ],
  system_admin: [
    { to: '/admin/system-admin', label: 'CSE System Admin Dashboard', icon: LayoutDashboard, end: true },
    { to: '/admin/courses', label: 'Course Management', icon: BookOpen },
    { to: '/admin/routine', label: 'Routine Management', icon: CalendarDays },
    { to: '/admin/assignments', label: 'Teacher Assignment', icon: ClipboardCheck },
    { to: '/admin/teachers', label: 'Teacher Management', icon: Users },
  ],
  eee_system_admin: [
    { to: '/admin/eee-system-admin', label: 'EEE System Admin Dashboard', icon: LayoutDashboard, end: true },
    { to: '/admin/courses', label: 'Course Management', icon: BookOpen },
    { to: '/admin/routine', label: 'Routine Management', icon: CalendarDays },
    { to: '/admin/assignments', label: 'Teacher Assignment', icon: ClipboardCheck },
    { to: '/admin/teachers', label: 'Teacher Management', icon: Users },
  ],
  admin: [
    { to: '/admin/student-admin', label: 'CSE Student Admin Dashboard', icon: LayoutDashboard, end: true },
    { to: '/admin/students', label: 'Student Records', icon: GraduationCap, end: true },
    { to: '/admin/students/new', label: 'Add Student', icon: UserRound, end: true },
    { to: '/admin/course-assignments', label: 'Course Assignments', icon: Users },
  ],
  eee_admin: [
    { to: '/admin/eee-student-admin', label: 'EEE Student Admin Dashboard', icon: LayoutDashboard, end: true },
    { to: '/admin/students', label: 'Student Records', icon: GraduationCap, end: true },
    { to: '/admin/students/new', label: 'Add Student', icon: UserRound, end: true },
    { to: '/admin/course-assignments', label: 'Course Assignments', icon: Users },
  ],
  super_admin: [
    { to: '/admin/super-admin', label: 'Super Admin Dashboard', icon: LayoutDashboard, end: true },
    { to: '/admin/super-admin-tenures', label: 'Super Admin History', icon: Clock },
    { to: '/admin/kiosks', label: 'Kiosk & Admin Setup', icon: Scan },
    { to: '/admin/audit-logs', label: 'Audit Log', icon: ScrollText },
    { to: '/admin/settings', label: 'System Settings', icon: Settings },
  ],
}

export function getNavForRole(role, superAdminScope = null) {
  if (!role) return []
  if (role === 'super_admin' && superAdminScope?.dept) {
    const dept = superAdminScope.dept.toUpperCase()
    const deptSlug = dept.toLowerCase()
    if (superAdminScope.scopeType === 'student') {
      const dashPath = dept === 'CSE' ? '/admin/student-admin' : `/admin/${deptSlug}-student-admin`
      return [
        { to: dashPath, label: `${dept} Student Admin Dashboard`, icon: LayoutDashboard, end: true },
        { to: '/admin/students', label: 'Student Records', icon: GraduationCap, end: true },
        { to: '/admin/students/new', label: 'Add Student', icon: UserRound, end: true },
        { to: '/admin/course-assignments', label: 'Course Assignments', icon: Users },
      ]
    }
    const dashPath = dept === 'CSE' ? '/admin/system-admin' : `/admin/${deptSlug}-system-admin`
    return [
      { to: dashPath, label: `${dept} System Admin Dashboard`, icon: LayoutDashboard, end: true },
      { to: '/admin/courses', label: 'Course Management', icon: BookOpen },
      { to: '/admin/routine', label: 'Routine Management', icon: CalendarDays },
      { to: '/admin/assignments', label: 'Teacher Assignment', icon: ClipboardCheck },
      { to: '/admin/teachers', label: 'Teacher Management', icon: Users },
    ]
  }
  if (NAV[role]) return NAV[role]

  if (role.endsWith('_system_admin')) {
    const dept = role.replace('_system_admin', '').toUpperCase()
    const deptSlug = dept.toLowerCase()
    return [
      { to: `/admin/${deptSlug}-system-admin`, label: `${dept} System Admin Dashboard`, icon: LayoutDashboard, end: true },
      { to: '/admin/courses', label: 'Course Management', icon: BookOpen },
      { to: '/admin/routine', label: 'Routine Management', icon: CalendarDays },
      { to: '/admin/assignments', label: 'Teacher Assignment', icon: ClipboardCheck },
      { to: '/admin/teachers', label: 'Teacher Management', icon: Users },
    ]
  }

  if (role.endsWith('_admin') && role !== 'super_admin') {
    const dept = role.replace('_admin', '').toUpperCase()
    const deptSlug = dept.toLowerCase()
    return [
      { to: `/admin/${deptSlug}-student-admin`, label: `${dept} Student Admin Dashboard`, icon: LayoutDashboard, end: true },
      { to: '/admin/students', label: 'Student Records', icon: GraduationCap, end: true },
      { to: '/admin/students/new', label: 'Add Student', icon: UserRound, end: true },
      { to: '/admin/course-assignments', label: 'Course Assignments', icon: Users },
    ]
  }

  return []
}

export function getRoleLabel(role) {
  if (!role) return ''
  if (ROLE_LABEL[role]) return ROLE_LABEL[role]
  if (role.endsWith('_system_admin')) {
    const dept = role.replace('_system_admin', '').toUpperCase()
    return `${dept} System Administrator`
  }
  if (role.endsWith('_admin') && role !== 'super_admin') {
    const dept = role.replace('_admin', '').toUpperCase()
    return `${dept} Student Administrator`
  }
  return role
}

const ROLE_LABEL = {
  teacher: 'Faculty Member',
  student: 'Undergraduate Student',
  admin: 'Student Administrator',
  system_admin: 'System Administrator',
  eee_system_admin: 'EEE System Administrator',
  eee_admin: 'EEE Student Administrator',
  super_admin: 'Super Administrator',
}
const ROLE_BADGE = {
  teacher: 'bg-emerald-50 text-emerald-800 border-emerald-200/80',
  student: 'bg-teal-50 text-teal-800 border-teal-200/80',
  admin: 'bg-blue-50 text-blue-800 border-blue-200/80',
  eee_admin: 'bg-blue-50 text-blue-800 border-blue-200/80',
  system_admin: 'bg-purple-50 text-purple-800 border-purple-200/80',
  eee_system_admin: 'bg-purple-50 text-purple-800 border-purple-200/80',
  super_admin: 'bg-indigo-50 text-indigo-800 border-indigo-200/80',
}

const SIDEBAR_MIN_WIDTH = 220
const SIDEBAR_MAX_WIDTH = 420
const SIDEBAR_DEFAULT_WIDTH = 288

function getInitials(name = '') {
  return name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('')
}

function Avatar({ user, size = 'md' }) {
  const sizeClasses = {
    sm: 'h-9 w-9 text-xs',
    md: 'h-10.5 w-10.5 text-sm',
    lg: 'h-12 w-12 text-base',
  }

  if (user?.picture) {
    return (
      <div className="relative">
        <img
          src={user.picture}
          alt={user.name || 'User avatar'}
          referrerPolicy="no-referrer"
          className={`${sizeClasses[size]} rounded-xl object-cover ring-2 ring-emerald-600/20 shadow-2xs`}
        />
        <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
      </div>
    )
  }
  return (
    <div className="relative">
      <div className={`flex ${sizeClasses[size]} items-center justify-center rounded-xl bg-gradient-to-tr from-emerald-800 to-teal-700 font-bold text-white shadow-2xs`}>
        {getInitials(user?.name)}
      </div>
      <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />
    </div>
  )
}

export default function DashboardLayout() {
  const auth = useAuth() || {}
  const { user = null, logout = () => { }, superAdminScope = null, exitDepartmentWorkspace } = auth
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [sidebarWidth, setSidebarWidth] = useState(SIDEBAR_DEFAULT_WIDTH)
  const [resizingSidebar, setResizingSidebar] = useState(false)

  const mainRef = useRef(null)

  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTo({ top: 0, left: 0, behavior: 'instant' })
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [pathname])

  const inSuperWorkspace = user?.role === 'super_admin' && Boolean(superAdminScope?.dept)
  const handleExitWorkspace = () => {
    if (exitDepartmentWorkspace) exitDepartmentWorkspace()
    navigate('/admin/super-admin')
  }

  const navItems = getNavForRole(user?.role, superAdminScope)
  const activeItem = navItems.find((item) => item.to === pathname)
    ?? (pathname.startsWith('/admin/students/') ? navItems.find((item) => item.to === '/admin/students/new') : undefined)
  const pageTitle = pathname.endsWith('/edit') && pathname.startsWith('/admin/students/')
    ? 'Edit Student'
    : activeItem?.label ?? 'Dashboard'

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  const currentDateStr = new Date().toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })

  const resizeSidebar = (event) => {
    if (resizingSidebar) {
      setSidebarWidth(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, event.clientX)))
    }
  }

  const resizeSidebarWithKeyboard = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const change = event.key === 'ArrowLeft' ? -16 : 16
    setSidebarWidth((width) => Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width + change)))
  }

  return (
    <div className="flex h-screen overflow-hidden bg-[#faf9f5] bg-warm-mesh text-stone-900">
      {/* Mobile backdrop */}
      {open && (
        <div
          className="fixed inset-0 z-40 bg-stone-900/40 backdrop-blur-xs transition-opacity lg:hidden"
          onClick={() => setOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Modern Light Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-[#e7e5e0] bg-white ${resizingSidebar ? 'transition-none' : 'transition-all duration-300'} lg:relative lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'
          }`}
        style={{ width: `${collapsed ? 80 : sidebarWidth}px`, flex: '0 0 auto' }}
      >
        {/* Header Branding */}
        <div className={`flex h-18 items-center border-b border-[#f0eee6] px-5 ${collapsed ? 'justify-center' : 'justify-between'}`}>
          <div className="flex items-center gap-3.5 overflow-hidden">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border border-emerald-200/80 bg-emerald-50 p-1.5 shadow-2xs">
              <img
                src="/kuet_logo.png"
                alt="KUET logo"
                className="h-full w-full object-contain"
              />
            </div>
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <p className="font-display truncate text-base font-bold tracking-tight text-stone-900">Smart Attendance</p>
              </div>
            )}
          </div>
          <button
            onClick={() => setOpen(false)}
            aria-label="Close menu"
            className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 lg:hidden cursor-pointer"
          >
            <X size={20} />
          </button>
        </div>

        {/* Quick collapse toggle (Desktop) */}
        <div className="hidden px-4 pt-3 lg:flex justify-end">
          <button
            onClick={() => setCollapsed(!collapsed)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="flex h-6.5 w-6.5 items-center justify-center rounded-lg border border-stone-200 bg-stone-50 text-stone-500 transition hover:border-stone-300 hover:bg-stone-100 hover:text-stone-800 cursor-pointer"
          >
            {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
          </button>
        </div>

        {/* Section Label */}
        {!collapsed && (
          <div className="px-5 pt-3 pb-1.5">
            <p className="text-xs font-bold uppercase tracking-wider text-stone-400">Navigation</p>
          </div>
        )}

        {/* Nav Links */}
        <nav aria-label="Main navigation" className="mt-1 flex-1 space-y-1.5 px-3.5 overflow-y-auto min-h-0">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => {
                setOpen(false)
                if (mainRef.current) {
                  mainRef.current.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
                }
                window.scrollTo({ top: 0, left: 0, behavior: 'smooth' })
              }}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                `group relative flex items-center gap-3.5 rounded-xl px-3.5 py-3 text-sm font-semibold transition-all duration-150 ${isActive
                  ? 'bg-emerald-50 text-emerald-950 border border-emerald-200/90 shadow-2xs font-bold'
                  : 'text-stone-600 hover:bg-stone-100/70 hover:text-stone-900 border border-transparent'
                } ${collapsed ? 'justify-center px-2' : ''}`
              }
            >
              {({ isActive }) => (
                <>
                  <div
                    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${isActive ? 'bg-emerald-800 text-white shadow-2xs' : 'text-stone-500 group-hover:text-stone-800'
                      }`}
                  >
                    <Icon size={18} />
                  </div>
                  {!collapsed && (
                    <span className="truncate">{label}</span>
                  )}
                  {isActive && !collapsed && (
                    <span className="ml-auto h-2 w-2 rounded-full bg-emerald-600" />
                  )}
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {!collapsed && (
          <div
            role="separator"
            aria-label="Resize sidebar"
            aria-orientation="vertical"
            aria-valuemin={SIDEBAR_MIN_WIDTH}
            aria-valuemax={SIDEBAR_MAX_WIDTH}
            aria-valuenow={sidebarWidth}
            tabIndex={0}
            onPointerDown={(event) => {
              event.preventDefault()
              event.currentTarget.setPointerCapture(event.pointerId)
              setResizingSidebar(true)
            }}
            onPointerMove={resizeSidebar}
            onPointerUp={() => setResizingSidebar(false)}
            onPointerCancel={() => setResizingSidebar(false)}
            onLostPointerCapture={() => setResizingSidebar(false)}
            onKeyDown={resizeSidebarWithKeyboard}
            className="absolute right-0 top-0 z-10 hidden h-full w-1.5 touch-none cursor-col-resize select-none transition-colors hover:bg-emerald-500/25 focus-visible:bg-emerald-500/25 lg:block"
          />
        )}

        {/* Logout Button (Replaced User Info) */}
        <div className="border-t border-[#f0eee6] p-3.5 mt-auto shrink-0">
          <button
            onClick={handleLogout}
            title={collapsed ? 'Logout' : undefined}
            className={`flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-sm font-medium text-rose-600 transition-all hover:bg-rose-50 hover:text-rose-700 hover:border-rose-200 border border-rose-100 cursor-pointer ${collapsed ? 'justify-center px-2' : ''
              }`}
          >
            <LogOut size={17} />
            {!collapsed && <span>Sign Out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Sticky Frosted Header */}
        <header className="sticky top-0 z-30 flex h-18 shrink-0 items-center justify-between gap-4 border-b border-[#e7e5e0] bg-white/90 px-5 backdrop-blur-md lg:px-8">
          <div className="flex items-center gap-3.5">
            <button
              onClick={() => setOpen(true)}
              aria-label="Open navigation menu"
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-700 shadow-2xs hover:bg-stone-50 lg:hidden cursor-pointer"
            >
              <Menu size={20} />
            </button>

            <div>
              <h1 className="font-display text-lg font-bold tracking-tight text-stone-900 lg:text-xl">
                {pageTitle}
              </h1>
            </div>
          </div>

          {/* Right Header Badges */}
          <div className="flex items-center gap-3.5">
            {/* Campus Clock */}
            <div className="hidden sm:flex items-center gap-2 rounded-full border border-stone-200 bg-stone-50 px-4 py-1.5 text-xs text-stone-700 shadow-2xs">
              <Clock size={14} className="text-emerald-700" />
              <span className="font-semibold">{currentDateStr}</span>
            </div>

            {inSuperWorkspace && (
              <div className="flex items-center gap-2">
                <span className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800">
                  Acting as Super Admin · {superAdminScope.dept} {superAdminScope.scopeType === 'student' ? 'Student' : 'System'}
                </span>
                <button
                  type="button"
                  onClick={handleExitWorkspace}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3 py-1.5 text-xs font-bold text-indigo-800 shadow-2xs transition hover:bg-indigo-50 cursor-pointer"
                  title="Return to Super Admin Dashboard"
                >
                  <span>← Super Admin</span>
                </button>
              </div>
            )}

            {/* Notification Bell */}
            {user?.role !== 'admin' && user?.role !== 'eee_admin' && !user?.role?.endsWith('_admin') && <button
              aria-label="System notifications"
              className="relative flex h-10 w-10 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-700 shadow-2xs transition hover:border-stone-300 hover:bg-stone-50 hover:text-stone-900 cursor-pointer"
            >
              <Bell size={18} />
              <span className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-emerald-600 ring-2 ring-white" />
            </button>}

            <div className="hidden sm:block h-7 w-px bg-stone-200" aria-hidden="true" />

            {/* User Profile Info */}
            <div className="flex items-center gap-3 pl-1">
              <Avatar user={user} size="sm" />
              <div className="hidden leading-tight md:block">
                <p className="text-sm font-semibold text-stone-900">{user?.name}</p>
                <p className="text-xs text-stone-500 capitalize">{getRoleLabel(user?.role)}</p>
              </div>
              {/* Only show header Sign Out button for non-student and non-admin roles (e.g. teacher) */}
              {!['student', 'admin', 'system_admin', 'eee_system_admin', 'eee_admin', 'super_admin'].includes(user?.role) && !user?.role?.endsWith('_admin') && !user?.role?.endsWith('_system_admin') && (
                <button
                  onClick={handleLogout}
                  title="Sign Out"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-500 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-600 shadow-2xs cursor-pointer ml-1"
                >
                  <LogOut size={15} />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Page Main Content */}
        <main ref={mainRef} className="flex-1 overflow-y-auto p-5 sm:p-7 lg:p-9">
          <div className="mx-auto max-w-6xl animate-fade-in">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  )
}