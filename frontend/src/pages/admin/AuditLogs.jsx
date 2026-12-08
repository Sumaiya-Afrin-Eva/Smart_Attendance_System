import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  Filter,
  Layers,
  Lock,
  RotateCcw,
  ScrollText,
  Search,
  X,
} from 'lucide-react'
import api, { errorMessage } from '../../lib/api'

const INITIAL_FILTERS = {
  q: '',
  dateFrom: '',
  dateTo: '',
  departments: [],
  courses: [],
  sessions: [],
  terms: [],
  teachers: [],
  students: [],
  actionCategories: [],
  actions: [],
  actorRoles: [],
  entityTypes: [],
  statuses: [],
}

const QUICK_GROUP_PRESETS = [
  { id: 'all', label: 'All Events', patch: {} },
  { id: 'auth', label: 'Login & Logout', patch: { actionCategories: ['login', 'logout'] } },
  { id: 'creation', label: 'Creations', patch: { actionCategories: ['creation'] } },
  { id: 'update', label: 'Updates', patch: { actionCategories: ['update'] } },
  { id: 'deletion', label: 'Deletions', patch: { actionCategories: ['deletion'] } },
  { id: 'teachers', label: 'Teacher Activity', patch: { actorRoles: ['teacher'] } },
  { id: 'students', label: 'Student Activity', patch: { actorRoles: ['student'] } },
  {
    id: 'academics',
    label: 'Courses & Routine',
    patch: { entityTypes: ['course', 'routine', 'enrollment', 'schedule_request'] },
  },
  { id: 'attendance', label: 'Attendance Scans', patch: { actionCategories: ['attendance'] } },
  {
    id: 'admin_sec',
    label: 'Admin & Security',
    patch: { actorRoles: ['super_admin', 'dept_admin'] },
  },
]

const GROUP_BY_OPTIONS = [
  { value: 'none', label: 'Flat Table (No Grouping)' },
  { value: 'date', label: 'Group by Date' },
  { value: 'action_category', label: 'Group by Action Category' },
  { value: 'department', label: 'Group by Department' },
  { value: 'course_code', label: 'Group by Course' },
  { value: 'session', label: 'Group by Session' },
  { value: 'term', label: 'Group by Term' },
  { value: 'actor_role', label: 'Group by Role' },
  { value: 'entity_type', label: 'Group by Module' },
]

const CATEGORY_BADGE = {
  creation: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  update: 'bg-sky-50 text-sky-800 border-sky-200',
  deletion: 'bg-rose-50 text-rose-800 border-rose-200',
  login: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  logout: 'bg-stone-100 text-stone-700 border-stone-300',
  assignment: 'bg-amber-50 text-amber-800 border-amber-200',
  approval: 'bg-teal-50 text-teal-800 border-teal-200',
  attendance: 'bg-cyan-50 text-cyan-800 border-cyan-200',
  security: 'bg-purple-50 text-purple-800 border-purple-200',
}

const ROLE_DISPLAY = {
  super_admin: 'Super Admin',
  system_admin: 'CSE System Admin',
  admin: 'CSE Student Admin',
  eee_system_admin: 'EEE System Admin',
  eee_admin: 'EEE Student Admin',
  dept_admin: 'All Dept Admins',
  teacher: 'Teacher',
  student: 'Student',
  kiosk: 'Kiosk',
}

function formatRoleLabel(role) {
  if (!role) return 'System'
  if (ROLE_DISPLAY[role]) return ROLE_DISPLAY[role]
  if (role.endsWith('_system_admin')) return `${role.replace('_system_admin', '').toUpperCase()} System Admin`
  if (role.endsWith('_admin')) return `${role.replace('_admin', '').toUpperCase()} Student Admin`
  return role.replace(/_/g, ' ')
}

function formatActionLabel(action) {
  if (!action) return 'Event'
  if (action === 'mark_attendance') return 'Attendance'
  return action.replace(/_/g, ' ')
}

function formatTimestamp(iso) {
  if (!iso) return { date: '-', time: '' }
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return { date: iso, time: '' }
  return {
    date: dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
    time: dt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  }
}

function formatDiffValue(val) {
  if (val === null || val === undefined || val === '') return '(empty)'
  if (typeof val === 'boolean') return val ? 'True' : 'False'
  if (Array.isArray(val)) return val.length ? val.join(', ') : '(empty)'
  if (typeof val === 'object') return JSON.stringify(val)
  return String(val)
}

function isEmptyDiffValue(val) {
  return val === null || val === undefined || val === '' || (Array.isArray(val) && val.length === 0)
}

function extractAuditDiff(details) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return { hasDiffObject: false, changes: [], passwordUpdated: false, extra: details }
  }

  let hasDiffObject = false
  let changes = []

  if (Array.isArray(details.changes)) {
    hasDiffObject = true
    changes = details.changes
  } else if (details.previous && typeof details.previous === 'object' && (details.updated || details.new)) {
    hasDiffObject = true
    const nextObj = details.updated || details.new || {}
    const keys = Array.from(new Set([...Object.keys(details.previous), ...Object.keys(nextObj)]))
    changes = keys
      .filter((k) => JSON.stringify(details.previous[k] ?? null) !== JSON.stringify(nextObj[k] ?? null))
      .map((k) => ({
        field: k,
        label: k.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()),
        previous: details.previous[k],
        updated: nextObj[k],
      }))
  } else if ('previous_status' in details || 'new_status' in details) {
    hasDiffObject = true
    changes = [
      {
        field: 'status',
        label: 'Status',
        previous: details.previous_status,
        updated: details.new_status,
      },
    ]
  }

  const passwordUpdated = Boolean(details.login_updated || details.password_updated)
  const reservedKeys = new Set([
    'changes',
    'previous',
    'updated',
    'new',
    'previous_status',
    'new_status',
    'password_updated',
    'login_updated',
  ])
  const extraEntries = Object.entries(details).filter(([key]) => !reservedKeys.has(key))
  const extra = extraEntries.length > 0 ? Object.fromEntries(extraEntries) : null

  return { hasDiffObject, changes, passwordUpdated, extra }
}

