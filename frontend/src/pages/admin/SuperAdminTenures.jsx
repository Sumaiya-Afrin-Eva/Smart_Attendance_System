import { useCallback, useEffect, useMemo, useState } from 'react'
import { CalendarClock, Check, ChevronDown, Copy, KeyRound, Pencil, Plus, RefreshCw, Search, ShieldCheck, X } from 'lucide-react'
import api, { errorMessage } from '../../lib/api'

const TIME_ZONE = 'Asia/Dhaka'

function dhakaDateInput(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`
}

function dhakaDateTime(value) {
  if (!value) return 'No end date'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
    hour12: true,
  }).format(date)
}

function toApiDate(value) {
  return new Date(`${value}:00+06:00`).toISOString()
}

const STATUS_STYLES = {
  current: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  upcoming: 'border-sky-200 bg-sky-50 text-sky-800',
  expired: 'border-stone-200 bg-stone-100 text-stone-600',
}

export default function SuperAdminTenures() {
  const [tenures, setTenures] = useState([])
  const [teachers, setTeachers] = useState([])
  const [loading, setLoading] = useState(true)
  const [editingTenure, setEditingTenure] = useState(null)
  const [editForm, setEditForm] = useState({
    name: '',
    email: '',
    department: '',
    designation: '',
    starts_at: '',
    ends_at: '',
  })
  const [loadingTeachers, setLoadingTeachers] = useState(true)
  const [saving, setSaving] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [notice, setNotice] = useState('')
  const [setupCode, setSetupCode] = useState('')
  const [copiedId, setCopiedId] = useState(null)
  const [endDates, setEndDates] = useState({})
  const [teacherSearch, setTeacherSearch] = useState('')
  const [teacherDropdownOpen, setTeacherDropdownOpen] = useState(false)
  const [selectedTeacher, setSelectedTeacher] = useState(null)
  const [form, setForm] = useState({
    name: '',
    email: '',
    department: '',
    designation: '',
    access_code: '',
    starts_at: '',
  })

  function copyCode(code, key) {
    if (!code) return
    navigator.clipboard.writeText(code)
    setCopiedId(key)
    setTimeout(() => setCopiedId(null), 2000)
  }

  const loadTenures = useCallback(async () => {
    setLoading(true)
    try {
      const { data } = await api.get('/super-admin/tenures')
      setTenures(data)
      setEndDates((current) => {
        const next = { ...current }
        for (const tenure of data) {
          if (!(tenure.id in next)) {
            next[tenure.id] = tenure.ends_at ? dhakaDateInput(new Date(tenure.ends_at)) : ''
          }
        }
        return next
      })
    } catch (error) {
      setNotice(errorMessage(error, 'Could not load Super Admin appointment history.'))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadTeachers = useCallback(async () => {
    setLoadingTeachers(true)
    try {
      const { data } = await api.get('/admin/teachers')
      if (!Array.isArray(data)) {
        setNotice('Teacher list could not be loaded because the server returned an invalid response.')
        return
      }
      setTeachers(data)
    } catch (error) {
      setNotice(errorMessage(error, 'Could not load teachers from the database.'))
    } finally {
      setLoadingTeachers(false)
    }
  }, [])

  const refreshData = useCallback(async () => {
    await Promise.all([loadTenures(), loadTeachers()])
  }, [loadTenures, loadTeachers])

  useEffect(() => {
    refreshData()
  }, [refreshData])

  const visibleTenures = useMemo(() => {
    const query = search.trim().toLowerCase()
    return tenures.filter((tenure) => {
      const matchesStatus = statusFilter === 'all' || tenure.status === statusFilter
      const matchesSearch = !query || [
        tenure.name,
        tenure.email,
        tenure.status,
        dhakaDateTime(tenure.starts_at),
        dhakaDateTime(tenure.ends_at),
      ].some((value) => String(value || '').toLowerCase().includes(query))
      return matchesStatus && matchesSearch
    })
  }, [tenures, search, statusFilter])

  const filteredTeachers = useMemo(() => {
    const query = teacherSearch.trim().toLowerCase()
    if (!query) return teachers
    return teachers.filter((teacher) =>
      [teacher.name, teacher.department, teacher.designation, teacher.email]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(query))
    )
  }, [teachers, teacherSearch])
  const emailMatchesTeacher = Boolean(
    selectedTeacher?.email
    && form.email.trim().toLowerCase() === selectedTeacher.email.trim().toLowerCase()
  )

  function chooseTeacher(teacher) {
    setSelectedTeacher(teacher)
    setForm((current) => ({
      ...current,
      name: teacher.name,
      email: '',
      department: teacher.department || '',
      designation: teacher.designation || '',
    }))
    setTeacherSearch('')
    setTeacherDropdownOpen(false)
  }

  function chooseCustomName(name) {
    setSelectedTeacher(null)
    setForm((current) => ({
      ...current,
      name,
      department: '',
      designation: '',
    }))
    setTeacherSearch('')
    setTeacherDropdownOpen(false)
  }

  function resetAdminFields() {
    setSelectedTeacher(null)
    setTeacherSearch('')
    setTeacherDropdownOpen(false)
    setForm((current) => ({
      ...current,
      name: '',
      email: '',
      department: '',
      designation: '',
      access_code: '',
      starts_at: '',
    }))
  }

  async function scheduleTenure(event) {
    event.preventDefault()
    if (emailMatchesTeacher) {
      setNotice('Use a different email for the Super Admin account; the teacher account will remain unchanged.')
      return
    }
    setSaving(true)
    setNotice('')
    setSetupCode('')
    try {
      const { data } = await api.post('/super-admin/tenures', {
        name: form.name.trim(),
        email: form.email.trim(),
        department: form.department.trim() || undefined,
        designation: form.designation.trim() || undefined,
        access_code: form.access_code.trim() || undefined,
        starts_at: toApiDate(form.starts_at),
      })
      if (data.setup_code) setSetupCode(data.setup_code)
      setNotice('Super Admin appointment scheduled.')
      resetAdminFields()
      await loadTenures()
    } catch (error) {
      setNotice(errorMessage(error, 'Could not schedule the Super Admin appointment.'))
    } finally {
      setSaving(false)
    }
  }

  function openEditModal(tenure) {
    setNotice('')
    setEditingTenure(tenure)
    setEditForm({
      name: tenure.name || '',
      email: tenure.email || '',
      department: tenure.department || '',
      designation: tenure.designation || '',
      starts_at: tenure.starts_at ? dhakaDateInput(new Date(tenure.starts_at)) : '',
      ends_at: tenure.ends_at ? dhakaDateInput(new Date(tenure.ends_at)) : '',
    })
  }

  async function saveEditedTenure(event) {
    event.preventDefault()
    if (!editingTenure) return
    if (!editForm.starts_at) {
      setNotice('Choose a start date before saving.')
      return
    }
    setSaving(true)
    setNotice('')
    try {
      const payload = {
        name: editForm.name.trim(),
        email: editForm.email.trim(),
        department: editForm.department.trim() || null,
        designation: editForm.designation.trim() || null,
        starts_at: toApiDate(editForm.starts_at),
        ends_at: editForm.ends_at ? toApiDate(editForm.ends_at) : null,
        clear_end_date: !editForm.ends_at,
      }
      await api.patch(`/super-admin/tenures/${editingTenure.id}`, payload)
      setNotice(`Appointment updated for ${payload.name}.`)
      setEditingTenure(null)
      await loadTenures()
    } catch (error) {
      setNotice(errorMessage(error, 'Could not update the appointment.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-[#f4f3f1] p-5 shadow-2xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-stone-500">Access governance</p>
            <h2 className="mt-2 font-display text-3xl font-bold text-stone-900">Super Admin history</h2>
            <p className="mt-2 max-w-2xl text-sm text-stone-600">
              Schedule one appointment at a time. All dates use Asia/Dhaka time.
            </p>
          </div>
          <button
            type="button"
            onClick={refreshData}
            disabled={loading || loadingTeachers}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-50 disabled:opacity-50"
          >
            <RefreshCw size={16} className={loading || loadingTeachers ? 'animate-spin' : ''} />
            Refresh
          </button>
        </div>
      </section>

      {notice && (
        <div className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-700" role="status">
          {notice}
        </div>
      )}

      {setupCode && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 text-amber-950">
          <div className="flex items-start gap-3">
            <KeyRound size={20} className="mt-0.5 shrink-0" />
            <div>
              <h3 className="font-bold">One-time setup code</h3>
              <p className="mt-1 text-sm">
                On first login, enter the separate Super Admin email and this code, then set a new password.
                The code is shown only once; share it securely.
              </p>
              <code className="mt-3 inline-block rounded-lg border border-amber-300 bg-white px-3 py-2 font-mono text-lg font-bold">
                {setupCode}
              </code>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="mb-4 flex items-center gap-2">
          <Plus size={19} className="text-indigo-700" />
          <h3 className="font-display text-xl font-bold text-stone-900">Schedule a new appointment</h3>
        </div>
        <p className="mb-4 text-sm text-stone-600">
          A new Super Admin uses the one-time setup code at first login to choose a password. An existing Super Admin keeps their current password.
          The selected teacher account stays unchanged; use a different email for the Super Admin account.
          Appointments have no scheduled end date. Scheduling a successor ends the current open-ended appointment at the successor&apos;s start time.
        </p>
        <form onSubmit={scheduleTenure} className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1.5 text-sm font-medium text-stone-700">
            Teacher / Full name
            <div className="relative mt-1.5">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type="text"
                role="combobox"
                aria-label="Search teachers or enter a custom Super Admin name"
                aria-autocomplete="list"
                aria-controls="super-admin-teacher-options"
                aria-expanded={teacherDropdownOpen}
                aria-haspopup="listbox"
                autoComplete="off"
                required
                minLength={2}
                maxLength={120}
                placeholder={loadingTeachers ? 'Loading teachers...' : 'Search teachers...'}
                value={teacherDropdownOpen ? teacherSearch : form.name}
                onFocus={() => {
                  setTeacherSearch('')
                  setTeacherDropdownOpen(true)
                }}
                onBlur={() => setTeacherDropdownOpen(false)}
                onChange={(event) => {
                  setTeacherSearch(event.target.value)
                  setTeacherDropdownOpen(true)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setTeacherDropdownOpen(false)
                  } else if (event.key === 'Enter' && teacherSearch.trim()) {
                    event.preventDefault()
                    const match = teachers.find(
                      (teacher) => teacher.name.toLowerCase() === teacherSearch.trim().toLowerCase()
                    )
                    if (match) chooseTeacher(match)
                    else chooseCustomName(teacherSearch.trim())
                  }
                }}
                className="w-full rounded-xl border border-stone-300 py-2.5 pl-9 pr-9 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
              />
              <ChevronDown size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-stone-400" />
              {teacherDropdownOpen && (
                <div
                  id="super-admin-teacher-options"
                  role="listbox"
                  className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-stone-200 bg-white py-1 shadow-lg"
                >
                  {filteredTeachers.length === 0 && (
                    <p className="px-3 py-2 text-sm text-stone-500">
                      {loadingTeachers ? 'Loading teachers...' : 'No matching teachers.'}
                    </p>
                  )}
                  {filteredTeachers.map((teacher) => (
                    <button
                      key={teacher.id}
                      type="button"
                      role="option"
                      aria-selected={selectedTeacher?.id === teacher.id}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => chooseTeacher(teacher)}
                      className="block w-full px-3 py-2 text-left text-sm text-stone-800 hover:bg-indigo-50"
                    >
                      <span className="block font-medium">{teacher.name}</span>
                      <span className="block text-xs text-stone-500">
                        {[teacher.department, teacher.designation, teacher.email].filter(Boolean).join(' · ')}
                      </span>
                    </button>
                  ))}
                  <button
                    type="button"
                    role="option"
                    aria-selected={!selectedTeacher}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => chooseCustomName(teacherSearch.trim() || (selectedTeacher ? '' : form.name))}
                    className="block w-full border-t border-stone-100 px-3 py-2 text-left text-sm text-stone-600 hover:bg-stone-50"
                  >
                    {teacherSearch.trim() ? `Use "${teacherSearch.trim()}" as a custom name` : 'Use a custom name'}
                  </button>
                </div>
              )}
            </div>
          </label>
          <label className="space-y-1.5 text-sm font-medium text-stone-700">
            Super Admin login email
            <input
              required
              type="email"
              value={form.email}
              onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))}
              className="w-full rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
            {emailMatchesTeacher && (
              <span className="block text-xs font-normal text-rose-700">
                Use a different email to keep the teacher login separate.
              </span>
            )}
          </label>
          <label className="space-y-1.5 text-sm font-medium text-stone-700">
            Department
            <input
              maxLength={60}
              value={form.department}
              onChange={(event) => setForm((current) => ({ ...current, department: event.target.value }))}
              className="w-full rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
          </label>
          <label className="space-y-1.5 text-sm font-medium text-stone-700">
            Designation
            <input
              maxLength={80}
              value={form.designation}
              onChange={(event) => setForm((current) => ({ ...current, designation: event.target.value }))}
              className="w-full rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
          </label>
          <label className="space-y-1.5 text-sm font-medium text-stone-700">
            Starts at (Asia/Dhaka)
            <input
              required
              type="datetime-local"
              value={form.starts_at}
              onChange={(event) => setForm((current) => ({ ...current, starts_at: event.target.value }))}
              className="w-full rounded-xl border border-stone-300 px-3 py-2.5 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
          </label>
          <div className="space-y-1.5 text-sm font-medium text-stone-700">
            <div className="flex items-center justify-between">
              <label htmlFor="super-admin-access-code">
                One-time access code <span className="text-rose-500">*</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  const code = `SA-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
                  setForm((current) => ({ ...current, access_code: code }))
                }}
                className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
              >
                Generate code
              </button>
            </div>
            <input
              id="super-admin-access-code"
              type="text"
              required
              minLength={4}
              maxLength={100}
              placeholder="Enter one-time code for first login"
              value={form.access_code}
              onChange={(event) => setForm((current) => ({ ...current, access_code: event.target.value }))}
              className="w-full rounded-xl border border-stone-300 px-3 py-2.5 font-mono outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-3">
            {selectedTeacher && (
              <p className="text-xs text-stone-500">
                Teacher account stays unchanged ({selectedTeacher.email}); enter a separate Super Admin email.
              </p>
            )}
            <button
              type="button"
              onClick={resetAdminFields}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs font-semibold text-indigo-800 hover:bg-indigo-50"
            >
              <RefreshCw size={14} />
              Reset fields
            </button>
          </div>
          <div className="md:col-span-2">
            <button
              type="submit"
              disabled={saving || emailMatchesTeacher}
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-700 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-indigo-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CalendarClock size={17} />
              {saving ? 'Saving...' : 'Schedule appointment'}
            </button>
          </div>
        </form>
      </section>

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-display text-xl font-bold text-stone-900">Appointment timeline</h3>
            <p className="mt-1 text-sm text-stone-600">
              Set the end date here when an admin resigns. After that time, their account is disabled and existing sessions are rejected.
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="relative">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" />
              <input
                type="search"
                placeholder="Search name or email"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="w-full rounded-xl border border-stone-300 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-500 sm:w-64"
              />
            </label>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Filter appointments by status"
              className="rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-sm text-stone-700 outline-none focus:border-indigo-500"
            >
              <option value="all">All appointments</option>
              <option value="current">Current</option>
              <option value="upcoming">Upcoming</option>
              <option value="expired">Expired</option>
            </select>
          </div>
        </div>

        {loading ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-500">Loading appointments...</div>
        ) : visibleTenures.length === 0 ? (
          <div className="rounded-2xl border border-stone-200 bg-white p-6 text-sm text-stone-500">No matching appointments found.</div>
        ) : (
          visibleTenures.map((tenure) => (
            <article key={tenure.id} className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-bold text-stone-900">{tenure.name}</h4>
                    <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold capitalize ${STATUS_STYLES[tenure.status] || STATUS_STYLES.expired}`}>
                      {tenure.status}
                    </span>
                  </div>
                  <p className="mt-1 break-all text-sm text-stone-600">
                    {tenure.email}
                    {(tenure.department || tenure.designation) && (
                      <span className="text-stone-400">
                        {' · '}
                        {[tenure.designation, tenure.department].filter(Boolean).join(', ')}
                      </span>
                    )}
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                    <p><span className="font-semibold text-stone-700">From:</span> {dhakaDateTime(tenure.starts_at)}</p>
                    <p><span className="font-semibold text-stone-700">Until:</span> {dhakaDateTime(tenure.ends_at)}</p>
                    {tenure.must_set_password && tenure.setup_code && (
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                        <KeyRound size={13} className="text-amber-700" />
                        <span>One-time code:</span>
                        <code className="font-mono font-bold">{tenure.setup_code}</code>
                        <button
                          type="button"
                          onClick={() => copyCode(tenure.setup_code, `tenure-${tenure.id}`)}
                          className="ml-1 inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                          title="Copy one-time access code"
                        >
                          {copiedId === `tenure-${tenure.id}` ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                          <span>{copiedId === `tenure-${tenure.id}` ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {tenure.status !== 'expired' && (
                  <div className="flex items-center lg:justify-end">
                    <button
                      type="button"
                      onClick={() => openEditModal(tenure)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-sm font-semibold text-indigo-800 transition hover:bg-indigo-100 cursor-pointer"
                    >
                      <Pencil size={15} />
                      Edit
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))
        )}
      </section>

      {editingTenure && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4 backdrop-blur-xs overflow-y-auto">
          <div className="w-full max-w-xl rounded-3xl border border-stone-200 bg-white p-6 shadow-xl my-8">
            <div className="flex items-start justify-between border-b border-stone-100 pb-4">
              <div>
                <h3 className="font-display text-lg font-bold text-stone-900">Edit Super Admin Appointment</h3>
                <p className="mt-0.5 text-xs text-stone-500">
                  Update Super Admin details, department, designation, and appointment schedule (Asia/Dhaka).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTenure(null)}
                className="rounded-xl p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={saveEditedTenure} className="mt-4 grid gap-4 md:grid-cols-2">
              <div className="space-y-1.5 text-xs font-semibold text-stone-700">
                <label className="block">Teacher / Full name <span className="text-rose-500">*</span></label>
                <select
                  value={teachers.some((t) => t.name === editForm.name) ? editForm.name : '__custom__'}
                  onChange={(e) => {
                    const val = e.target.value
                    if (val === '__custom__') {
                      setEditForm((prev) => ({ ...prev, name: '' }))
                    } else {
                      const found = teachers.find((t) => t.name === val)
                      setEditForm((prev) => ({
                        ...prev,
                        name: found?.name || val,
                        department: found?.department || prev.department,
                        designation: found?.designation || prev.designation,
                      }))
                    }
                  }}
                  className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm font-normal text-stone-900 outline-none focus:border-indigo-500"
                >
                  <option value="__custom__">-- Custom / Type Name --</option>
                  {teachers.map((t) => (
                    <option key={`edit-sa-t-${t.id}`} value={t.name}>
                      {t.name}{t.department ? ` (${t.department}${t.designation ? ` · ${t.designation}` : ''})` : ''}
                    </option>
                  ))}
                </select>
                {!teachers.some((t) => t.name === editForm.name) && (
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    placeholder="Type full name..."
                    value={editForm.name}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, name: e.target.value }))}
                    className="mt-1.5 w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-normal text-stone-900 outline-none focus:border-indigo-500"
                  />
                )}
              </div>

              <label className="space-y-1.5 text-xs font-semibold text-stone-700">
                <span>Super Admin login email <span className="text-rose-500">*</span></span>
                <input
                  type="email"
                  required
                  value={editForm.email}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, email: e.target.value }))}
                  className="block w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-normal text-stone-900 outline-none focus:border-indigo-500"
                />
              </label>

              <label className="space-y-1.5 text-xs font-semibold text-stone-700">
                Department
                <input
                  type="text"
                  maxLength={60}
                  value={editForm.department}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, department: e.target.value }))}
                  placeholder="e.g. CSE"
                  className="block w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-normal text-stone-900 outline-none focus:border-indigo-500"
                />
              </label>

              <label className="space-y-1.5 text-xs font-semibold text-stone-700">
                Designation
                <input
                  type="text"
                  maxLength={80}
                  value={editForm.designation}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, designation: e.target.value }))}
                  placeholder="e.g. Professor"
                  className="block w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-normal text-stone-900 outline-none focus:border-indigo-500"
                />
              </label>

              <label className="space-y-1.5 text-xs font-semibold text-stone-700">
                <span>Starts at (Asia/Dhaka) <span className="text-rose-500">*</span></span>
                <input
                  type="datetime-local"
                  required
                  value={editForm.starts_at}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, starts_at: e.target.value }))}
                  className="block w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-normal text-stone-900 outline-none focus:border-indigo-500"
                />
              </label>

              <div className="space-y-1.5 text-xs font-semibold text-stone-700">
                <div className="flex items-center justify-between">
                  <label>Ends at (Asia/Dhaka)</label>
                  {editForm.ends_at && (
                    <button
                      type="button"
                      onClick={() => setEditForm((prev) => ({ ...prev, ends_at: '' }))}
                      className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                    >
                      Clear end date
                    </button>
                  )}
                </div>
                <input
                  type="datetime-local"
                  value={editForm.ends_at}
                  onChange={(e) => setEditForm((prev) => ({ ...prev, ends_at: e.target.value }))}
                  className="block w-full rounded-xl border border-stone-300 px-3 py-2 text-sm font-normal text-stone-900 outline-none focus:border-indigo-500"
                />
              </div>

              <div className="md:col-span-2 flex items-center justify-end gap-2 border-t border-stone-100 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingTenure(null)}
                  className="rounded-xl border border-stone-200 bg-white px-4 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-700 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-800 disabled:opacity-50 cursor-pointer"
                >
                  <ShieldCheck size={16} />
                  {saving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
