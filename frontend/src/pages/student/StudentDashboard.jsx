import { useEffect, useState } from 'react'
import {
  BookOpen, CalendarCheck, ChevronRight, Clock, Download, Smartphone, Sparkles, X,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useDashboard, useProfile } from '../../lib/queries'
import api, { errorMessage } from '../../lib/api'
import { formatPercent } from '../../lib/format'
import { Badge, Card, EmptyState, ErrorBox, Spinner } from '../../components/ui'
import SemesterSelect from '../../components/student/SemesterSelect'

const ANDROID_APK_URL = import.meta.env.VITE_ANDROID_APK_URL || '/downloads/smart-attendance.apk'

const DEPT_NAMES = {
  CSE: 'Computer Science & Engineering',
  EEE: 'Electrical & Electronic Engineering',
  ECE: 'Electronics & Communication Engineering',
  ME: 'Mechanical Engineering',
  CE: 'Civil Engineering',
  BME: 'Biomedical Engineering',
  IEM: 'Industrial Engineering & Management',
  MSE: 'Materials Science & Engineering',
  URP: 'Urban & Regional Planning',
  ARCH: 'Architecture',
  BECM: 'Building Engineering & Construction Management',
  LE: 'Leather Engineering',
  TE: 'Textile Engineering',
  CHE: 'Chemical Engineering',
  MTE: 'Mechatronics Engineering',
}

