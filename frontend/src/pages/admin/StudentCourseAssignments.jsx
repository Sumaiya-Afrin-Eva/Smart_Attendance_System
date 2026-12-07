import { useEffect, useMemo, useState } from 'react'
import { Check, UploadCloud, Users, X } from 'lucide-react'
import api, { errorMessage } from '../../lib/api'

export default function StudentCourseAssignments() {
  const [courses, setCourses] = useState([])
  const [sessions, setSessions] = useState([])
  const [semesters, setSemesters] = useState([])
  const [selectedSession, setSelectedSession] = useState('')
  const [selectedSemester, setSelectedSemester] = useState('')
  const [selectedCourseId, setSelectedCourseId] = useState('')
  const [studentRolls, setStudentRolls] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [assignmentFile, setAssignmentFile] = useState(null)
  const [uploading, setUploading] = useState(false)

  useEffect(() => {
    async function loadData() {
      try {
        const [{ data: metaData }, { data: coursesData }] = await Promise.all([
          api.get('/meta'),
          api.get('/admin/courses'),
        ])
        setCourses(coursesData)

        // Real academic sessions (2022-2023, 2023-2024, etc.), excluding 'Default'
        const metaSessions = (metaData?.sessions ?? []).filter((s) => s && s !== 'Default')
        const courseSessions = (coursesData ?? [])
          .map((c) => c.session)
          .filter((s) => s && s !== 'Default' && /^\d{4}-\d{4}$/.test(s))
        const combinedSessions = [...new Set([...metaSessions, ...courseSessions])].sort()
        setSessions(combinedSessions.length ? combinedSessions : ['2022-2023', '2023-2024', '2024-2025', '2025-2026', '2026-2027'])

        const metaSemesters = metaData?.semesters?.length
          ? metaData.semesters
          : ['1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '4-1', '4-2']
        setSemesters(metaSemesters)
      } catch (error) {
        setNotice(errorMessage(error, 'Could not load courses or academic sessions.'))
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [])

  const filteredCourses = useMemo(
    () => courses.filter((course) => (
      course.semester === selectedSemester &&
      (!course.session || course.session === 'Default' || course.session === selectedSession)
    )),
    [courses, selectedSession, selectedSemester],
  )
  const selectedCourse = filteredCourses.find((course) => String(course.id) === selectedCourseId)

  useEffect(() => {
    if (filteredCourses.length && !filteredCourses.some((course) => String(course.id) === selectedCourseId)) {
      setSelectedCourseId(String(filteredCourses[0].id))
    }
  }, [filteredCourses, selectedCourseId])

  const handleAddStudents = async (event) => {
    event.preventDefault()
    if (!selectedCourse || !studentRolls.trim()) return
    setSaving(true)
    setNotice('')
    try {
      const { data } = await api.put(`/admin/courses/${selectedCourse.id}/students`, {
        semester: selectedCourse.semester,
        roll_input: studentRolls,
      })
      setStudentRolls('')
      setNotice(data.added
        ? `${data.added} student(s) added to ${selectedCourse.code}.`
        : `All entered students are already assigned to ${selectedCourse.code}.`)
    } catch (error) {
      setNotice(errorMessage(error, 'Student assignments could not be saved.'))
    } finally {
      setSaving(false)
    }

  }

  const handleBulkAssignment = async (event) => {
    event.preventDefault()
    if (!assignmentFile) return
    setUploading(true)
    setNotice('')
    try {
      const formData = new FormData()
      formData.append('file', assignmentFile)
      const { data } = await api.post('/admin/course-assignments/bulk-upload', formData, {
        params: { selected_session: selectedSession, selected_semester: selectedSemester },
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setAssignmentFile(null)
      const assigned = data.results.filter((item) => item.status === 'assigned')
      const skipped = data.results.filter((item) => item.status === 'skipped')
      setNotice(`${data.added} new assignment(s) saved across ${assigned.length} course row(s). ${skipped.length} row(s) skipped.`)
    } catch (error) {
      setNotice(errorMessage(error, 'Course assignment spreadsheet could not be imported.'))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="space-y-5">
      <header className="flex items-center gap-3.5">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-sky-100 bg-sky-50 text-sky-700">
          <Users size={20} />
        </div>
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight text-stone-900">Assign students to a course</h2>
          <p className="mt-0.5 text-sm text-stone-500">Choose an academic period, then add students individually or import a file.</p>
        </div>
      </header>

      {notice && (
        <div role="status" className="rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-700 shadow-2xs">
          {notice}
        </div>
      )}

      <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs sm:p-6">
        <div className="mb-5">
          <h3 className="font-display text-base font-semibold text-stone-900">Academic period</h3>
          <p className="mt-0.5 text-sm text-stone-500">Select the session and semester for these assignments.</p>
        </div>

        {loading ? (
          <p className="text-sm text-stone-500">Loading courses...</p>
        ) : courses.length === 0 ? (
          <p className="text-sm text-stone-600">No active courses.</p>
        ) : (
          <>
            <div className="grid gap-4 rounded-xl bg-stone-50/80 p-4 sm:grid-cols-2 sm:p-5">
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">Session</span>
                <select
                  value={selectedSession}
                  onChange={(event) => {
                    setSelectedSession(event.target.value)
                    setSelectedSemester('')
                    setSelectedCourseId('')
                    setStudentRolls('')
                  }}
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 outline-none transition-colors focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
                >
                  <option value="">Select session</option>
                  {sessions.map((session) => <option key={session} value={session}>{session}</option>)}
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">Semester</span>
                <select
                  value={selectedSemester}
                  onChange={(event) => {
                    setSelectedSemester(event.target.value)
                    setSelectedCourseId('')
                    setStudentRolls('')
                  }}
                  disabled={!selectedSession}
                  className="w-full rounded-xl border border-stone-200 bg-white px-3 py-2.5 outline-none transition-colors focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <option value="">Select semester</option>
                  {semesters.map((semester) => <option key={semester} value={semester}>{semester}</option>)}
                </select>
              </label>
            </div>

            {!selectedSession || !selectedSemester ? (
              <p className="mt-5 rounded-lg border border-dashed border-stone-200 px-4 py-3 text-sm text-stone-500">
                Select a session and semester to view their course offerings.
              </p>
            ) : filteredCourses.length === 0 ? (
              <p className="mt-5 rounded-lg border border-dashed border-stone-200 px-4 py-3 text-sm text-stone-600">
                No active courses for this session and semester.
              </p>
            ) : (
              <>
                <form onSubmit={handleAddStudents} className="mt-5 rounded-xl border border-stone-200 p-4 sm:p-5">
                  <div className="mb-4">
                    <h3 className="font-display text-base font-semibold text-stone-900">Add students manually</h3>
                    <p className="mt-0.5 text-sm text-stone-500">Enter one roll number or a consecutive roll range.</p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">Active course</span>
                      <select
                        value={selectedCourseId}
                        onChange={(event) => {
                          setStudentRolls('')
                          setSelectedCourseId(event.target.value)
                        }}
                        className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none transition-colors focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
                      >
                        {filteredCourses.map((course) => (
                          <option key={course.id} value={course.id}>
                            {course.code} — {course.title} ({course.department} {course.semester})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold uppercase tracking-[0.16em] text-stone-500">Student roll or range</span>
                      <input
                        value={studentRolls}
                        onChange={(event) => setStudentRolls(event.target.value)}
                        placeholder="2207001 or 2207001-2207023"
                        className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 font-mono text-sm outline-none transition-colors focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
                      />
                    </label>
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button
                      type="submit"
                      disabled={saving || !studentRolls.trim()}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Check size={16} /> {saving ? 'Adding...' : 'Add student(s) to course'}
                    </button>
                  </div>
                </form>

                <section className="mt-5 rounded-xl border border-dashed border-stone-300 bg-stone-50/50 p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <div className="mt-0.5 rounded-lg bg-emerald-50 p-2 text-emerald-700">
                      <UploadCloud size={18} />
                    </div>
                    <div>
                      <h3 className="font-display text-base font-semibold text-stone-900">Bulk assignment</h3>
                      <p className="mt-0.5 text-sm text-stone-500">Import an Excel or CSV file to assign multiple students.</p>
                    </div>
                  </div>
                  <form onSubmit={handleBulkAssignment} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
                    <label className="relative flex min-h-12 flex-1 cursor-pointer items-center gap-2 rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm text-stone-600 transition-colors hover:border-emerald-300">
                      <UploadCloud size={17} className="shrink-0 text-emerald-700" />
                      <span className="truncate">{assignmentFile?.name || 'Choose .xlsx or .csv file'}</span>
                      <input type="file" accept=".xlsx,.csv" onChange={(event) => setAssignmentFile(event.target.files?.[0] ?? null)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                      {assignmentFile && <button type="button" onClick={() => setAssignmentFile(null)} className="relative z-10 ml-auto text-stone-400 hover:text-stone-700" aria-label="Remove assignment file"><X size={15} /></button>}
                    </label>
                    <button
                      type="submit"
                      disabled={uploading || !assignmentFile || !selectedSession || !selectedSemester}
                      className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-sky-700 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-sky-600 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <UploadCloud size={16} /> {uploading ? 'Assigning...' : 'Auto-assign students'}
                    </button>
                  </form>
                </section>
              </>
            )}
          </>
        )}
      </section>
    </div>
  )
}
