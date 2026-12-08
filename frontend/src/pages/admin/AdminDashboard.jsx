import { useEffect, useId, useMemo, useState } from 'react'
import {
  BookOpen,
  BriefcaseBusiness,
  CalendarRange,
  CheckCircle2,
  Clock3,
  GraduationCap,
  Mail,
  Plus,
  Search,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  UserRound,
  Users,
  ArrowUpRight,
  BadgeCheck,
  Shield,
  Pencil,
  X,
  Copy,
  Check,
  KeyRound,
} from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import api, { errorMessage } from '../../lib/api'

const summaryCards = [
  {
    label: 'Total teachers',
    value: '128',
    change: '+12.4%',
    icon: BriefcaseBusiness,
    tone: 'emerald',
  },
  {
    label: 'Total students',
    value: '4,284',
    change: '+8.1%',
    icon: GraduationCap,
    tone: 'sky',
  },
  {
    label: 'Active classes',
    value: '86',
    change: '+6 classes',
    icon: BookOpen,
    tone: 'amber',
  },
  {
    label: 'Attendance rate',
    value: '94.7%',
    change: '+2.3%',
    icon: TrendingUp,
    tone: 'violet',
  },
]

const teacherRows = [
  {
    name: 'Dr. Rahman Uddin',
    dept: 'CSE',
    email: 'rahman@kuet.ac.bd',
    courses: 4,
    students: 182,
    status: 'Active',
  },
  {
    name: 'Dr. Shila Akter',
    dept: 'EEE',
    email: 'shila@kuet.ac.bd',
    courses: 3,
    students: 138,
    status: 'Active',
  },
  {
    name: 'Md. Tanvir Islam',
    dept: 'CSE',
    email: 'tanvir@kuet.ac.bd',
    courses: 2,
    students: 96,
    status: 'On leave',
  },
  {
    name: 'Sadia Noor',
    dept: 'CSE',
    email: 'sadia@kuet.ac.bd',
    courses: 5,
    students: 210,
    status: 'Active',
  },
]

const studentRows = [
  {
    name: 'Amit Hasan',
    id: '2207001',
    dept: 'CSE',
    semester: '3-2',
    section: 'A',
    status: 'Present',
    attendance: '96%',
  },
  {
    name: 'Nusrat Jahan',
    id: '2207045',
    dept: 'CSE',
    semester: '3-2',
    section: 'A',
    status: 'Late',
    attendance: '88%',
  },
  {
    name: 'Shuvo Kumar',
    id: '2106107',
    dept: 'EEE',
    semester: '4-1',
    section: 'B',
    status: 'Absent',
    attendance: '74%',
  },
  {
    name: 'Farhana Ali',
    id: '2207124',
    dept: 'CSE',
    semester: '3-2',
    section: 'C',
    status: 'Present',
    attendance: '98%',
  },
]

const eeeTeacherRows = [
  {
    name: 'Dr. Shila Akter',
    dept: 'EEE',
    email: 'shila@kuet.ac.bd',
    courses: 4,
    students: 182,
    status: 'Active',
  },
  {
    name: 'Dr. Md. Rafiqul Islam',
    dept: 'EEE',
    email: 'rafiqul@kuet.ac.bd',
    courses: 3,
    students: 145,
    status: 'Active',
  },
  {
    name: 'Dr. Bashir Ahmed',
    dept: 'EEE',
    email: 'bashir@kuet.ac.bd',
    courses: 3,
    students: 130,
    status: 'Active',
  },
  {
    name: 'Engr. Farhana Yasmin',
    dept: 'EEE',
    email: 'farhana.eee@kuet.ac.bd',
    courses: 2,
    students: 88,
    status: 'On leave',
  },
]

const eeeStudentRows = [
  {
    name: 'Shuvo Kumar',
    id: '2106107',
    dept: 'EEE',
    semester: '4-1',
    section: 'B',
    status: 'Present',
    attendance: '94%',
  },
  {
    name: 'Fahim Shahriar',
    id: '2206015',
    dept: 'EEE',
    semester: '3-2',
    section: 'A',
    status: 'Present',
    attendance: '96%',
  },
  {
    name: 'Anika Tabassum',
    id: '2206042',
    dept: 'EEE',
    semester: '3-2',
    section: 'A',
    status: 'Late',
    attendance: '88%',
  },
  {
    name: 'Tanvir Ahmed',
    id: '2206088',
    dept: 'EEE',
    semester: '3-2',
    section: 'B',
    status: 'Absent',
    attendance: '74%',
  },
]

const toneMap = {
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  red: 'bg-rose-50 text-rose-700 ring-rose-200',
  green: 'bg-green-50 text-green-700 ring-green-200',
  yellow: 'bg-yellow-50 text-yellow-700 ring-yellow-200',
  slate: 'bg-stone-100 text-stone-700 ring-stone-200',
}

