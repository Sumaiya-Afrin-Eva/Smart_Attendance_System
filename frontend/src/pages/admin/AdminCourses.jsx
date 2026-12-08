import { useEffect, useMemo, useState, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  BookOpen,
  CalendarRange,
  Filter,
  GraduationCap,
  MapPin,
  Plus,
  RotateCcw,
  Search,
  Users,
  Clock3,
  X,
  UploadCloud,
  UserMinus,
  UserCheck,
  ChevronDown,
} from 'lucide-react'
import api, { errorMessage, getScopedDept } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'

const semesterOptions = ['1-1', '1-2', '2-1', '2-2', '3-1', '3-2', '4-1', '4-2']

const emptyCourseForm = {
  code: '',
  title: '',
  department: 'CSE',
  semester: '1-1',
  course_type: 'Theory',
  credit: '3',
  session: '',
}

function UnassignDropdown({ course, onUnassign, onClose, className = '' }) {
  const ref = useRef(null)

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (ref.current && !ref.current.contains(e.target)) {
        onClose()
      }
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', handleOutsideClick)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  const assignedTeachers = useMemo(() => {
    if (course.assignments && course.assignments.length > 0) {
      const map = new Map()
      for (const a of course.assignments) {
        const name = a.teacherName
        const id = a.teacherId
        if (name && !map.has(id || name)) {
          map.set(id || name, { id, name })
        }
      }
      if (map.size > 0) return Array.from(map.values())
    }
    if (course.teacher_name) {
      return course.teacher_name.split(',').map((name, i) => ({
        id: course.teacher_id && i === 0 ? String(course.teacher_id) : null,
        name: name.trim(),
      })).filter(t => t.name)
    }
    return []
  }, [course])

  const count = assignedTeachers.length

  return (
    <div
      ref={ref}
      className={`absolute z-30 min-w-[260px] max-w-[340px] rounded-2xl border border-stone-200 bg-white p-2 shadow-xl animate-in fade-in zoom-in-95 duration-100 ${className}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="px-3 py-2 border-b border-stone-100">
        <p className="text-[10px] font-bold uppercase tracking-wider text-stone-400">Unassign Teacher</p>
        <p className="text-xs font-semibold text-stone-800 truncate">{course.code} - {course.title}</p>
      </div>

      <div className="py-1 space-y-0.5">
        {assignedTeachers.map((teacher, idx) => (
          <button
            key={teacher.id || idx}
            type="button"
            onClick={() => onUnassign(course.id, course.code, teacher.id, teacher.name)}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-stone-700 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer group"
          >
            <UserMinus size={14} className="shrink-0 text-stone-400 group-hover:text-rose-600 transition-colors" />
            <span className="truncate">Unassign <span className="font-semibold text-stone-900 group-hover:text-rose-700">{teacher.name}</span></span>
          </button>
        ))}

        {count > 1 && (
          <>
            <div className="my-1 border-t border-stone-100" />
            <button
              type="button"
              onClick={() => onUnassign(course.id, course.code, null, null)}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-bold text-rose-700 hover:bg-rose-100/80 transition-colors cursor-pointer"
            >
              <Users size={14} className="shrink-0 text-rose-600" />
              <span>Unassign all teachers</span>
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export default function AdminCourses() {
  const { user } = useAuth()
  const location = useLocation()
  const unassignSectionRef = useRef(null)
  const scopedDept = getScopedDept(user)
  const [openUnassignMenu, setOpenUnassignMenu] = useState(null)
  const [meta, setMeta] = useState({ departments: [], semesters: [] })
  const [courses, setCourses] = useState([])
  const [teachers, setTeachers] = useState([])
  const [search, setSearch] = useState('')
  const [form, setForm] = useState({ ...emptyCourseForm, department: scopedDept || 'CSE' })
  const [studentFilter, setStudentFilter] = useState({ department: scopedDept || 'CSE', semester: '3-2', section: '', q: '' })
  const [selectedCourseId, setSelectedCourseId] = useState('')
  const [selectedStudentIds, setSelectedStudentIds] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [recentlyAddedCourses, setRecentlyAddedCourses] = useState([])
  
  // Bulk Upload state
  const [entryMode, setEntryMode] = useState('manual') // 'manual' | 'bulk'
  const [uploadFile, setUploadFile] = useState(null)
  const [uploading, setUploading] = useState(false)

  const summary = useMemo(() => [
    { label: 'Total courses', value: String(courses.length), tone: 'emerald' },
    { label: 'Teachers', value: String(teachers.length), tone: 'sky' },
    { label: 'Departments', value: String(new Set(courses.map((course) => course.department)).size), tone: 'amber' },
    { label: 'Semesters', value: String(new Set(courses.map((course) => course.semester)).size), tone: 'violet' },
  ], [courses, teachers])

  const filteredCourses = useMemo(() => {
    const query = search.trim().toLowerCase()
    if (!query) return courses
    return courses.filter((course) => {
      const haystack = `${course.code} ${course.title} ${course.teacher_name ?? ''}`.toLowerCase()
      return haystack.includes(query)
    })
  }, [courses, search])

  useEffect(() => {
    async function loadMetaAndCourses() {
      try {
        const [{ data: metaData }, { data: courseData }, { data: teacherData }] = await Promise.all([
          api.get('/meta'),
          api.get('/admin/courses'),
          api.get('/admin/teachers').catch(() => ({ data: [] })),
        ])
        setMeta(metaData)
        setCourses(courseData)
        setTeachers(teacherData || [])
      } catch (error) {
        setNotice(errorMessage(error, 'Failed to load course data.'))
      } finally {
        setLoading(false)
      }
    }
    loadMetaAndCourses()
  }, [])

  useEffect(() => {
    if (notice) {
      const timer = setTimeout(() => {
        setNotice('')
      }, 3000)
      return () => clearTimeout(timer)
    }
  }, [notice])

  useEffect(() => {
    if (loading || location.hash !== '#unassign-teachers') return
    const rafId = requestAnimationFrame(() => {
      unassignSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
    return () => cancelAnimationFrame(rafId)
  }, [loading, location.hash])


  const handleSubmit = async (event) => {
    event.preventDefault()
    setSaving(true)
    setNotice('')
    try {
      const payload = {
        ...form,
        credit: Number(form.credit),
      }
      const { data } = await api.post('/admin/courses', payload)
      setCourses((current) => [data, ...current])
      setRecentlyAddedCourses((prev) => [data, ...prev])
      setForm(emptyCourseForm)
      setNotice(`Course ${data.code} saved to the database.`)
    } catch (error) {
      setNotice(errorMessage(error, 'Course could not be saved.'))
      setForm(emptyCourseForm)
    } finally {
      setSaving(false)
    }
  }

  const handleBulkUpload = async (e) => {
    e.preventDefault()
    if (!uploadFile) return
    setUploading(true)
    setNotice('')
    
    try {
      const formData = new FormData()
      formData.append('file', uploadFile)
      
      const { data } = await api.post('/admin/courses/bulk-upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      })
      
      setNotice(`Successfully added ${data.added} courses. Skipped ${data.skipped} items (duplicates or errors).`)
      setUploadFile(null)
      // Re-fetch courses to get the newly added ones
      const { data: newCourses } = await api.get('/admin/courses')
      setCourses(newCourses)
    } catch (error) {
      setNotice(errorMessage(error, 'Bulk upload failed.'))
    } finally {
      setUploading(false)
    }
  }

  const handleToggleCourseStatus = async (courseId, currentStatus) => {
    setNotice('')
    try {
      const newStatus = currentStatus === 'Inactive' ? 'Active' : 'Inactive'
      const { data } = await api.patch(`/admin/courses/${courseId}/status`, { status: newStatus })
      setCourses(courses.map(c => String(c.id) === String(courseId) ? { ...c, status: data.status } : c))
      setNotice(`Course ${data.code} marked as ${data.status}.`)
    } catch (error) {
      setNotice(errorMessage(error, 'Failed to update course status.'))
    }
  }

  const handleRemoveCourse = async (id, code) => {
    if (!window.confirm(`Are you sure you want to permanently delete ${code}? This will remove all enrollments and class sessions associated with it.`)) return
    setNotice('')
    try {
      await api.delete(`/admin/courses/${id}`)
      setCourses((current) => current.filter((course) => String(course.id) !== String(id)))
      setNotice(`Course ${code} permanently deleted.`)
    } catch (error) {
      setNotice(errorMessage(error, 'Course deletion failed.'))
    }
  }

  const handleUnassignTeacher = async (id, code, teacherId = null, teacherName = null) => {
    const confirmMsg = teacherName
      ? `Are you sure you want to unassign ${teacherName} from ${code}?`
      : `Are you sure you want to unassign all teachers from ${code}?`
    if (!window.confirm(confirmMsg)) return

    setOpenUnassignMenu(null)
    setNotice('')
    try {
      const payload = {}
      if (teacherId) payload.teacher_id = Number(teacherId)
      if (teacherName) payload.teacher_name = teacherName
      const { data } = await api.patch(`/admin/courses/${id}/unassign`, payload)
      setCourses((current) => current.map((course) => String(course.id) === String(id) ? data : course))
      setNotice(
        teacherName
          ? `${teacherName} unassigned from ${code}.`
          : `Teacher(s) unassigned from ${code}.`
      )
    } catch (error) {
      setNotice(errorMessage(error, 'Failed to unassign teacher.'))
    }
  }

  const handleDeleteAllCourses = async () => {
    if (!window.confirm(`Are you sure you want to permanently delete all courses? This will remove all enrollments and class sessions associated with them.`)) return
    setNotice('')
    try {
      await api.delete(`/admin/courses/all`)
      setCourses([])
      setNotice(`All courses permanently deleted.`)
    } catch (error) {
      setNotice(errorMessage(error, 'Course deletion failed.'))
    }
  }

  const toneClass = {
    emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
    sky: 'bg-sky-50 text-sky-700 ring-sky-200',
    amber: 'bg-amber-50 text-amber-700 ring-amber-200',
    violet: 'bg-violet-50 text-violet-700 ring-violet-200',
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-[#f4f3f1] p-5 shadow-2xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-stone-500">Academic control</p>
            <h2 className="mt-2 font-display text-3xl font-bold text-stone-900">Course management</h2>
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {summary.map(({ label, value, tone }) => (
          <div key={label} className="rounded-2xl border border-stone-200 bg-white p-4 shadow-2xs">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm text-stone-500">{label}</p>
                <p className="mt-3 text-3xl font-bold text-stone-900">{value}</p>
              </div>
              <div className={`flex h-11 w-11 items-center justify-center rounded-xl ring-1 ${toneClass[tone]}`}>
                <BookOpen size={18} />
              </div>
            </div>
          </div>
        ))}
      </section>

      <section className="grid gap-6">
        <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
          <div className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-stone-100 pb-4">
            <h3 className="font-display text-2xl font-bold text-stone-900">Add new course</h3>
            <div className="flex bg-stone-100 p-1 rounded-xl">
              <button onClick={() => setEntryMode('manual')} className={`px-4 py-1.5 text-sm font-semibold rounded-lg transition-colors ${entryMode === 'manual' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-700'}`}>Manual Entry</button>
              <button onClick={() => setEntryMode('bulk')} className={`px-4 py-1.5 text-sm font-semibold rounded-lg transition-colors ${entryMode === 'bulk' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500 hover:text-stone-700'}`}>Excel / CSV Import</button>
            </div>
          </div>

          {entryMode === 'manual' ? (
            <form className="grid gap-4 md:grid-cols-2" onSubmit={handleSubmit}>
            <label className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Course code</span>
              <input value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value })} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400" placeholder="CSE 3101" required />
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Credit</span>
              <input value={form.credit} type="number" min="0.5" max="6.0" step="0.5" onChange={(event) => setForm({ ...form, credit: event.target.value })} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400" required />
            </label>
            <label className="space-y-1.5 md:col-span-2">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Course title</span>
              <input value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400" placeholder="Operating Systems" required />
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Department</span>
              {scopedDept ? (
                <div className="w-full rounded-xl border border-stone-200 bg-stone-100 px-3 py-2.5 text-stone-700 font-semibold cursor-not-allowed">
                  {scopedDept}
                </div>
              ) : (
                <select value={form.department} onChange={(event) => setForm({ ...form, department: event.target.value })} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400">
                  {meta.departments.map((department) => <option key={department} value={department}>{department}</option>)}
                </select>
              )}
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Semester</span>
              <select value={form.semester} onChange={(event) => setForm({ ...form, semester: event.target.value })} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400">
                {(meta.semesters.length ? meta.semesters : semesterOptions).map((semester) => (
                  <option key={semester} value={semester}>{semester}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Type</span>
              <select value={form.course_type} onChange={(event) => setForm({ ...form, course_type: event.target.value })} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400">
                <option value="Theory">Theory</option>
                <option value="Lab">Lab</option>
              </select>
            </label>
            <label className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Starting session (Optional)</span>
              <input value={form.session} onChange={(event) => setForm({ ...form, session: event.target.value })} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400" placeholder="e.g. 2025-2026" />
            </label>
            <div className="md:col-span-2 flex gap-3 justify-end">
              <button type="button" onClick={() => setForm(emptyCourseForm)} className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-50">
                <RotateCcw size={16} /> Clear form
              </button>
              <button type="submit" disabled={saving} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-70">
                <Plus size={16} />
                {saving ? 'Saving...' : 'Save course'}
              </button>
            </div>
          </form>
          ) : (
          <form onSubmit={handleBulkUpload} className="py-4">
            <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-stone-300 bg-stone-50 p-8 text-center hover:bg-stone-100 transition-colors cursor-pointer relative">
              <UploadCloud size={40} className="mb-3 text-stone-400" />
              <p className="text-sm font-semibold text-stone-700 mb-1">Upload a course spreadsheet</p>
              <p className="text-xs text-stone-500 mb-4">Use .xlsx or .csv with Code, Title, Department, Semester, Type, Credit, and optional Session columns</p>
              
              <input type="file" onChange={(e) => setUploadFile(e.target.files[0])} accept=".xlsx,.csv,.pdf,.png,.jpg,.jpeg,.pptx" className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" required />
              
              {uploadFile && (
                <div className="bg-white px-4 py-2 rounded-lg shadow-sm border border-stone-200 inline-flex items-center gap-2">
                  <span className="text-sm font-medium text-emerald-700 truncate max-w-[200px]">{uploadFile.name}</span>
                  <X size={14} className="text-stone-400 hover:text-stone-600 z-10 cursor-pointer" onClick={(e) => { e.preventDefault(); setUploadFile(null); }} />
                </div>
              )}
            </div>
            
            <div className="mt-5 flex justify-end">
              <button type="submit" disabled={uploading || !uploadFile} className="inline-flex items-center justify-center gap-2 rounded-xl bg-purple-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-purple-700 disabled:cursor-not-allowed disabled:opacity-70">
                {uploading ? (
                  <>
                    <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-white"></div>
                    Importing courses...
                  </>
                ) : (
                  <>
                    <UploadCloud size={16} /> Import courses
                  </>
                )}
              </button>
            </div>
          </form>
          )}

          {recentlyAddedCourses.length > 0 && entryMode === 'manual' && (
            <div className="mt-8 border-t border-stone-200 pt-6">
              <h4 className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-stone-500">Recently Added</h4>
              <ul className="space-y-2">
                {recentlyAddedCourses.map((rc, i) => {
                  const [y, t] = rc.semester.split('-')
                  return (
                    <li key={i} className="flex items-center justify-between rounded-xl bg-emerald-50 px-4 py-3 border border-emerald-100">
                      <Link to={`/admin/assignments?courseId=${rc.id}&dept=${rc.department}&year=${y}&term=${t}&session=${rc.session}`} className="text-sm font-semibold text-blue-600 underline hover:text-blue-800 transition-colors">
                        Assign teacher to {rc.code} - {rc.title}
                      </Link>
                      <button type="button" onClick={() => setRecentlyAddedCourses(prev => prev.filter((_, idx) => idx !== i))} className="text-emerald-600 hover:text-emerald-900 transition-colors" title="Remove from list">
                        <X size={18} />
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      </section>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 shadow-sm">{notice}</div>
      )}

      {/* Course Directory / Course List */}

      <section id="unassign-teachers" ref={unassignSectionRef} className="scroll-mt-6 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 text-stone-600">
            <Search size={16} />
            <input value={search} onChange={(event) => setSearch(event.target.value)} type="text" placeholder="Search course code, title or teacher..." className="w-full bg-transparent text-sm text-stone-700 outline-none placeholder:text-stone-400" />
          </div>

          <div className="flex flex-wrap gap-2 items-center justify-between w-full lg:w-auto">
            <div className="flex flex-wrap gap-2">
              <button type="button" className="inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100">
                <Filter size={15} /> Department
              </button>
              <button type="button" className="inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-50 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-100">
                <CalendarRange size={15} /> Semester
              </button>
            </div>
            <button 
              onClick={handleDeleteAllCourses} 
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700 active:scale-95"
            >
              <X size={16} /> Delete All
            </button>
          </div>
        </div>

        <div className="mt-5 space-y-4">
          {loading ? (
            <div className="rounded-2xl border border-stone-200 bg-stone-50 p-8 text-center text-sm text-stone-500">Loading courses...</div>
          ) : filteredCourses.length === 0 ? (
            <div className="rounded-2xl border border-stone-200 bg-stone-50 p-8 text-center text-sm text-stone-500">No courses matched your search.</div>
          ) : (
            filteredCourses.map((course) => (
              <div key={course.id} className="rounded-2xl border border-stone-200 bg-[#fcfbfa] p-4 shadow-2xs">
                <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-700">{course.code}</p>
                    <h3 className="mt-2 font-display text-2xl font-bold text-stone-900">{course.title}</h3>
                    <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium">
                      <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-700 ring-1 ring-emerald-200">{course.semester}</span>
                      <span className="rounded-full bg-sky-50 px-2.5 py-1 text-sky-700 ring-1 ring-sky-200">{course.type}</span>
                      <span className="rounded-full bg-amber-50 px-2.5 py-1 text-amber-700 ring-1 ring-amber-200">{course.department}</span>
                      {course.assigned_by && (
                        <span className="rounded-full bg-indigo-50 px-2.5 py-1 text-indigo-700 ring-1 ring-indigo-200">
                          Added by: {course.assigned_by}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 self-start xl:self-center">
                    <button type="button" onClick={() => handleToggleCourseStatus(course.id, course.status)} className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 transition-colors cursor-pointer ${course.status === 'Inactive' ? 'bg-rose-50 text-rose-700 ring-rose-200 hover:bg-rose-100' : 'bg-emerald-50 text-emerald-700 ring-emerald-200 hover:bg-emerald-100'}`}>
                      {course.status || 'Active'}
                    </button>
                  </div>
                </div>

                <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-stone-500">
                        <GraduationCap size={15} /> 
                        <span className="text-[11px] font-semibold uppercase tracking-[0.18em]">Teacher</span>
                      </div>
                      {course.teacher_name && (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setOpenUnassignMenu(openUnassignMenu === `top-${course.id}` ? null : `top-${course.id}`)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-800 hover:underline cursor-pointer transition-colors"
                            title={`Unassign teacher(s) from ${course.code}`}
                          >
                            Unassign <ChevronDown size={12} />
                          </button>
                          {openUnassignMenu === `top-${course.id}` && (
                            <UnassignDropdown
                              course={course}
                              onUnassign={handleUnassignTeacher}
                              onClose={() => setOpenUnassignMenu(null)}
                              className="right-0 top-full mt-1.5"
                            />
                          )}
                        </div>
                      )}
                    </div>
                    <p className="mt-2 text-sm font-semibold text-stone-900 break-words">
                      {course.teacher_name || <span className="text-stone-400 font-normal italic">Unassigned</span>}
                    </p>
                    {course.teacher_name && course.teacher_assigned_by && (
                      <p className="mt-1 text-[11px] font-medium text-indigo-700">
                        Assigned by: {course.teacher_assigned_by}
                      </p>
                    )}
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                    <div className="flex items-center gap-2 text-stone-500"><Users size={15} /> <span className="text-[11px] font-semibold uppercase tracking-[0.18em]">Credits</span></div>
                    <p className="mt-2 text-sm font-semibold text-stone-900">{course.credit} credits</p>
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                    <div className="flex items-center gap-2 text-stone-500"><CalendarRange size={15} /> <span className="text-[11px] font-semibold uppercase tracking-[0.18em]">Semester</span></div>
                    <p className="mt-2 text-sm font-semibold text-stone-900">{course.semester}</p>
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                    <div className="flex items-center gap-2 text-stone-500"><MapPin size={15} /> <span className="text-[11px] font-semibold uppercase tracking-[0.18em]">Department</span></div>
                    <p className="mt-2 text-sm font-semibold text-stone-900">{course.department}</p>
                  </div>
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-3">
                    <div className="flex items-center gap-2 text-stone-500"><Clock3 size={15} /> <span className="text-[11px] font-semibold uppercase tracking-[0.18em]">Type</span></div>
                    <p className="mt-2 text-sm font-semibold text-stone-900">{course.type}</p>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">

                  {course.teacher_name ? (
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setOpenUnassignMenu(openUnassignMenu === `bottom-${course.id}` ? null : `bottom-${course.id}`)}
                        className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer transition-colors"
                        title={`Unassign teacher(s) from ${course.code}`}
                      >
                        <UserMinus size={14} /> Unassign Teacher <ChevronDown size={14} />
                      </button>
                      {openUnassignMenu === `bottom-${course.id}` && (
                        <UnassignDropdown
                          course={course}
                          onUnassign={handleUnassignTeacher}
                          onClose={() => setOpenUnassignMenu(null)}
                          className="left-0 top-full mt-1.5"
                        />
                      )}
                    </div>
                  ) : (
                    <Link
                      to={`/admin/assignments?courseId=${course.id}&dept=${course.department}&year=${course.semester?.split('-')[0] || '1'}&term=${course.semester?.split('-')[1] || '1'}&session=${course.session || '2025-2026'}`}
                      className="inline-flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 cursor-pointer transition-colors"
                      title="Assign teacher to this course"
                    >
                      <UserCheck size={14} /> Assign Teacher
                    </Link>
                  )}
                  <button type="button" onClick={() => handleRemoveCourse(course.id, course.code)} className="inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-stone-100 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-200 cursor-pointer transition-colors">
                    <X size={14} /> Remove
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  )
}