function toIsoDate(offsetDays = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function buildFilterSearchParams(filters) {
  const params = new URLSearchParams()
  if (filters.q.trim()) params.set('q', filters.q.trim())
  if (filters.dateFrom) params.set('date_from', filters.dateFrom)
  if (filters.dateTo) params.set('date_to', filters.dateTo)
  filters.departments.forEach((v) => params.append('department', v))
  filters.courses.forEach((v) => params.append('course', v))
  filters.sessions.forEach((v) => params.append('session', v))
  filters.terms.forEach((v) => params.append('term', v))
  filters.teachers.forEach((v) => params.append('teacher', v))
  filters.students.forEach((v) => params.append('student', v))
  filters.actionCategories.forEach((v) => params.append('action_category', v))
  filters.actions.forEach((v) => params.append('action', v))
  filters.actorRoles.forEach((v) => params.append('actor_role', v))
  filters.entityTypes.forEach((v) => params.append('entity_type', v))
  filters.statuses.forEach((v) => params.append('status', v))
  return params
}

function MultiSelectFilter({ label, options, selected, onChange, emptyText = 'No options' }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapperRef = useRef(null)
  const searchId = useId()

  useEffect(() => {
    if (!open) return undefined
    const handlePointerDown = (event) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const filteredOptions = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return options
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(needle) ||
        (opt.sublabel && opt.sublabel.toLowerCase().includes(needle)) ||
        opt.value.toLowerCase().includes(needle)
    )
  }, [options, query])

  const toggleValue = (val) => {
    if (selected.includes(val)) {
      onChange(selected.filter((item) => item !== val))
    } else {
      onChange([...selected, val])
    }
  }

  const buttonSummary = useMemo(() => {
    if (selected.length === 0) return `All ${label}`
    if (selected.length === 1) {
      const found = options.find((o) => o.value === selected[0])
      return found ? found.label : selected[0]
    }
    return `${selected.length} ${label}`
  }, [label, options, selected])

  return (
    <div ref={wrapperRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => setOpen((prev) => !prev)}
        className={`flex min-h-[38px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition cursor-pointer ${
          selected.length > 0
            ? 'border-emerald-300 bg-emerald-50/80 text-emerald-950'
            : 'border-stone-200 bg-white text-stone-700 hover:border-stone-300 hover:bg-stone-50'
        }`}
      >
        <span className="truncate">{buttonSummary}</span>
        <span className="flex items-center gap-1 shrink-0">
          {selected.length > 0 && (
            <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-700 px-1.5 text-[10px] font-bold text-white">
              {selected.length}
            </span>
          )}
          <ChevronDown size={14} className={`text-stone-400 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div className="absolute left-0 top-full z-40 mt-1.5 w-68 max-w-[calc(100vw-2rem)] rounded-2xl border border-stone-200 bg-white p-2.5 shadow-xl">
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Filter {label} (Single or Group)
            </span>
            {selected.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          <div className="relative mb-2">
            <label htmlFor={searchId} className="sr-only">
              Search {label}
            </label>
            <Search size={13} className="pointer-events-none absolute left-2.5 top-2.5 text-stone-400" />
            <input
              id={searchId}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${label.toLowerCase()}...`}
              className="w-full rounded-lg border border-stone-200 bg-stone-50 py-1.5 pl-8 pr-2.5 text-xs text-stone-800 placeholder:text-stone-400 focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div role="listbox" aria-multiselectable="true" className="max-h-56 space-y-0.5 overflow-y-auto pr-0.5">
            {filteredOptions.length === 0 ? (
              <p className="px-2 py-3 text-center text-xs text-stone-400">{emptyText}</p>
            ) : (
              filteredOptions.map((opt) => {
                const isSelected = selected.includes(opt.value)
                return (
                  <label
                    key={opt.value}
                    className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs cursor-pointer transition ${
                      isSelected ? 'bg-emerald-50 text-emerald-950 font-semibold' : 'text-stone-700 hover:bg-stone-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => toggleValue(opt.value)}
                      className="h-3.5 w-3.5 rounded border-stone-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{opt.label}</span>
                      {opt.sublabel && (
                        <span className="block truncate text-[10px] font-normal text-stone-400">
                          {opt.sublabel}
                        </span>
                      )}
                    </span>
                    {isSelected && <Check size={12} className="shrink-0 text-emerald-700" />}
                  </label>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function SortableHeader({ label, columnKey, sortBy, sortDir, onSort }) {
  const isSorted = sortBy === columnKey
  return (
    <th
      scope="col"
      aria-sort={isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : undefined}
      className="whitespace-nowrap border-b border-stone-200 bg-stone-50/95 p-0 text-left text-[11px] font-bold uppercase tracking-wider text-stone-500 backdrop-blur-xs"
    >
      <button
        type="button"
        aria-description="Sortable"
        onClick={() => onSort(columnKey)}
        className="flex min-h-[38px] w-full items-center gap-1.5 px-3.5 py-2.5 text-left hover:bg-stone-100/80 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-emerald-700 cursor-pointer"
      >
        <span>{label}</span>
        {isSorted ? (
          sortDir === 'asc' ? (
            <ArrowUp size={13} aria-hidden="true" className="text-emerald-700 shrink-0" />
          ) : (
            <ArrowDown size={13} aria-hidden="true" className="text-emerald-700 shrink-0" />
          )
        ) : (
          <ArrowUpDown size={13} aria-hidden="true" className="text-stone-300 shrink-0" />
        )}
      </button>
    </th>
  )
}

const FILTER_ARRAY_KEYS = [
  'departments',
  'courses',
  'sessions',
  'terms',
  'teachers',
  'students',
  'actionCategories',
  'actions',
  'actorRoles',
  'entityTypes',
  'statuses',
]

function matchesPresetExact(filters, preset) {
  if (filters.q.trim() || filters.dateFrom || filters.dateTo) return false
  for (const key of FILTER_ARRAY_KEYS) {
    const expected = preset.patch[key] || []
    const actual = filters[key] || []
    if (actual.length !== expected.length) return false
    const expectedSet = new Set(expected)
    if (!actual.every((val) => expectedSet.has(val))) return false
  }
  return true
}

function isPresetPatchApplied(filters, patch) {
  const entries = Object.entries(patch || {})
  if (entries.length === 0) return false
  return entries.every(([key, expected]) => {
    const actual = filters[key] || []
    if (actual.length !== expected.length) return false
    const expectedSet = new Set(expected)
    return actual.every((val) => expectedSet.has(val))
  })
}

export default function AuditLogs() {
  const [filters, setFilters] = useState(INITIAL_FILTERS)
  const [groupBy, setGroupBy] = useState('none')
  const [collapsedGroups, setCollapsedGroups] = useState({})
  const [sortBy, setSortBy] = useState('created_at')
  const [sortDir, setSortDir] = useState('desc')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)

  const [logs, setLogs] = useState([])
  const [total, setTotal] = useState(0)
  const [totalPages, setTotalPages] = useState(1)
  const [summaryCounts, setSummaryCounts] = useState({
    total: 0,
    creation: 0,
    update: 0,
    deletion: 0,
    login: 0,
    logout: 0,
  })
  const [filterOptions, setFilterOptions] = useState({
    departments: [],
    courses: [],
    sessions: [],
    terms: [],
    teachers: [],
    students: [],
    actions: [],
    action_categories: [],
    actor_roles: [],
    entity_types: [],
  })

  const [loading, setLoading] = useState(true)
  const [errorMsg, setErrorMsg] = useState('')
  const [statusAnnouncement, setStatusAnnouncement] = useState('')
  const [selectedLog, setSelectedLog] = useState(null)

  const dialogRef = useRef(null)
  const searchInputId = useId()
  const dateFromId = useId()
  const dateToId = useId()
  const groupById = useId()
  const pageSizeId = useId()

  useEffect(() => {
    let active = true
    api
      .get('/admin/audit-logs/filters')
      .then(({ data }) => {
        if (active && data) setFilterOptions(data)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const fetchLogs = useCallback(async () => {
    setLoading(true)
    setErrorMsg('')
    try {
      const params = buildFilterSearchParams(filters)
      params.set('sort_by', sortBy)
      params.set('sort_dir', sortDir)
      params.set('page', String(page))
      params.set('page_size', String(pageSize))

      const { data } = await api.get(`/admin/audit-logs?${params.toString()}`)
      setLogs(data?.items || [])
      setTotal(data?.total ?? 0)
      setTotalPages(data?.total_pages ?? 1)
      if (data?.summary_counts) setSummaryCounts(data.summary_counts)
      setStatusAnnouncement(`Loaded ${data?.items?.length ?? 0} of ${data?.total ?? 0} audit log entries.`)
    } catch (err) {
      setErrorMsg(errorMessage(err, 'Failed to load audit logs.'))
    } finally {
      setLoading(false)
    }
  }, [filters, page, pageSize, sortBy, sortDir])

  useEffect(() => {
    const timer = setTimeout(fetchLogs, 150)
    return () => clearTimeout(timer)
  }, [fetchLogs])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (selectedLog && !dialog.open) {
      dialog.showModal()
    } else if (!selectedLog && dialog.open) {
      dialog.close()
    }
  }, [selectedLog])

  const activePreset = useMemo(() => {
    const matched = QUICK_GROUP_PRESETS.find((preset) => matchesPresetExact(filters, preset))
    return matched ? matched.id : ''
  }, [filters])

  const updateFilter = (key, value) => {
    setPage(1)
    setFilters((prev) => ({ ...prev, [key]: value }))
  }

  const applyPreset = (preset) => {
    setPage(1)
    if (preset.id === 'all') {
      setFilters(INITIAL_FILTERS)
      return
    }
    if (isPresetPatchApplied(filters, preset.patch)) {
      const clearedPatch = {}
      Object.keys(preset.patch).forEach((key) => {
        clearedPatch[key] = []
      })
      setFilters((prev) => ({ ...prev, ...clearedPatch }))
      return
    }
    setFilters({
      ...INITIAL_FILTERS,
      ...preset.patch,
    })
  }

  const resetAllFilters = () => {
    setGroupBy('none')
    setCollapsedGroups({})
    setPage(1)
    setFilters(INITIAL_FILTERS)
  }

  const handleSort = (columnKey) => {
    setPage(1)
    if (sortBy === columnKey) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortBy(columnKey)
      setSortDir(columnKey === 'created_at' ? 'desc' : 'asc')
    }
  }

  const departmentOpts = useMemo(
    () => (filterOptions.departments || []).map((d) => ({ value: d, label: d })),
    [filterOptions.departments]
  )
  const courseOpts = useMemo(
    () =>
      (filterOptions.courses || []).map((c) => ({
        value: c.code,
        label: c.code,
        sublabel: [c.title, c.department, c.term].filter(Boolean).join(' · '),
      })),
    [filterOptions.courses]
  )
  const sessionOpts = useMemo(
    () => (filterOptions.sessions || []).map((s) => ({ value: s, label: s })),
    [filterOptions.sessions]
  )
  const termOpts = useMemo(
    () => (filterOptions.terms || []).map((t) => ({ value: t, label: `Term ${t}` })),
    [filterOptions.terms]
  )
  const teacherOpts = useMemo(
    () =>
      (filterOptions.teachers || []).map((t) => ({
        value: t.name,
        label: t.name,
        sublabel: [t.department, t.email].filter(Boolean).join(' · '),
      })),
    [filterOptions.teachers]
  )
  const studentOpts = useMemo(
    () =>
      (filterOptions.students || []).map((s) => ({
        value: s.roll || s.name,
        label: s.roll ? `${s.roll}${s.name ? ` · ${s.name}` : ''}` : s.name,
        sublabel: [s.department, s.session].filter(Boolean).join(' · '),
      })),
    [filterOptions.students]
  )
  const categoryOpts = useMemo(
    () =>
      (filterOptions.action_categories || []).map((c) => ({
        value: c,
        label: c.charAt(0).toUpperCase() + c.slice(1),
      })),
    [filterOptions.action_categories]
  )
  const actionOpts = useMemo(
    () =>
      (filterOptions.actions || []).map((a) => ({
        value: a,
        label: formatActionLabel(a),
      })),
    [filterOptions.actions]
  )
  const roleOpts = useMemo(() => {
    const base = [{ value: 'dept_admin', label: 'All Dept Admins (Group)', sublabel: 'CSE, EEE, and dept admins' }]
    for (const r of filterOptions.actor_roles || []) {
      base.push({ value: r, label: formatRoleLabel(r) })
    }
    return base
  }, [filterOptions.actor_roles])
  const entityOpts = useMemo(
    () =>
      (filterOptions.entity_types || []).map((e) => ({
        value: e,
        label: e.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()),
      })),
    [filterOptions.entity_types]
  )
  const statusOpts = useMemo(
    () => [
      { value: 'success', label: 'Success' },
      { value: 'failed', label: 'Failed / Denied' },
    ],
    []
  )

  const activeChips = useMemo(() => {
    const chips = []
    if (filters.dateFrom || filters.dateTo) {
      chips.push({
        key: 'date',
        label:
          filters.dateFrom && filters.dateTo && filters.dateFrom === filters.dateTo
            ? `Date: ${filters.dateFrom}`
            : `Date: ${filters.dateFrom || 'Any'} → ${filters.dateTo || 'Any'}`,
        onRemove: () => {
          setPage(1)
          setFilters((prev) => ({ ...prev, dateFrom: '', dateTo: '' }))
        },
      })
    }
    const arraySpecs = [
      ['actionCategories', 'Category'],
      ['actions', 'Action'],
      ['departments', 'Dept'],
      ['courses', 'Course'],
      ['sessions', 'Session'],
      ['terms', 'Term'],
      ['teachers', 'Teacher'],
      ['students', 'Student'],
      ['actorRoles', 'Role'],
      ['entityTypes', 'Module'],
      ['statuses', 'Status'],
    ]
    for (const [field, title] of arraySpecs) {
      for (const val of filters[field]) {
        chips.push({
          key: `${field}:${val}`,
          label: `${title}: ${field === 'actorRoles' ? formatRoleLabel(val) : val}`,
          onRemove: () =>
            updateFilter(
              field,
              filters[field].filter((item) => item !== val)
            ),
        })
      }
    }
    if (filters.q.trim()) {
      chips.push({
        key: 'q',
        label: `Search: "${filters.q.trim()}"`,
        onRemove: () => updateFilter('q', ''),
      })
    }
    return chips
  }, [filters])

  const groupedLogs = useMemo(() => {
    if (groupBy === 'none') {
      return [{ key: 'all', label: null, rows: logs }]
    }
    const groups = new Map()
    for (const row of logs) {
      let groupVal = 'Unspecified'
      if (groupBy === 'date') {
        groupVal = row.created_at ? row.created_at.slice(0, 10) : 'Unknown Date'
      } else if (groupBy === 'actor_role') {
        groupVal = formatRoleLabel(row.actor_role)
      } else if (groupBy === 'action_category') {
        groupVal = row.action_category
          ? row.action_category.charAt(0).toUpperCase() + row.action_category.slice(1)
          : 'Other'
      } else {
        groupVal = row[groupBy] || 'Unspecified'
      }
      if (!groups.has(groupVal)) groups.set(groupVal, [])
      groups.get(groupVal).push(row)
    }
    return Array.from(groups.entries()).map(([label, rows]) => ({
      key: `${groupBy}:${label}`,
      label,
      rows,
    }))
  }, [groupBy, logs])

  const toggleGroupCollapse = (key) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  return (
    <div className="space-y-6 pb-12">
      {/* Live Screen Reader Status Region */}
      <div role="status" className="sr-only">
        {statusAnnouncement}
      </div>

      {/* Header Banner */}
      <section className="rounded-2xl border border-stone-200 bg-white p-6 shadow-2xs">
        <div className="space-y-1.5">
          <h2 className="font-display text-2xl font-bold tracking-tight text-stone-900 sm:text-3xl">
            System Audit Log
          </h2>
          <p className="max-w-3xl text-sm text-stone-600">
            Complete activity ledger tracking logins, logouts, creations, updates, deletions, teacher & student changes,
            routine updates, and attendance scans. Apply single filters or combine group filters across any dimension.
          </p>
        </div>
      </section>

      {/* Summary KPI Cards */}
      <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
        {[
          { label: 'Matching Events', value: summaryCounts.total ?? 0, tone: 'text-stone-900 bg-stone-50 border-stone-200' },
          { label: 'Creations', value: summaryCounts.creation ?? 0, tone: 'text-emerald-800 bg-emerald-50 border-emerald-200' },
          { label: 'Updates', value: summaryCounts.update ?? 0, tone: 'text-sky-800 bg-sky-50 border-sky-200' },
          { label: 'Deletions', value: summaryCounts.deletion ?? 0, tone: 'text-rose-800 bg-rose-50 border-rose-200' },
          {
            label: 'Logins / Logouts',
            value: `${summaryCounts.login ?? 0} / ${summaryCounts.logout ?? 0}`,
            tone: 'text-indigo-800 bg-indigo-50 border-indigo-200',
          },
        ].map((card) => (
          <div key={card.label} className={`rounded-2xl border p-4 shadow-2xs ${card.tone}`}>
            <p className="text-[11px] font-bold uppercase tracking-wider opacity-75">{card.label}</p>
            <p className="mt-1.5 font-display text-2xl font-bold">{card.value}</p>
          </div>
        ))}
      </section>

      {/* Quick Group Presets + Filter Toolbar */}
      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-stone-500">
            <Filter size={14} className="text-emerald-700" />
            Quick Group Filters & Presets
          </div>
          {activeChips.length > 0 && (
            <button
              type="button"
              onClick={resetAllFilters}
              className="inline-flex items-center gap-1.5 self-start rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
            >
              <RotateCcw size={12} />
              Reset all filters
            </button>
          )}
        </div>

        {/* Preset Pills */}
        <div className="flex flex-wrap gap-1.5">
          {QUICK_GROUP_PRESETS.map((preset) => {
            const isActive = activePreset === preset.id
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => applyPreset(preset)}
                className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                  isActive
                    ? 'border-emerald-800 bg-emerald-800 text-white shadow-2xs'
                    : 'border-stone-200 bg-stone-50 text-stone-700 hover:border-stone-300 hover:bg-stone-100'
                }`}
              >
                {preset.label}
              </button>
            )
          })}
        </div>

        {/* Row 1: Search, Date Range & Quick Dates, Group By */}
        <div className="grid gap-3 pt-1 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <label htmlFor={searchInputId} className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
              Keyword Search
            </label>
            <div className="relative">
              <Search size={15} className="pointer-events-none absolute left-3 top-2.5 text-stone-400" />
              <input
                id={searchInputId}
                type="text"
                value={filters.q}
                onChange={(e) => updateFilter('q', e.target.value)}
                placeholder="Search actor, email, roll, course, action, summary..."
                className="min-h-[38px] w-full rounded-xl border border-stone-200 bg-stone-50/70 pl-9 pr-3 text-xs text-stone-900 placeholder:text-stone-400 focus:border-emerald-600 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5 lg:col-span-5">
            <div>
              <label htmlFor={dateFromId} className="mb-1 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-stone-500">
                <span>Date From</span>
                <span className="flex gap-1.5 font-semibold normal-case text-emerald-700">
                  <button
                    type="button"
                    onClick={() => {
                      const today = toIsoDate(0)
                      setPage(1)
                      setFilters((prev) => ({ ...prev, dateFrom: today, dateTo: today }))
                    }}
                    className="hover:underline cursor-pointer"
                  >
                    Today
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setPage(1)
                      setFilters((prev) => ({ ...prev, dateFrom: toIsoDate(-6), dateTo: toIsoDate(0) }))
                    }}
                    className="hover:underline cursor-pointer"
                  >
                    7d
                  </button>
                </span>
              </label>
              <div className="relative">
                <CalendarDays size={14} className="pointer-events-none absolute left-3 top-2.5 text-stone-400" />
                <input
                  id={dateFromId}
                  type="date"
                  value={filters.dateFrom}
                  onChange={(e) => updateFilter('dateFrom', e.target.value)}
                  className="min-h-[38px] w-full rounded-xl border border-stone-200 bg-white pl-8 pr-2.5 text-xs text-stone-800 focus:border-emerald-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor={dateToId} className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-stone-500">
                Date To
              </label>
              <input
                id={dateToId}
                type="date"
                value={filters.dateTo}
                onChange={(e) => updateFilter('dateTo', e.target.value)}
                className="min-h-[38px] w-full rounded-xl border border-stone-200 bg-white px-3 text-xs text-stone-800 focus:border-emerald-600 focus:outline-none"
              />
            </div>
          </div>

          <div className="lg:col-span-3">
            <label htmlFor={groupById} className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-stone-500">
              <Layers size={12} /> Group Table Rows By
            </label>
            <select
              id={groupById}
              value={groupBy}
              onChange={(e) => {
                setGroupBy(e.target.value)
                setCollapsedGroups({})
              }}
              className="min-h-[38px] w-full rounded-xl border border-stone-200 bg-white px-3 text-xs font-semibold text-stone-800 focus:border-emerald-600 focus:outline-none cursor-pointer"
            >
              {GROUP_BY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Row 2: Single & Multi-Select Group Dimension Filters */}
        <div className="grid gap-2.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          <MultiSelectFilter
            label="Categories"
            options={categoryOpts}
            selected={filters.actionCategories}
            onChange={(val) => updateFilter('actionCategories', val)}
          />
          <MultiSelectFilter
            label="Actions"
            options={actionOpts}
            selected={filters.actions}
            onChange={(val) => updateFilter('actions', val)}
          />
          <MultiSelectFilter
            label="Departments"
            options={departmentOpts}
            selected={filters.departments}
            onChange={(val) => updateFilter('departments', val)}
          />
          <MultiSelectFilter
            label="Courses"
            options={courseOpts}
            selected={filters.courses}
            onChange={(val) => updateFilter('courses', val)}
          />
          <MultiSelectFilter
            label="Sessions"
            options={sessionOpts}
            selected={filters.sessions}
            onChange={(val) => updateFilter('sessions', val)}
          />
          <MultiSelectFilter
            label="Terms"
            options={termOpts}
            selected={filters.terms}
            onChange={(val) => updateFilter('terms', val)}
          />
          <MultiSelectFilter
            label="Teachers"
            options={teacherOpts}
            selected={filters.teachers}
            onChange={(val) => updateFilter('teachers', val)}
          />
          <MultiSelectFilter
            label="Students"
            options={studentOpts}
            selected={filters.students}
            onChange={(val) => updateFilter('students', val)}
          />
          <MultiSelectFilter
            label="Roles"
            options={roleOpts}
            selected={filters.actorRoles}
            onChange={(val) => updateFilter('actorRoles', val)}
          />
          <MultiSelectFilter
            label="Modules"
            options={entityOpts}
            selected={filters.entityTypes}
            onChange={(val) => updateFilter('entityTypes', val)}
          />
          <MultiSelectFilter
            label="Status"
            options={statusOpts}
            selected={filters.statuses}
            onChange={(val) => updateFilter('statuses', val)}
          />
        </div>

        {/* Active Filter Chips */}
        {activeChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-stone-100 pt-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-stone-400 mr-1">
              Active ({activeChips.length}):
            </span>
            {activeChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900"
              >
                <span>{chip.label}</span>
                <button
                  type="button"
                  aria-label={`Remove ${chip.label}`}
                  onClick={chip.onRemove}
                  className="rounded-full p-0.5 text-emerald-700 hover:bg-emerald-200/70 hover:text-emerald-950 cursor-pointer"
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
      </section>

      {errorMsg && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* Read-Only Table Card */}
      <section className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-100 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ScrollText size={16} className="text-emerald-700" />
            <h3 className="font-display text-base font-bold text-stone-900">
              Audit Events ({total})
            </h3>
          </div>

          <div className="flex items-center gap-2 text-xs text-stone-500">
            <label htmlFor={pageSizeId} className="font-medium">
              Rows per page:
            </label>
            <select
              id={pageSizeId}
              value={pageSize}
              onChange={(e) => {
                setPage(1)
                setPageSize(Number(e.target.value))
              }}
              className="rounded-lg border border-stone-200 bg-stone-50 px-2 py-1 text-xs font-semibold text-stone-700 cursor-pointer"
            >
              {[15, 25, 50, 100].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div
          tabIndex={0}
          role="region"
          aria-labelledby="audit-table-caption"
          className="max-h-[68vh] overflow-auto focus-visible:outline-2 focus-visible:outline-emerald-700"
        >
          <table className="min-w-[1050px] w-full border-separate border-spacing-0 text-left text-xs">
            <caption id="audit-table-caption" className="sr-only">
              Read-only Super Admin audit log showing system actions, actors, academic scope, and summaries
            </caption>
            <thead className="sticky top-0 z-10">
              <tr>
                <SortableHeader label="Date & Time" columnKey="created_at" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                <SortableHeader label="Action" columnKey="action" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                <SortableHeader label="Actor / User" columnKey="actor_name" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                <SortableHeader label="Dept · Course" columnKey="department" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                <SortableHeader label="Session · Term" columnKey="term" sortBy={sortBy} sortDir={sortDir} onSort={handleSort} />
                <th
                  scope="col"
                  className="whitespace-nowrap border-b border-stone-200 bg-stone-50/95 px-3.5 py-2.5 text-[11px] font-bold uppercase tracking-wider text-stone-500 backdrop-blur-xs"
                >
                  People & Summary
                </th>
                <th
                  scope="col"
                  className="whitespace-nowrap border-b border-stone-200 bg-stone-50/95 px-3.5 py-2.5 text-right text-[11px] font-bold uppercase tracking-wider text-stone-500 backdrop-blur-xs"
                >
                  Details
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center text-sm text-stone-500">
                    Loading audit trail...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-12 text-center">
                    <p className="text-sm font-semibold text-stone-700">No audit log entries match your filters.</p>
                    <p className="mt-1 text-xs text-stone-500">
                      Try clearing one or more filters or broadening the date range.
                    </p>
                  </td>
                </tr>
              ) : (
                groupedLogs.map((group) => {
                  const isCollapsed = Boolean(collapsedGroups[group.key])
                  return (
                    <FragmentGroup
                      key={group.key}
                      group={group}
                      isCollapsed={isCollapsed}
                      onToggle={() => toggleGroupCollapse(group.key)}
                      onInspect={setSelectedLog}
                    />
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 bg-stone-50/50 px-5 py-3 text-xs text-stone-600">
          <p>
            Showing{' '}
            <span className="font-semibold text-stone-900">
              {total === 0 ? 0 : (page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)}
            </span>{' '}
            of <span className="font-semibold text-stone-900">{total}</span> records · Read-only view
          </p>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft size={14} /> Prev
            </button>
            <span className="px-2.5 font-semibold text-stone-800">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-40 cursor-pointer"
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </section>

      {/* Native Modal Dialog for Read-Only Inspection */}
      <dialog
        ref={dialogRef}
        aria-labelledby="audit-detail-title"
        onCancel={(e) => {
          e.preventDefault()
          setSelectedLog(null)
        }}
        onClick={(e) => {
          if (e.target === dialogRef.current) setSelectedLog(null)
        }}
        className="m-auto w-full max-w-2xl rounded-2xl border border-stone-200 bg-white p-0 text-stone-900 shadow-2xl backdrop:bg-stone-900/45 backdrop:backdrop-blur-xs"
      >
        {selectedLog && (
          <div className="flex flex-col max-h-[85vh]">
            <div className="flex items-start justify-between gap-3 border-b border-stone-100 px-6 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                      CATEGORY_BADGE[selectedLog.action_category] || 'bg-stone-100 text-stone-700 border-stone-200'
                    }`}
                  >
                    {formatActionLabel(selectedLog.action)}
                  </span>
                  <span
                    className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      selectedLog.status === 'failed'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {selectedLog.status}
                  </span>
                </div>
                <h2 id="audit-detail-title" className="mt-2 font-display text-lg font-bold text-stone-900">
                  Audit Event #{selectedLog.id}
                </h2>
              </div>

              <button
                type="button"
                aria-label="Close audit detail dialog"
                onClick={() => setSelectedLog(null)}
                className="rounded-lg p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto p-6 text-xs">
              <div className="rounded-xl border border-stone-200 bg-stone-50/70 p-3.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-stone-400">Summary</p>
                <p className="mt-1 text-sm font-medium text-stone-900">{selectedLog.summary}</p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {[
                  ['Timestamp', `${formatTimestamp(selectedLog.created_at).date} ${formatTimestamp(selectedLog.created_at).time}`],
                  ['Actor', selectedLog.actor_name ? `${selectedLog.actor_name} (${formatRoleLabel(selectedLog.actor_role)})` : formatRoleLabel(selectedLog.actor_role)],
                  ['Actor Email', selectedLog.actor_email || '—'],
                  ['IP Address', selectedLog.ip_address || '—'],
                  ['Module / Entity', `${selectedLog.entity_type || '—'}${selectedLog.entity_id ? ` (#${selectedLog.entity_id})` : ''}`],
                  ['Target', selectedLog.target_label || '—'],
                  ['Department', selectedLog.department || '—'],
                  ['Course', selectedLog.course_code ? `${selectedLog.course_code}${selectedLog.course_title ? ` · ${selectedLog.course_title}` : ''}` : '—'],
                  ['Session', selectedLog.session || '—'],
                  ['Term / Semester', selectedLog.term || '—'],
                  ['Teacher', selectedLog.teacher_name || '—'],
                  [
                    'Student',
                    selectedLog.student_roll || selectedLog.student_name
                      ? `${selectedLog.student_roll || ''}${selectedLog.student_name ? ` · ${selectedLog.student_name}` : ''}`
                      : '—',
                  ],
                ].map(([keyLabel, val]) => (
                  <div key={keyLabel} className="rounded-xl border border-stone-100 bg-white px-3.5 py-2.5">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">{keyLabel}</p>
                    <p className="mt-0.5 font-semibold text-stone-800 break-words">{val}</p>
                  </div>
                ))}
              </div>

              {(() => {
                const { hasDiffObject, changes, passwordUpdated, extra } = extractAuditDiff(selectedLog.details)
                return (
                  <>
                    {(hasDiffObject || passwordUpdated) && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-[11px] font-bold uppercase tracking-wider text-stone-500">
                            Changes (Previous Data → Updated Data)
                          </p>
                          {changes.length > 0 && (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 ring-1 ring-emerald-200">
                              {changes.length} {changes.length === 1 ? 'field changed' : 'fields changed'}
                            </span>
                          )}
                        </div>

                        {passwordUpdated && (
                          <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2 text-xs font-semibold text-amber-900">
                            Password was updated (hidden for security).
                          </div>
                        )}

                        {changes.length > 0 ? (
                          <div className="overflow-hidden rounded-xl border border-stone-200">
                            <table className="w-full border-collapse text-left text-xs">
                              <thead className="bg-stone-50 text-[10px] font-bold uppercase tracking-wider text-stone-500">
                                <tr>
                                  <th scope="col" className="border-b border-stone-200 px-3.5 py-2">
                                    Field
                                  </th>
                                  <th scope="col" className="border-b border-stone-200 px-3.5 py-2">
                                    Previous Data
                                  </th>
                                  <th scope="col" className="border-b border-stone-200 px-1 py-2 text-center" aria-hidden="true" />
                                  <th scope="col" className="border-b border-stone-200 px-3.5 py-2">
                                    Updated Data
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-stone-100 bg-white">
                                {changes.map((item, idx) => (
                                  <tr key={`${item.field || item.label}-${idx}`}>
                                    <td className="px-3.5 py-2.5 font-semibold text-stone-800 align-top whitespace-nowrap">
                                      {item.label || item.field}
                                    </td>
                                    <td className="px-3.5 py-2.5 align-top">
                                      <span
                                        className={`inline-block rounded-lg px-2 py-0.5 break-words ${
                                          isEmptyDiffValue(item.previous)
                                            ? 'italic text-stone-400 bg-stone-50'
                                            : 'bg-rose-50 text-rose-800 ring-1 ring-rose-200/80'
                                        }`}
                                      >
                                        {formatDiffValue(item.previous)}
                                      </span>
                                    </td>
                                    <td className="px-1 py-2.5 text-center align-top text-stone-400">
                                      <ArrowRight size={13} className="inline" aria-hidden="true" />
                                    </td>
                                    <td className="px-3.5 py-2.5 align-top">
                                      <span
                                        className={`inline-block rounded-lg px-2 py-0.5 font-medium break-words ${
                                          isEmptyDiffValue(item.updated)
                                            ? 'italic text-stone-400 bg-stone-50'
                                            : 'bg-emerald-50 text-emerald-900 ring-1 ring-emerald-200/80'
                                        }`}
                                      >
                                        {formatDiffValue(item.updated)}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          !passwordUpdated && (
                            <div className="rounded-xl border border-stone-200 bg-stone-50 px-3.5 py-2.5 text-xs text-stone-500">
                              No field values were changed on this save.
                            </div>
                          )
                        )}
                      </div>
                    )}

                    {extra && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-stone-500">
                          Additional Metadata
                        </p>
                        <pre className="max-h-56 overflow-auto rounded-xl border border-stone-200 bg-stone-950 p-3.5 text-[11px] text-emerald-300">
                          {typeof extra === 'string' ? extra : JSON.stringify(extra, null, 2)}
                        </pre>
                      </div>
                    )}
                  </>
                )
              })()}

              <div className="flex items-center gap-2 rounded-xl border border-indigo-200/80 bg-indigo-50/70 px-3.5 py-2.5 text-indigo-900">
                <Lock size={14} className="shrink-0" />
                <span>
                  This audit record is read-only inside Smart Attendance. Updates or deletions are only permitted directly via the database.
                </span>
              </div>
            </div>

            <div className="flex justify-end border-t border-stone-100 px-6 py-3.5">
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="rounded-xl bg-stone-900 px-4 py-2 text-xs font-semibold text-white hover:bg-stone-800 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  )
}

function FragmentGroup({ group, isCollapsed, onToggle, onInspect }) {
  return (
    <>
      {group.label !== null && (
        <tr className="bg-stone-100/80">
          <td colSpan={7} className="border-b border-stone-200 px-4 py-2">
            <button
              type="button"
              aria-expanded={!isCollapsed}
              onClick={onToggle}
              className="flex w-full items-center justify-between text-left text-xs font-bold text-stone-800 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <ChevronDown size={14} className={`transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                <span>{group.label}</span>
              </span>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold text-stone-600 ring-1 ring-stone-200">
                {group.rows.length} {group.rows.length === 1 ? 'event' : 'events'}
              </span>
            </button>
          </td>
        </tr>
      )}
      {!isCollapsed &&
        group.rows.map((log) => {
          const ts = formatTimestamp(log.created_at)
          const badgeClass =
            CATEGORY_BADGE[log.action_category] || 'bg-stone-100 text-stone-700 border-stone-200'
          return (
            <tr key={log.id} className="hover:bg-stone-50/80 transition-colors">
              <td className="whitespace-nowrap border-b border-stone-100 px-3.5 py-3 align-top">
                <time dateTime={log.created_at || ''} className="block font-semibold text-stone-900">
                  {ts.date}
                </time>
                <span className="block text-[11px] text-stone-500">{ts.time}</span>
              </td>

              <td className="whitespace-nowrap border-b border-stone-100 px-3.5 py-3 align-top">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold uppercase ${badgeClass}`}>
                    {formatActionLabel(log.action)}
                  </span>
                  {log.status === 'failed' && (
                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                      FAILED
                    </span>
                  )}
                </div>
              </td>

              <td className="border-b border-stone-100 px-3.5 py-3 align-top max-w-[200px]">
                <p className="truncate font-semibold text-stone-900">
                  {log.actor_name || formatRoleLabel(log.actor_role)}
                </p>
                {log.actor_email && (
                  <p className="truncate text-[11px] text-stone-500">{log.actor_email}</p>
                )}
                <span className="mt-1 inline-flex rounded-md bg-stone-100 px-1.5 py-0.5 text-[10px] font-semibold text-stone-600">
                  {formatRoleLabel(log.actor_role)}
                </span>
              </td>

              <td className="whitespace-nowrap border-b border-stone-100 px-3.5 py-3 align-top">
                <div className="flex flex-wrap gap-1">
                  {log.department ? (
                    <span className="rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-emerald-800">
                      {log.department}
                    </span>
                  ) : (
                    <span className="text-stone-300">—</span>
                  )}
                  {log.course_code && (
                    <span className="rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-800">
                      {log.course_code}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[10px] uppercase tracking-wider text-stone-400">
                  {log.entity_type}
                </p>
              </td>

              <td className="whitespace-nowrap border-b border-stone-100 px-3.5 py-3 align-top">
                {log.session || log.term ? (
                  <div className="space-y-0.5">
                    {log.session && <p className="font-semibold text-stone-800">{log.session}</p>}
                    {log.term && (
                      <span className="inline-flex rounded-md bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 ring-1 ring-amber-200">
                        Term {log.term}
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-stone-300">—</span>
                )}
              </td>

              <td className="border-b border-stone-100 px-3.5 py-3 align-top max-w-[340px]">
                <p className="font-medium text-stone-800 leading-snug">{log.summary}</p>
                {(() => {
                  const { changes } = extractAuditDiff(log.details)
                  if (!changes.length) return null
                  return (
                    <div className="mt-1.5 space-y-1">
                      {changes.slice(0, 2).map((ch, idx) => (
                        <div key={`${ch.field || ch.label}-${idx}`} className="flex flex-wrap items-center gap-1 text-[11px]">
                          <span className="font-semibold text-stone-600">{ch.label || ch.field}:</span>
                          <span className="rounded bg-rose-50 px-1.5 py-0.5 text-rose-800 line-through decoration-rose-400/70">
                            {formatDiffValue(ch.previous)}
                          </span>
                          <ArrowRight size={11} className="text-stone-400 shrink-0" aria-hidden="true" />
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-900">
                            {formatDiffValue(ch.updated)}
                          </span>
                        </div>
                      ))}
                      {changes.length > 2 && (
                        <p className="text-[10px] font-semibold text-stone-400">
                          +{changes.length - 2} more change{changes.length - 2 === 1 ? '' : 's'} (click View)
                        </p>
                      )}
                    </div>
                  )
                })()}
                {(log.teacher_name || log.student_roll || log.student_name) && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {log.teacher_name && (
                      <span className="rounded-md bg-purple-50 px-2 py-0.5 text-[10px] font-semibold text-purple-800 ring-1 ring-purple-200">
                        Teacher: {log.teacher_name}
                      </span>
                    )}
                    {(log.student_roll || log.student_name) && (
                      <span className="rounded-md bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800 ring-1 ring-teal-200">
                        Student: {[log.student_roll, log.student_name].filter(Boolean).join(' · ')}
                      </span>
                    )}
                  </div>
                )}
              </td>

              <td className="whitespace-nowrap border-b border-stone-100 px-3.5 py-3 text-right align-top">
                <button
                  type="button"
                  onClick={() => onInspect(log)}
                  aria-label={`Inspect audit event ${log.id}`}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-xs font-semibold text-stone-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-900 cursor-pointer"
                >
                  <Eye size={13} /> View
                </button>
              </td>
            </tr>
          )
        })}
    </>
  )
}