export default function AdminDashboard({ mode = 'department', department = 'CSE', roleType = 'System Admin' }) {
  const { user, enterDepartmentWorkspace, exitDepartmentWorkspace } = useAuth()
  const navigate = useNavigate()
  
  // Super Admin department dashboard list filters
  const [dashboardSearch, setDashboardSearch] = useState('')
  const [dashboardDept, setDashboardDept] = useState('ALL')
  const [dashboardType, setDashboardType] = useState('ALL') // ALL | system | student
  const dashboardSearchId = useId()
  const dashboardDeptId = useId()

  // Teachers filters
  const [teacherSearch, setTeacherSearch] = useState('')
  const [teacherDept, setTeacherDept] = useState('ALL')

  // Students filters
  const [studentSearch, setStudentSearch] = useState('')
  const [studentDept, setStudentDept] = useState('ALL')
  const [studentTerm, setStudentTerm] = useState('ALL')
  const [studentSession, setStudentSession] = useState('ALL')

  const [dbTeachers, setDbTeachers] = useState([])
  const [dbStudents, setDbStudents] = useState([])
  const [overviewStats, setOverviewStats] = useState(null)
  const [kiosksList, setKiosksList] = useState([])
  const [editingAdmin, setEditingAdmin] = useState(null) // { dept, adminType, label, name, email, originalEmail, accessCode, resetAccessCode }
  const [savingAdmin, setSavingAdmin] = useState(false)
  const [adminNotice, setAdminNotice] = useState(null) // { type: 'success'|'error', text, accessCode? }
  const [copiedCode, setCopiedCode] = useState(null)
  const isSuper = mode === 'super'
  const title = isSuper ? 'Super Admin Dashboard' : `${department} ${roleType} Dashboard`
  const subtitle = isSuper
    ? 'Unified access across all configured department administrative areas.'
    : `${department} administrative overview and department controls.`

  useEffect(() => {
    if (user?.role === 'super_admin') {
      if (isSuper) {
        exitDepartmentWorkspace()
      } else if (department && department !== 'All') {
        enterDepartmentWorkspace(department, mode === 'student' ? 'student' : 'system')
      }
    }
  }, [user?.role, isSuper, department, mode, enterDepartmentWorkspace, exitDepartmentWorkspace])

  useEffect(() => {
    async function loadData() {
      try {
        const promises = [
          api.get('/admin/overview-stats').catch(() => ({ data: null })),
          api.get('/admin/teachers').catch(() => ({ data: [] })),
          api.get('/admin/students').catch(() => ({ data: [] })),
        ]
        if (isSuper) {
          promises.push(api.get('/admin/kiosks').catch(() => ({ data: [] })))
        }
        const [statsRes, teachersRes, studentsRes, kiosksRes] = await Promise.all(promises)
        if (statsRes?.data) setOverviewStats(statsRes.data)
        if (Array.isArray(teachersRes?.data)) setDbTeachers(teachersRes.data)
        if (Array.isArray(studentsRes?.data)) setDbStudents(studentsRes.data)
        if (Array.isArray(kiosksRes?.data)) setKiosksList(kiosksRes.data)
      } catch {
        // Fallback to static values if endpoints fail
      }
    }
    loadData()
  }, [department, isSuper])

  // Map real teachers from DB
  const rawTeachers = dbTeachers.map((t) => ({
    name: t.name,
    dept: t.department || department,
    email: t.email,
    courses: t.courses || 0,
    students: t.students || 0,
    status: t.status || 'Active',
    assignedBy: t.assigned_by || '—',
    semesters: t.semesters || [],
    sessions: t.sessions || [],
  }))

  const teacherHasActiveFilter = Boolean(
    teacherSearch.trim() ||
    teacherDept !== 'ALL'
  )

  const teachersList = teacherHasActiveFilter
    ? rawTeachers.filter((t) => {
        if (teacherSearch.trim()) {
          const q = teacherSearch.toLowerCase()
          const matches =
            t.name.toLowerCase().includes(q) ||
            t.email.toLowerCase().includes(q) ||
            t.dept.toLowerCase().includes(q)
          if (!matches) return false
        }
        if (teacherDept !== 'ALL' && t.dept !== teacherDept) return false
        return true
      })
    : []

  // Map real students from DB
  const rawStudents = dbStudents.map((s) => ({
    name: s.name || s.full_name,
    id: s.roll,
    dept: s.department || department,
    semester: s.semester || s.current_semester || '1-1',
    session: s.session || '2025-2026',
    section: s.section || 'A',
    assignedBy: s.assigned_by || '—',
    status: 'Present',
    attendance: '100%',
  }))

  const studentHasActiveFilter = Boolean(
    studentSearch.trim() ||
    studentDept !== 'ALL' ||
    studentTerm !== 'ALL' ||
    studentSession !== 'ALL'
  )

  const studentsList = studentHasActiveFilter
    ? rawStudents.filter((s) => {
        if (studentSearch.trim()) {
          const q = studentSearch.toLowerCase()
          const matches =
            (s.name && s.name.toLowerCase().includes(q)) ||
            (s.id && String(s.id).toLowerCase().includes(q)) ||
            (s.dept && s.dept.toLowerCase().includes(q)) ||
            (s.semester && s.semester.toLowerCase().includes(q)) ||
            (s.session && s.session.toLowerCase().includes(q))
          if (!matches) return false
        }
        if (studentDept !== 'ALL' && s.dept !== studentDept) return false
        if (studentTerm !== 'ALL' && s.semester !== studentTerm) return false
        if (studentSession !== 'ALL' && s.session !== studentSession) return false
        return true
      })
    : []

  const cards = [
    {
      label: 'Total teachers',
      value: overviewStats ? String(overviewStats.total_teachers) : (department === 'EEE' ? '0' : '28'),
      change: overviewStats?.total_teachers ? `+${overviewStats.total_teachers}` : '0',
      icon: BriefcaseBusiness,
      tone: 'emerald',
    },
    {
      label: 'Total students',
      value: overviewStats ? String(overviewStats.total_students) : (department === 'EEE' ? '0' : '10'),
      change: overviewStats?.total_students ? `+${overviewStats.total_students}` : '0',
      icon: GraduationCap,
      tone: 'sky',
    },
    {
      label: 'Active classes',
      value: overviewStats ? String(overviewStats.active_classes) : (department === 'EEE' ? '0' : '261'),
      change: overviewStats?.active_classes ? `${overviewStats.active_classes} classes` : '0 classes',
      icon: BookOpen,
      tone: 'amber',
    },
    {
      label: 'Attendance rate',
      value: overviewStats ? overviewStats.attendance_rate : (department === 'EEE' ? '0.0%' : '94.7%'),
      change: overviewStats?.total_students ? '+2.3%' : '0%',
      icon: TrendingUp,
      tone: 'violet',
    },
  ]

  const departmentWorkspaces = useMemo(() => {
    if (kiosksList && kiosksList.length > 0) {
      const items = []
      kiosksList.forEach((k) => {
        const code = (k.dept_code || '').trim().toUpperCase()
        const isCSE = code === 'CSE'
        const sysPath = k.system_admin_dashboard || (isCSE ? '/admin/system-admin' : `/admin/${code.toLowerCase()}-system-admin`)
        const stuPath = k.student_admin_dashboard || (isCSE ? '/admin/student-admin' : `/admin/${code.toLowerCase()}-student-admin`)

        items.push({
          label: `${code} System Admin`,
          dept: code,
          department: code,
          deptName: k.dept_name || '',
          scopeType: 'system',
          type: 'system',
          email: k.system_admin_email || '',
          path: sysPath,
          icon: Shield,
          adminName: k.system_admin?.name || `${code} System Administrator`,
          adminDept: k.system_admin?.department || code,
          adminDesignation: k.system_admin?.designation || '',
          adminEmail: k.system_admin_email || k.system_admin?.email || '',
          mustSetPassword: Boolean(k.system_admin?.must_set_password),
          accessCode: k.system_admin?.access_code || null,
        })
        items.push({
          label: `${code} Student Admin`,
          dept: code,
          department: code,
          deptName: k.dept_name || '',
          scopeType: 'student',
          type: 'student',
          email: k.student_admin_email || '',
          path: stuPath,
          icon: GraduationCap,
          adminName: k.student_admin?.name || `${code} Student Administrator`,
          adminDept: k.student_admin?.department || code,
          adminDesignation: k.student_admin?.designation || '',
          adminEmail: k.student_admin_email || k.student_admin?.email || '',
          mustSetPassword: Boolean(k.student_admin?.must_set_password),
          accessCode: k.student_admin?.access_code || null,
        })
      })
      return items
    }
    return [
      { label: 'CSE System Admin', dept: 'CSE', department: 'CSE', deptName: 'Computer Science and Engineering', scopeType: 'system', type: 'system', email: 'sysadmin@kuet.ac.bd', path: '/admin/system-admin', icon: Shield, adminName: 'CSE System Administrator', adminEmail: 'sysadmin@kuet.ac.bd', mustSetPassword: false, accessCode: null },
      { label: 'CSE Student Admin', dept: 'CSE', department: 'CSE', deptName: 'Computer Science and Engineering', scopeType: 'student', type: 'student', email: 'admin@kuet.ac.bd', path: '/admin/student-admin', icon: GraduationCap, adminName: 'CSE Student Administrator', adminEmail: 'admin@kuet.ac.bd', mustSetPassword: false, accessCode: null },
      { label: 'EEE System Admin', dept: 'EEE', department: 'EEE', deptName: 'Electrical and Electronic Engineering', scopeType: 'system', type: 'system', email: 'eee.system.admin@kuet.ac.bd', path: '/admin/eee-system-admin', icon: Shield, adminName: 'EEE System Administrator', adminEmail: 'eee.system.admin@kuet.ac.bd', mustSetPassword: false, accessCode: null },
      { label: 'EEE Student Admin', dept: 'EEE', department: 'EEE', deptName: 'Electrical and Electronic Engineering', scopeType: 'student', type: 'student', email: 'eee.student.admin@kuet.ac.bd', path: '/admin/eee-student-admin', icon: GraduationCap, adminName: 'EEE Student Administrator', adminEmail: 'eee.student.admin@kuet.ac.bd', mustSetPassword: false, accessCode: null },
    ]
  }, [kiosksList])

  const superLinks = departmentWorkspaces

  const handleEnterWorkspace = (item) => {
    enterDepartmentWorkspace(item.dept || item.department, item.scopeType || item.type)
    navigate(item.path)
  }

  const openEditAdminModal = (e, item) => {
    e.stopPropagation()
    setAdminNotice(null)
    setEditingAdmin({
      dept: item.dept,
      adminType: item.scopeType,
      label: item.label,
      name: item.adminName || item.label,
      department: item.adminDept || item.dept,
      designation: item.adminDesignation || '',
      email: item.adminEmail || '',
      originalEmail: item.adminEmail || '',
      accessCode: '',
      resetAccessCode: false,
    })
  }

  const handleSaveAdminEdit = async (e) => {
    e.preventDefault()
    if (!editingAdmin) return
    setSavingAdmin(true)
    setAdminNotice(null)
    try {
      const { data } = await api.put(`/admin/kiosks/${editingAdmin.dept}/admin`, {
        admin_type: editingAdmin.adminType,
        name: editingAdmin.name.trim(),
        department: editingAdmin.department.trim() || editingAdmin.dept,
        designation: editingAdmin.designation.trim() || undefined,
        email: editingAdmin.email.trim(),
        access_code: editingAdmin.accessCode.trim() || undefined,
        reset_access_code: editingAdmin.resetAccessCode,
      })
      const refreshed = await api.get('/admin/kiosks').catch(() => null)
      if (Array.isArray(refreshed?.data)) setKiosksList(refreshed.data)
      setAdminNotice({
        type: 'success',
        text: data?.message || `${editingAdmin.label} updated successfully.`,
        accessCode: data?.access_code || null,
      })
      setEditingAdmin(null)
    } catch (err) {
      setAdminNotice({
        type: 'error',
        text: errorMessage(err, 'Failed to update administrator account.'),
      })
    } finally {
      setSavingAdmin(false)
    }
  }

  const handleCopyCode = (code, key) => {
    navigator.clipboard.writeText(code)
    setCopiedCode(key)
    setTimeout(() => setCopiedCode(null), 2000)
  }

  const superDepartments = useMemo(
    () => Array.from(new Set(superLinks.map((l) => l.department).filter(Boolean))).sort(),
    [superLinks]
  )

  const dashboardHasActiveFilter = Boolean(
    dashboardSearch.trim() || dashboardDept !== 'ALL' || dashboardType !== 'ALL'
  )

  const filteredSuperLinks = useMemo(() => {
    const q = dashboardSearch.trim().toLowerCase()
    return superLinks.filter((link) => {
      if (dashboardDept !== 'ALL' && link.department !== dashboardDept) return false
      if (dashboardType !== 'ALL' && link.type !== dashboardType) return false
      if (q) {
        const haystack = [
          link.label,
          link.department,
          link.deptName,
          link.type,
          link.adminName,
          link.adminDept,
          link.adminDesignation,
          link.email,
          link.path,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [superLinks, dashboardSearch, dashboardDept, dashboardType])

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-[#f4f3f1] p-5 shadow-2xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            {isSuper && (
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-stone-500">Unified control</p>
            )}
            <h2 className={`font-display text-3xl font-bold text-stone-900 ${isSuper ? 'mt-2' : ''}`}>{title}</h2>
            <p className="mt-2 text-sm text-stone-600">{subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button className="inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer">
              <CalendarRange size={16} />
              This semester
            </button>
          </div>
        </div>
      </section>

      {isSuper && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-400">Role-Based Workspaces</p>
              <div className="mt-1.5 flex items-center gap-2.5">
                <h3 className="font-display text-2xl font-bold text-stone-900">Department Workspaces</h3>
                <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-semibold text-stone-600 ring-1 ring-stone-200">
                  {filteredSuperLinks.length} / {superLinks.length}
                </span>
              </div>
              <p className="mt-1 text-xs text-stone-500">
                Enter any department workspace as Super Admin (actions are logged under Super Admin), or edit an administrator from its row.
              </p>
            </div>
            {dashboardHasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setDashboardSearch('')
                  setDashboardDept('ALL')
                  setDashboardType('ALL')
                }}
                className="self-start sm:self-auto text-xs font-semibold text-rose-600 hover:text-rose-700 cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>

          {adminNotice && (
            <div
              className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
                adminNotice.type === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
              }`}
            >
              <span>{adminNotice.text}</span>
              <div className="flex items-center gap-2">
                {adminNotice.accessCode && (
                  <button
                    type="button"
                    onClick={() => handleCopyCode(adminNotice.accessCode, 'banner-code')}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-white px-2.5 py-1 font-mono text-[11px] font-bold text-emerald-900 hover:bg-emerald-50 cursor-pointer"
                  >
                    {copiedCode === 'banner-code' ? <Check size={12} /> : <Copy size={12} />}
                    <span>{copiedCode === 'banner-code' ? 'Copied!' : `Copy ${adminNotice.accessCode}`}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAdminNotice(null)}
                  className="text-stone-400 hover:text-stone-600 cursor-pointer"
                >
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Search & Dept / System / Student Filters */}
          <div className="space-y-3">
            <div className="relative flex w-full items-center rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-sm text-stone-700 transition focus-within:border-emerald-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-500/20">
              <Search size={17} className="mr-2.5 shrink-0 text-stone-400" />
              <label htmlFor={dashboardSearchId} className="sr-only">
                Search department dashboards
              </label>
              <input
                id={dashboardSearchId}
                type="text"
                placeholder="Search by department, admin type (system / student), or email..."
                value={dashboardSearch}
                onChange={(e) => setDashboardSearch(e.target.value)}
                className="w-full bg-transparent text-sm text-stone-800 outline-none placeholder:text-stone-400"
              />
              {dashboardSearch && (
                <button
                  type="button"
                  onClick={() => setDashboardSearch('')}
                  className="ml-2 rounded bg-stone-200/70 px-2 py-0.5 text-xs font-semibold text-stone-500 hover:text-stone-700 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5">
                  <label htmlFor={dashboardDeptId} className="text-xs font-semibold text-stone-500">
                    Dept:
                  </label>
                  <select
                    id={dashboardDeptId}
                    value={dashboardDept}
                    onChange={(e) => setDashboardDept(e.target.value)}
                    className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 outline-none focus:border-emerald-500 focus:bg-white cursor-pointer"
                  >
                    <option value="ALL">All Departments</option>
                    {superDepartments.map((deptCode) => (
                      <option key={deptCode} value={deptCode}>
                        {deptCode}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="inline-flex items-center rounded-xl border border-stone-200 bg-stone-50 p-0.5" role="group" aria-label="Filter dashboard type">
                  {[
                    { value: 'ALL', label: 'All' },
                    { value: 'system', label: 'System' },
                    { value: 'student', label: 'Student' },
                  ].map((opt) => {
                    const active = dashboardType === opt.value
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setDashboardType(opt.value)}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                          active
                            ? 'bg-emerald-800 text-white shadow-2xs'
                            : 'text-stone-600 hover:text-stone-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Dashboard List */}
          {filteredSuperLinks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-200 p-8 text-center text-sm text-stone-400">
              No department dashboards found matching the selected filters.
            </div>
          ) : (
            <ul className="max-h-[420px] divide-y divide-stone-100 overflow-y-auto rounded-xl border border-stone-200 bg-white">
              {filteredSuperLinks.map((link) => {
                const { label, path, department: deptCode, type, email, icon: Icon } = link
                const isSystem = type === 'system'
                return (
                  <li key={path}>
                    <div className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-emerald-50/50">
                      <button
                        type="button"
                        onClick={() => handleEnterWorkspace(link)}
                        className="group flex min-w-0 flex-1 items-center justify-between gap-4 text-left cursor-pointer"
                      >
                      <div className="flex min-w-0 items-center gap-3.5">
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ${
                            isSystem
                              ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                              : 'bg-sky-50 text-sky-800 ring-sky-200'
                          }`}
                        >
                          <Icon size={18} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="font-semibold text-sm text-stone-900 group-hover:text-emerald-900">
                              {label}
                            </p>
                            <span className="rounded-md bg-stone-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-stone-700 ring-1 ring-stone-200">
                              {deptCode}
                            </span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                isSystem
                                  ? 'bg-purple-50 text-purple-800 ring-1 ring-purple-200'
                                  : 'bg-blue-50 text-blue-800 ring-1 ring-blue-200'
                              }`}
                            >
                              {isSystem ? 'System' : 'Student'}
                            </span>
                          </div>
                          {link.adminName && link.adminName !== label && (
                            <p className="mt-0.5 truncate text-xs font-semibold text-stone-700" title={link.adminName}>
                              {link.adminName}
                              {link.adminDesignation ? ` · ${link.adminDesignation}` : ''}
                              {link.adminDept ? ` (${link.adminDept})` : ''}
                            </p>
                          )}
                          <p className="mt-0.5 truncate text-xs text-stone-500">
                            {email ? `${email} · ` : ''}Open as Super Admin
                          </p>
                        </div>
                      </div>

                      <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-semibold text-stone-700 transition group-hover:border-emerald-300 group-hover:bg-white group-hover:text-emerald-800">
                        <span className="hidden sm:inline">Open</span>
                        <ArrowUpRight size={14} />
                      </span>
                    </button>
                      <div className="flex shrink-0 items-center gap-2">
                        {link.mustSetPassword && link.accessCode && (
                          <button
                            type="button"
                            onClick={() => handleCopyCode(link.accessCode, path)}
                            title="Click to copy one-time access code"
                            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-1.5 py-1 font-mono text-[10px] font-bold text-amber-800 hover:bg-amber-100 cursor-pointer"
                          >
                            {copiedCode === path ? <Check size={10} /> : <KeyRound size={10} />}
                            <span>{copiedCode === path ? 'Copied' : 'Copy code'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => openEditAdminModal(e, link)}
                          title={`Edit or replace ${label}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-stone-600 shadow-2xs transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 cursor-pointer"
                        >
                          <Pencil size={12} />
                          <span>Edit</span>
                        </button>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {/* Edit / Replace Department Admin Modal */}
      {editingAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between border-b border-stone-100 pb-4">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                  <Pencil size={11} />
                  Edit Administrator
                </span>
                <h3 className="mt-1.5 font-display text-lg font-bold text-stone-900">
                  {editingAdmin.label}
                </h3>
                <p className="mt-0.5 text-xs text-stone-500">
                  Change the assigned admin&apos;s name or email. Changing the email automatically clears the old password and issues a new one-time access code.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingAdmin(null)}
                className="rounded-xl p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveAdminEdit} className="mt-4 space-y-3.5 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-stone-700">
                  Administrator Name (Select Teacher) <span className="text-rose-500">*</span>
                </label>
                <select
                  value={dbTeachers.some((t) => t.name === editingAdmin.name) ? editingAdmin.name : '__custom__'}
                  onChange={(e) => {
                    const val = e.target.value
                    if (val === '__custom__') {
                      setEditingAdmin({ ...editingAdmin, name: '' })
                    } else {
                      const found = dbTeachers.find((t) => t.name === val)
                      setEditingAdmin({
                        ...editingAdmin,
                        name: found?.name || val,
                        department: found?.department || editingAdmin.department || editingAdmin.dept,
                        designation: found?.designation || editingAdmin.designation,
                      })
                    }
                  }}
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                >
                  <option value="__custom__">-- Custom / Type Name --</option>
                  {dbTeachers.map((t) => (
                    <option key={`edit-t-${t.id}`} value={t.name}>
                      {t.name}{t.department ? ` (${t.department}${t.designation ? ` · ${t.designation}` : ''})` : ''}
                    </option>
                  ))}
                </select>
                {!dbTeachers.some((t) => t.name === editingAdmin.name) && (
                  <input
                    type="text"
                    required
                    minLength={2}
                    placeholder="Or type custom admin name..."
                    value={editingAdmin.name}
                    onChange={(e) => setEditingAdmin({ ...editingAdmin, name: e.target.value })}
                    className="mt-1.5 w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                  />
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-stone-700">Department</label>
                  <input
                    type="text"
                    placeholder="e.g. CSE"
                    value={editingAdmin.department}
                    onChange={(e) => setEditingAdmin({ ...editingAdmin, department: e.target.value })}
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-stone-700">Designation</label>
                  <input
                    type="text"
                    placeholder="e.g. Professor, Lecturer"
                    value={editingAdmin.designation}
                    onChange={(e) => setEditingAdmin({ ...editingAdmin, designation: e.target.value })}
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-stone-700">
                  Admin Login Email <span className="text-rose-500">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={editingAdmin.email}
                  onChange={(e) => setEditingAdmin({ ...editingAdmin, email: e.target.value })}
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 text-sm text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                />
              </div>

              <label className="flex items-start gap-2 rounded-xl border border-stone-200 bg-stone-50 p-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={
                    editingAdmin.resetAccessCode
                    || editingAdmin.email.trim().toLowerCase() !== (editingAdmin.originalEmail || '').trim().toLowerCase()
                  }
                  disabled={editingAdmin.email.trim().toLowerCase() !== (editingAdmin.originalEmail || '').trim().toLowerCase()}
                  onChange={(e) => setEditingAdmin({ ...editingAdmin, resetAccessCode: e.target.checked })}
                  className="mt-0.5 rounded border-stone-300 text-emerald-700 focus:ring-emerald-600"
                />
                <span className="text-xs text-stone-700">
                  <span className="font-semibold">Reset password &amp; issue new one-time access code</span>
                  <span className="block text-[11px] text-stone-500">
                    The admin will use this one-time code on their next login to set a new personal password.
                  </span>
                </span>
              </label>

              {(editingAdmin.resetAccessCode || editingAdmin.email.trim().toLowerCase() !== (editingAdmin.originalEmail || '').trim().toLowerCase()) && (
                <div>
                  <label className="mb-1 block font-semibold text-stone-700">
                    Custom One-Time Access Code (optional)
                  </label>
                  <input
                    type="text"
                    placeholder="Leave blank to auto-generate"
                    value={editingAdmin.accessCode}
                    onChange={(e) => setEditingAdmin({ ...editingAdmin, accessCode: e.target.value })}
                    className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2 font-mono text-sm text-stone-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-stone-100 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingAdmin(null)}
                  className="rounded-xl border border-stone-200 bg-white px-4 py-2 font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAdmin}
                  className="rounded-xl bg-emerald-800 px-4 py-2 font-semibold text-white shadow-2xs hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                >
                  {savingAdmin ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ label, value, change, icon: Icon, tone }) => (
          <div key={label} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-sm text-stone-500">{label}</p>
                <p className="mt-3 text-3xl font-bold text-stone-900">{value}</p>
              </div>
              <div className={`flex h-11 w-11 items-center justify-center rounded-xl ring-1 ${toneMap[tone]}`}>
                <Icon size={18} />
              </div>
            </div>
            <div className="mt-4 flex items-center gap-2 text-sm font-medium">
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-700">{change}</span>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-6">
        {/* Search Teachers */}
        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-2xs">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-400">Faculty management</p>
              <h3 className="mt-1 font-display text-2xl font-bold text-stone-900">Search Teachers</h3>
            </div>
            {teacherHasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setTeacherSearch('')
                  setTeacherDept('ALL')
                }}
                className="text-xs text-rose-600 hover:text-rose-700 font-semibold cursor-pointer self-start sm:self-auto"
              >
                Reset Filters
              </button>
            )}
          </div>

          {/* Teacher Search & Filter Controls */}
          <div className="mt-4 space-y-3">
            <div className="relative flex w-full items-center rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700 transition focus-within:border-emerald-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-500/20">
              <Search size={18} className="text-stone-400 shrink-0 mr-3" />
              <input
                type="text"
                placeholder="Type teacher name, email, or department..."
                value={teacherSearch}
                onChange={(e) => setTeacherSearch(e.target.value)}
                className="w-full bg-transparent text-sm text-stone-800 outline-none placeholder:text-stone-400"
              />
              {teacherSearch && (
                <button
                  type="button"
                  onClick={() => setTeacherSearch('')}
                  className="ml-2 text-stone-400 hover:text-stone-600 text-xs font-semibold px-2 py-1 rounded bg-stone-200/60 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Filter Dropdown */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-stone-500">Dept:</span>
                <select
                  value={teacherDept}
                  onChange={(e) => setTeacherDept(e.target.value)}
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 outline-none focus:border-emerald-500 focus:bg-white cursor-pointer"
                >
                  <option value="ALL">All Departments</option>
                  <option value="CSE">CSE</option>
                  <option value="EEE">EEE</option>
                </select>
              </div>
            </div>
          </div>

          {teacherHasActiveFilter ? (
            <div className="mt-5 overflow-hidden rounded-xl border border-stone-200">
              <table className="min-w-full divide-y divide-stone-200 text-left text-sm">
                <thead className="bg-stone-50 text-stone-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Teacher</th>
                    <th className="px-4 py-3 font-semibold">Department</th>
                    <th className="px-4 py-3 font-semibold">Courses</th>
                    <th className="px-4 py-3 font-semibold">Students</th>
                    <th className="px-4 py-3 font-semibold">Assigned By</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200 bg-white">
                  {teachersList.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center text-sm text-stone-500">
                        No teachers found matching selected filters.
                      </td>
                    </tr>
                  ) : (
                    teachersList.map((teacher) => (
                      <tr key={teacher.email} className="hover:bg-stone-50/80">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-100 text-sm font-bold text-emerald-800">
                              {teacher.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}
                            </div>
                            <div>
                              <p className="font-semibold text-stone-900">{teacher.name}</p>
                              <p className="text-xs text-stone-500">{teacher.email}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-stone-700">{teacher.dept}</td>
                        <td className="px-4 py-3 text-stone-700">{teacher.courses}</td>
                        <td className="px-4 py-3 text-stone-700">{teacher.students}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200/80">
                            {teacher.assignedBy}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${teacher.status === 'Active' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}>
                            {teacher.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="mt-5 rounded-xl border border-dashed border-stone-200 p-8 text-center text-sm text-stone-400">
              Type or select Department filter above to look up specific teacher records.
            </div>
          )}
        </div>

        {/* Search Students */}
        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-2xs">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-400">Student directory</p>
              <h3 className="mt-1 font-display text-2xl font-bold text-stone-900">Search Students</h3>
            </div>
            {studentHasActiveFilter && (
              <button
                type="button"
                onClick={() => {
                  setStudentSearch('')
                  setStudentDept('ALL')
                  setStudentTerm('ALL')
                  setStudentSession('ALL')
                }}
                className="text-xs text-rose-600 hover:text-rose-700 font-semibold cursor-pointer self-start sm:self-auto"
              >
                Reset Filters
              </button>
            )}
          </div>

          {/* Student Search & Filter Controls */}
          <div className="mt-4 space-y-3">
            <div className="relative flex w-full items-center rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm text-stone-700 transition focus-within:border-emerald-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-emerald-500/20">
              <Search size={18} className="text-stone-400 shrink-0 mr-3" />
              <input
                type="text"
                placeholder="Type student name, roll number, department, or semester..."
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                className="w-full bg-transparent text-sm text-stone-800 outline-none placeholder:text-stone-400"
              />
              {studentSearch && (
                <button
                  type="button"
                  onClick={() => setStudentSearch('')}
                  className="ml-2 text-stone-400 hover:text-stone-600 text-xs font-semibold px-2 py-1 rounded bg-stone-200/60 cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>

            {/* Filter Dropdowns */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-stone-500">Dept:</span>
                <select
                  value={studentDept}
                  onChange={(e) => setStudentDept(e.target.value)}
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 outline-none focus:border-emerald-500 focus:bg-white cursor-pointer"
                >
                  <option value="ALL">All Departments</option>
                  <option value="CSE">CSE</option>
                  <option value="EEE">EEE</option>
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-stone-500">Term:</span>
                <select
                  value={studentTerm}
                  onChange={(e) => setStudentTerm(e.target.value)}
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 outline-none focus:border-emerald-500 focus:bg-white cursor-pointer"
                >
                  <option value="ALL">All Terms</option>
                  {['1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '4-1', '4-2'].map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-stone-500">Session:</span>
                <select
                  value={studentSession}
                  onChange={(e) => setStudentSession(e.target.value)}
                  className="rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-xs font-medium text-stone-700 outline-none focus:border-emerald-500 focus:bg-white cursor-pointer"
                >
                  <option value="ALL">All Sessions</option>
                  {['2022-2023', '2023-2024', '2024-2025', '2025-2026', '2026-2027'].map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {studentHasActiveFilter ? (
            <div className="mt-5 overflow-hidden rounded-xl border border-stone-200">
              <table className="min-w-full divide-y divide-stone-200 text-left text-sm">
                <thead className="bg-stone-50 text-stone-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Student</th>
                    <th className="px-4 py-3 font-semibold">ID / Roll</th>
                    <th className="px-4 py-3 font-semibold">Department</th>
                    <th className="px-4 py-3 font-semibold">Term</th>
                    <th className="px-4 py-3 font-semibold">Session</th>
                    <th className="px-4 py-3 font-semibold">Assigned By</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold">Attendance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200 bg-white">
                  {studentsList.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-sm text-stone-500">
                        No students found matching selected filters.
                      </td>
                    </tr>
                  ) : (
                    studentsList.map((student) => (
                      <tr key={student.id} className="hover:bg-stone-50/80">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-100 text-sm font-bold text-sky-800">
                              {student.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}
                            </div>
                            <div>
                              <p className="font-semibold text-stone-900">{student.name}</p>
                              <p className="text-xs text-stone-500">Section {student.section}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-stone-700 font-mono text-xs font-semibold">{student.id}</td>
                        <td className="px-4 py-3 text-stone-700">{student.dept}</td>
                        <td className="px-4 py-3 text-stone-700">{student.semester}</td>
                        <td className="px-4 py-3 text-stone-700">{student.session}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200/80">
                            {student.assignedBy}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${student.status === 'Present' ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : student.status === 'Late' ? 'bg-amber-50 text-amber-700 ring-amber-200' : 'bg-rose-50 text-rose-700 ring-rose-200'}`}>
                            {student.status}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-stone-800">{student.attendance}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="mt-5 rounded-xl border border-dashed border-stone-200 p-8 text-center text-sm text-stone-400">
              Type or select Dept / Term / Session filters above to look up specific student records.
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
