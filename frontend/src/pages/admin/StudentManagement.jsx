import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  Check,
  Search,
  Smartphone,
  X,
} from 'lucide-react'
import api, { errorMessage, getScopedDept } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'

const semesters = ['1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '4-1', '4-2']
const DEPARTMENTS = ['CSE', 'EEE', 'ECE', 'ME', 'CE', 'IEM', 'BME', 'MSE', 'URP', 'ARCH', 'BECM', 'LE', 'TE', 'ChE', 'MTE', 'PHY', 'CHEM', 'MATH', 'HUM']

export default function StudentManagement() {
  const { user } = useAuth()
  const scopedDept = getScopedDept(user)
  const navigate = useNavigate()
  const location = useLocation()
  const [students, setStudents] = useState([])
  const [resetRequests, setResetRequests] = useState([])
  const [decidingReqId, setDecidingReqId] = useState(null)
  const [search, setSearch] = useState('')
  const [department, setDepartment] = useState(scopedDept || 'All')
  const [semester, setSemester] = useState('All')
  const [loading, setLoading] = useState(true)
  const [resettingId, setResettingId] = useState(null)
  const [notice, setNotice] = useState(() => location.state?.notice ?? '')

  const loadAll = async () => {
    try {
      const [studentsRes, reqsRes] = await Promise.all([
        api.get('/admin/students'),
        api.get('/admin/device-reset-requests').catch(() => ({ data: [] })),
      ])
      setStudents(studentsRes.data)
      setResetRequests(Array.isArray(reqsRes.data) ? reqsRes.data : [])
    } catch (error) {
      setNotice(errorMessage(error, 'Failed to load students.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadAll()
  }, [])

  const decideResetRequest = async (req, decision) => {
    setDecidingReqId(req.id)
    setNotice('')
    try {
      await api.post(`/admin/device-reset-requests/${req.id}/decision`, { decision })
      await loadAll()
      setNotice(
        decision === 'approve'
          ? `Approved device reset request for ${req.student_name} (${req.roll}). Their phone binding has been cleared.`
          : `Rejected device reset request for ${req.student_name} (${req.roll}).`
      )
    } catch (error) {
      setNotice(errorMessage(error, 'Could not process device reset request.'))
    } finally {
      setDecidingReqId(null)
    }
  }

  const filteredStudents = useMemo(() => {
    return students.filter((student) => {
      const matchesSearch = `${student.name} ${student.roll}`.toLowerCase().includes(search.toLowerCase())
      const matchesDepartment = department === 'All' || student.department === department
      const matchesSemester = semester === 'All' || student.semester === semester
      return matchesSearch && matchesDepartment && matchesSemester
    })
  }, [students, search, department, semester])

  const editStudent = (student) => {
    if (!student.id) return
    navigate(`/admin/students/${student.id}/edit`)
  }

  const resetDevice = async (student) => {
    if (!student.id || !student.device_bound) return
    const confirmed = window.confirm(
      `Reset bound Android device for ${student.name} (${student.roll})? They will be able to bind a new phone on their next QR login.`
    )
    if (!confirmed) return
    setResettingId(student.id)
    setNotice('')
    try {
      await api.post(`/admin/students/${student.id}/reset-device`)
      const refreshed = await api.get('/admin/students')
      setStudents(refreshed.data)
      setNotice(`Bound device for ${student.name} (${student.roll}) has been reset and logged.`)
    } catch (error) {
      setNotice(errorMessage(error, 'Could not reset student device.'))
    } finally {
      setResettingId(null)
    }
  }

  const deleteStudent = async (student) => {
    const isLegacyStudent = !student.id && student.user_id
    const message = isLegacyStudent
      ? `Permanently delete ${student.name}'s legacy account, profile, enrollments, and face samples? This cannot be undone.`
      : `Remove the roster record for ${student.name}? Registered accounts will be disabled, not erased.`
    if ((!student.id && !isLegacyStudent) || !window.confirm(message)) return
    try {
      const { data } = isLegacyStudent
        ? await api.delete(`/admin/legacy-students/${student.user_id}`)
        : await api.delete(`/admin/students/${student.id}`)
      const refreshed = await api.get('/admin/students')
      setStudents(refreshed.data)
      setNotice(isLegacyStudent
        ? `${student.name}'s legacy account and associated student data were deleted.`
        : data.disabled
        ? `${student.name}'s record and account were disabled.`
        : `${student.name}'s roster record was deleted.`)
    } catch (error) {
      setNotice(errorMessage(error, 'Student record could not be removed.'))
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-[#f4f3f1] p-5 shadow-2xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-stone-500">Student records</p>
            <h2 className="mt-2 font-display text-3xl font-bold text-stone-900">Student management</h2>
          </div>
        </div>
      </section>

      {resetRequests.length > 0 && (
        <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-700">Device Security</p>
              <h3 className="mt-1 font-display text-xl font-bold text-stone-900">
                Device Reset Requests
                {resetRequests.filter((r) => r.status === 'pending').length > 0 && (
                  <span className="ml-2 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                    {resetRequests.filter((r) => r.status === 'pending').length} pending
                  </span>
                )}
              </h3>
            </div>
          </div>
          <div className="mt-4 divide-y divide-stone-100 rounded-xl border border-stone-200">
            {resetRequests.slice(0, 8).map((req) => (
              <div key={req.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-stone-900">{req.student_name}</span>
                    <span className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-stone-700">
                      {req.roll}
                    </span>
                    <span className="text-xs text-stone-500">{req.department}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold capitalize ${
                        req.status === 'pending'
                          ? 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                          : req.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                            : 'bg-rose-50 text-rose-800 ring-1 ring-rose-200'
                      }`}
                    >
                      {req.status}
                    </span>
                  </div>
                  {req.reason && (
                    <p className="mt-1 text-xs text-stone-600">Reason: {req.reason}</p>
                  )}
                </div>

                {req.status === 'pending' && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={decidingReqId === req.id}
                      onClick={() => decideResetRequest(req, 'approve')}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Check size={13} />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={decidingReqId === req.id}
                      onClick={() => decideResetRequest(req, 'reject')}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                    >
                      <X size={13} />
                      Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-400">Academic directory</p>
              <h3 className="mt-2 text-2xl font-bold text-stone-900">Students</h3>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-stone-600">
              <Search size={15} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} type="text" placeholder="Search name or roll" className="w-48 bg-transparent text-sm text-stone-700 outline-none placeholder:text-stone-400" />
            </div>
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            {scopedDept ? (
              <div className="rounded-xl border border-stone-200 bg-stone-100 px-3 py-2 text-sm text-stone-700 font-semibold">
                {scopedDept} Department
              </div>
            ) : (
              <select value={department} onChange={(event) => setDepartment(event.target.value)} className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700 outline-none">
                <option value="All">All departments</option>
                {DEPARTMENTS.map(dept => <option key={dept} value={dept}>{dept}</option>)}
              </select>
            )}
            <select value={semester} onChange={(event) => setSemester(event.target.value)} className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm text-stone-700 outline-none">
              <option value="All">All semesters</option>
              {semesters.map((term) => <option key={term} value={term}>{term}</option>)}
            </select>
          </div>

          {notice && <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{notice}</div>}

          <div className="mt-5 overflow-hidden rounded-xl border border-stone-200">
            {loading ? (
              <div className="bg-white p-6 text-sm text-stone-500">Loading students...</div>
            ) : (
            <table className="min-w-full divide-y divide-stone-200 text-left text-sm">
              <thead className="bg-stone-50 text-stone-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">Student</th>
                  <th className="px-4 py-3 font-semibold">Roll</th>
                  <th className="px-4 py-3 font-semibold">Department</th>
                  <th className="px-4 py-3 font-semibold">Semester</th>
                  <th className="px-4 py-3 font-semibold">Assigned By</th>
                  <th className="px-4 py-3 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-200 bg-white">
                {filteredStudents.map((student) => (
                  <tr key={student.id ?? `user-${student.user_id}`} className="hover:bg-stone-50/80">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-100 text-sm font-bold text-teal-800">
                          {student.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}
                        </div>
                        <div>
                          <p className="font-semibold text-stone-900">{student.name}</p>
                          <p className="text-xs text-stone-500">
                            {student.session} · {student.email}
                            {student.device_bound && (
                              <span className="ml-1.5 inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
                                <Smartphone size={10} /> Phone bound
                              </span>
                            )}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-semibold text-stone-700">{student.roll}</td>
                    <td className="px-4 py-3 text-stone-700">{student.department}</td>
                    <td className="px-4 py-3 text-stone-700">{student.semester || 'Not registered'}</td>
                    <td className="px-4 py-3">
                      <span className="inline-flex rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200/80">
                        {student.assigned_by || 'System'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-2">
                        {student.id && (
                          <>
                            <button type="button" onClick={() => editStudent(student)} className="rounded-lg border border-stone-200 bg-white px-2 py-1 text-[11px] font-semibold text-stone-700 hover:bg-stone-50 cursor-pointer">Edit</button>
                            {student.device_bound && (
                              <button
                                type="button"
                                disabled={resettingId === student.id}
                                onClick={() => resetDevice(student)}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                                title="Unbind student's registered Android phone"
                              >
                                <Smartphone size={11} />
                                {resettingId === student.id ? 'Resetting...' : 'Reset Device'}
                              </button>
                            )}
                          </>
                        )}
                        {(student.id || student.user_id) && (
                          <button type="button" onClick={() => deleteStudent(student)} className="rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-100">Delete</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
          </div>
      </section>
    </div>
  )
}