export default function StudentDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [semester, setSemester] = useState()
  const { data, isLoading, error } = useDashboard(semester)
  const { data: profile } = useProfile()
  const [deviceInfo, setDeviceInfo] = useState(null)
  const [showResetModal, setShowResetModal] = useState(false)
  const [resetReason, setResetReason] = useState('')
  const [submittingReset, setSubmittingReset] = useState(false)
  const [deviceNotice, setDeviceNotice] = useState('')

  useEffect(() => {
    api.get('/students/me/device-reset-request')
      .then(({ data: res }) => setDeviceInfo(res))
      .catch(() => {})
  }, [])

  const submitDeviceResetRequest = async (e) => {
    e.preventDefault()
    setSubmittingReset(true)
    setDeviceNotice('')
    try {
      const { data: created } = await api.post('/students/me/device-reset-request', {
        reason: resetReason.trim() || undefined,
      })
      setDeviceInfo((prev) => ({ ...(prev || {}), device_bound: true, latest_request: created }))
      setShowResetModal(false)
      setResetReason('')
      setDeviceNotice('Device reset request sent to Student Admin for approval.')
    } catch (err) {
      setDeviceNotice(errorMessage(err, 'Could not submit device reset request.'))
    } finally {
      setSubmittingReset(false)
    }
  }

  if (isLoading) return <Spinner label="Loading attendance dashboard…" />
  if (error) return <ErrorBox>{errorMessage(error)}</ErrorBox>

  const { courses } = data
  const firstName = user.name.split(' ')[0]

  const deptCode = (profile?.department || data?.department || 'CSE').toUpperCase()
  const deptDisplayName = DEPT_NAMES[deptCode] || deptCode

  // Time-of-day greeting
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  return (
    <div className="space-y-7">
      {/* Botanical Forest Welcome Banner */}
      <div className="relative overflow-hidden rounded-3xl border border-emerald-900/20 bg-gradient-to-r from-[#0f3422] via-[#14422c] to-[#184d34] p-7 text-white shadow-sm lg:p-8">
        {/* Soft glowing ambient orbs */}
        <div className="pointer-events-none absolute -right-12 -top-12 h-64 w-64 rounded-full bg-emerald-400/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-12 -left-12 h-64 w-64 rounded-full bg-amber-400/10 blur-3xl" />

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-xl">
            <div className="mb-3.5 inline-flex items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-950/60 px-4 py-1.5 text-xs sm:text-sm font-semibold text-emerald-200 shadow-2xs">
              <Sparkles size={14} className="text-emerald-300" />
              <span>{deptDisplayName}</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white lg:text-4xl">
              {greeting}, {firstName} 👋
            </h2>
          </div>

          <div className="flex flex-col items-end gap-3">
            <div className="flex flex-wrap items-center justify-end gap-2">
              {deviceInfo?.latest_request?.status === 'pending' ? (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300/40 bg-amber-400/20 px-3 py-2 text-xs font-semibold text-amber-100 backdrop-blur-sm">
                  <Clock size={14} className="text-amber-200" />
                  <span>Reset Request Pending</span>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setDeviceNotice('')
                    setShowResetModal(true)
                  }}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-300/35 bg-amber-500/15 px-3.5 py-2 text-xs font-semibold text-amber-50 shadow-2xs backdrop-blur-sm transition hover:bg-amber-500/25 hover:text-white cursor-pointer"
                  title="Request admin to reset your bound Android phone"
                >
                  <Smartphone size={14} className="text-amber-200" />
                  <span>Request Device Reset</span>
                </button>
              )}
              <a
                href={ANDROID_APK_URL}
                download="SmartAttendance.apk"
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-300/30 bg-white/12 px-3.5 py-2 text-xs font-semibold text-emerald-50 shadow-2xs backdrop-blur-sm transition hover:bg-white/20 hover:text-white"
                title="Download Smart Attendance Android App"
              >
                <Download size={14} className="text-emerald-200" />
                <span>Download App</span>
              </a>
            </div>
            <SemesterSelect value={semester} onChange={setSemester} />
          </div>
        </div>
      </div>

      {deviceNotice && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900">
          <span>{deviceNotice}</span>
          <button type="button" onClick={() => setDeviceNotice('')} className="text-emerald-700 hover:text-emerald-900 cursor-pointer">
            <X size={16} />
          </button>
        </div>
      )}

      {showResetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl border border-stone-200 bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between border-b border-stone-100 pb-4">
              <div>
                <h3 className="font-display text-lg font-bold text-stone-900">Request Device Reset</h3>
                <p className="mt-0.5 text-xs text-stone-500">
                  Submit a request to your department Student Admin to unbind your current Android phone.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowResetModal(false)}
                className="rounded-xl p-1.5 text-stone-400 hover:bg-stone-100 hover:text-stone-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {!deviceInfo?.device_bound ? (
              <div className="mt-4 space-y-4">
                <p className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs text-stone-600">
                  No Android phone is currently bound to your account. You can sign in directly on your new phone and generate a QR code to bind it automatically.
                </p>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowResetModal(false)}
                    className="rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900 cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={submitDeviceResetRequest} className="mt-4 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-stone-700">
                    Reason for changing phone (optional)
                  </label>
                  <textarea
                    rows={3}
                    maxLength={300}
                    placeholder="e.g., Bought a new phone / Lost my previous device"
                    value={resetReason}
                    onChange={(e) => setResetReason(e.target.value)}
                    className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm text-stone-900 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15"
                  />
                </div>
                <div className="flex items-center justify-end gap-2 border-t border-stone-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowResetModal(false)}
                    className="rounded-xl border border-stone-200 bg-white px-4 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReset}
                    className="rounded-xl bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                  >
                    {submittingReset ? 'Submitting...' : 'Send Request to Admin'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <Card
        title="Today's class attendance"
        subtitle="Today's classes from your routine"
        icon={CalendarCheck}
      >
        {data.today?.length ? (
          <ul className="divide-y divide-[#f0eee6]">
            {data.today.map((item, idx) => (
              <li key={item.routine_id ? `${item.routine_id}-${idx}` : idx} className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
                <div>
                  <p className="font-semibold text-stone-900">{item.course_title}</p>
                  <p className="mt-1 text-xs font-medium text-stone-500">
                    {item.course_code}
                    {item.start_time && item.end_time ? ` · ${item.start_time} - ${item.end_time}` : ''}
                  </p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-bold ${
                  item.status === 'present'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-rose-100 text-rose-800'
                }`}>
                  {item.status === 'present' ? 'Present' : 'Absent'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="px-6 py-5 text-sm text-stone-500">No classes are scheduled for you today.</div>
        )}
      </Card>

      {courses.length === 0 ? (
        <Card>
          <EmptyState
            icon={BookOpen}
            title="No courses assigned for this semester"
            text="Courses assigned by your student administrator will appear here."
          />
        </Card>
      ) : (
        <>
          <Card
            title="My Assigned Courses"
            subtitle="Select a course to view its attendance history"
            icon={BookOpen}
          >
            <ul className="divide-y divide-[#f0eee6]">
              {courses.map((c, index) => (
                <li
                  key={c.id}
                  className="transition-colors hover:bg-emerald-50/40"
                >
                  <button
                    type="button"
                    onClick={() => navigate(`/student/attendance?course_id=${c.id}`)}
                    className="flex w-full items-center gap-4 px-6 py-4 text-left"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-sm font-bold text-emerald-800 ring-1 ring-emerald-200">
                      {index + 1}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-display font-bold text-stone-900">{c.code}</span>
                        <Badge tone={c.type === 'Lab' ? 'cyan' : 'slate'} className="text-xs">{c.type}</Badge>
                      </span>
                      <span className="mt-1 block truncate text-sm text-stone-600">{c.title}</span>
                    </span>
                    <span className="hidden text-right sm:block">
                      <span className="block font-mono text-sm font-bold text-stone-900">{formatPercent(c.percent)}</span>
                      <span className="text-xs text-stone-500">{c.attended}/{c.held} classes</span>
                    </span>
                    <ChevronRight size={18} className="shrink-0 text-stone-400" />
                  </button>
                </li>
              ))}
            </ul>
          </Card>

        </>
      )}
    </div>
  )
}
