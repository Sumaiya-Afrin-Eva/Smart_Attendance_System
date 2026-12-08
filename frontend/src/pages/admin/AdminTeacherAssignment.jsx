import { useEffect, useState, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowRight, Check, Plus, Search, ChevronDown, X, RotateCcw, UserMinus } from 'lucide-react'
import api, { errorMessage, getScopedDept } from '../../lib/api'
import { useAuth } from '../../context/AuthContext'

const DEFAULT_ASSIGNMENTS = [
  { teacherId: '', section: 'Both' },
  { teacherId: '', section: 'Both' }
]

function fuzzyMatch(str, pattern) {
  const s = str.toLowerCase()
  const p = pattern.toLowerCase()
  let pIdx = 0
  for (let i = 0; i < s.length; i++) {
    if (s[i] === p[pIdx]) {
      pIdx++
      if (pIdx === p.length) return true
    }
  }
  return pIdx === p.length
}

function TeacherSelect({ teachers, value, onChange }) {
  const [isOpen, setIsOpen] = useState(false)
  const [query, setQuery] = useState('')
  const containerRef = useRef(null)

  useEffect(() => {
    const handleOutsideClick = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false)
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [])

  const selectedTeacher = teachers.find(t => String(t.id) === String(value))
  const filteredTeachers = query === '' 
    ? teachers 
    : teachers.filter(t => fuzzyMatch(t.name, query))

  return (
    <div className="relative" ref={containerRef}>
      <div 
        className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus-within:border-emerald-400"
        onClick={() => setIsOpen(!isOpen)}
      >
        <span className={selectedTeacher ? 'text-stone-900 truncate' : 'text-stone-500'}>
          {selectedTeacher ? selectedTeacher.name : 'Unassign'}
        </span>
        <ChevronDown size={16} className="text-stone-400 shrink-0" />
      </div>

      {isOpen && (
        <div className="absolute z-10 mt-1 w-full rounded-xl border border-stone-200 bg-white shadow-lg overflow-hidden">
          <div className="flex items-center gap-2 border-b border-stone-100 px-3 py-2 text-stone-500">
            <Search size={14} className="shrink-0" />
            <input 
              type="text" 
              className="w-full bg-transparent text-sm outline-none placeholder:text-stone-400" 
              placeholder="Search teacher..." 
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              autoFocus
            />
          </div>
          <div className="max-h-48 overflow-y-auto">
            <div 
              className={`cursor-pointer px-3 py-2 text-sm hover:bg-stone-50 ${!value ? 'bg-emerald-50 text-emerald-700 font-medium' : 'text-stone-700'}`}
              onClick={() => { onChange(''); setIsOpen(false) }}
            >
              Unassign
            </div>
            {filteredTeachers.map(teacher => (
              <div 
                key={teacher.id}
                className={`cursor-pointer px-3 py-2 text-sm hover:bg-stone-50 truncate ${String(value) === String(teacher.id) ? 'bg-emerald-50 text-emerald-700 font-medium' : 'text-stone-700'}`}
                onClick={() => { onChange(String(teacher.id)); setIsOpen(false) }}
              >
                {teacher.name}
              </div>
            ))}
            {filteredTeachers.length === 0 && (
              <div className="px-3 py-3 text-center text-sm text-stone-500">No teachers found</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default function AdminTeacherAssignment() {
  const [searchParams] = useSearchParams()

  const [courses, setCourses] = useState([])
  const [teachers, setTeachers] = useState([])
  const [selectedCourseId, setSelectedCourseId] = useState(searchParams.get('courseId') || '')
  const [assignments, setAssignments] = useState(DEFAULT_ASSIGNMENTS)
  const [savedAssignment, setSavedAssignment] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(true)
  const { user } = useAuth()
  const scopedDept = getScopedDept(user)
  const [year, setYear] = useState(searchParams.get('year') || '1')
  const [term, setTerm] = useState(searchParams.get('term') || '1')
  const [department, setDepartment] = useState(scopedDept || searchParams.get('dept') || 'CSE')
  const [session, setSession] = useState(searchParams.get('session') || '2025-2026')
  const sessionOptions = ['2020-2021', '2021-2022', '2022-2023', '2023-2024', '2024-2025', '2025-2026']
  const [teacherDepartment, setTeacherDepartment] = useState(scopedDept || 'CSE')

  const departments = ['CSE', 'EEE', 'ECE', 'ME', 'CE', 'IEM', 'BME', 'MSE', 'URP', 'ARCH', 'BECM', 'LE', 'TE', 'ChE', 'MTE', 'PHY', 'CHEM', 'MATH', 'HUM']
  if (!departments.includes(department)) setDepartment(departments[0])

  const filteredCourses = courses.filter(c => c.semester === `${year}-${term}` && c.department === department)

  // Populate assignments when selectedCourseId changes or when courses load with an initial courseId
  useEffect(() => {
    if (!selectedCourseId) {
      setAssignments(DEFAULT_ASSIGNMENTS)
      return
    }

    const course = courses.find(c => String(c.id) === String(selectedCourseId))
    if (!course) {
      setSelectedCourseId('')
      setAssignments(DEFAULT_ASSIGNMENTS)
      return
    }

    // Auto-align year/term/department to match the selected course if arrived via link/query params
    if (course.semester) {
      const [y, t] = course.semester.split('-')
      if (y && t && (y !== year || t !== term)) {
        setYear(y)
        setTerm(t)
      }
    }
    if (course.department && course.department !== department) {
      setDepartment(course.department)
    }

    if (course.assignments && course.assignments.length > 0) {
      // Consolidate duplicate teacher assignments (e.g. section A + section B -> Both)
      const teacherMap = {}
      for (const a of course.assignments) {
        const tId = String(a.teacherId || '')
        if (!tId) continue
        const sec = a.section || 'Both'
        if (!teacherMap[tId]) {
          teacherMap[tId] = { teacherId: tId, section: sec }
        } else if (teacherMap[tId].section !== sec) {
          teacherMap[tId].section = 'Both'
        }
      }
      const uniqueAssignments = Object.values(teacherMap)
      if (uniqueAssignments.length > 0) {
        while (uniqueAssignments.length < 2) {
          uniqueAssignments.push({ teacherId: '', section: 'Both' })
        }
        setAssignments(uniqueAssignments)
      } else {
        setAssignments(DEFAULT_ASSIGNMENTS)
      }
    } else if (course.teacher_id) {
      setAssignments([
        { teacherId: String(course.teacher_id), section: course.section || 'Both' },
        { teacherId: '', section: 'Both' }
      ])
    } else {
      setAssignments(DEFAULT_ASSIGNMENTS)
    }
  }, [selectedCourseId, courses])

  useEffect(() => {
    async function loadData() {
      try {
        const [{ data: courseData }, { data: teacherData }] = await Promise.all([
          api.get('/admin/courses'),
          api.get('/admin/teachers'),
        ])
        setCourses(courseData)
        setTeachers(teacherData)

      } catch (error) {
        setNotice(errorMessage(error, 'Failed to load data.'))
      } finally {
        setLoading(false)
      }
    }
    loadData()
  }, [])

  const handleYearChange = (newYear) => {
    setYear(newYear)
    const targetFiltered = courses.filter(c => c.semester === `${newYear}-${term}` && c.department === department)
    if (!targetFiltered.some(c => String(c.id) === String(selectedCourseId))) {
      setSelectedCourseId('')
      setAssignments(DEFAULT_ASSIGNMENTS)
    }
  }

  const handleTermChange = (newTerm) => {
    setTerm(newTerm)
    const targetFiltered = courses.filter(c => c.semester === `${year}-${newTerm}` && c.department === department)
    if (!targetFiltered.some(c => String(c.id) === String(selectedCourseId))) {
      setSelectedCourseId('')
      setAssignments(DEFAULT_ASSIGNMENTS)
    }
  }

  const handleDeptChange = (newDept) => {
    setDepartment(newDept)
    const targetFiltered = courses.filter(c => c.semester === `${year}-${term}` && c.department === newDept)
    if (!targetFiltered.some(c => String(c.id) === String(selectedCourseId))) {
      setSelectedCourseId('')
      setAssignments(DEFAULT_ASSIGNMENTS)
    }
  }

  const handleResetToDefault = () => {
    setSelectedCourseId('')
    setAssignments(DEFAULT_ASSIGNMENTS)
    setNotice('')
  }

  const handleTeacherAssignment = async () => {
    if (!selectedCourseId) return
    setNotice('')
    setSaving(true)
    try {
      const validAssignments = assignments
        .filter(a => a.teacherId)
        .map(a => ({
          teacher_id: Number(a.teacherId),
          section: a.section || 'Both'
        }))

      const { data } = await api.patch(`/admin/courses/${selectedCourseId}/teacher`, {
        teacher_id: validAssignments.length > 0 ? validAssignments[0].teacher_id : null,
        section: validAssignments.length > 0 ? validAssignments[0].section : 'Both',
        assignments: validAssignments,
      })
      setCourses((current) => current.map((course) => String(course.id) === String(data.id) ? data : course))
      
      setSavedAssignment(true)
      setNotice('Teacher assignment saved successfully.')
      setTimeout(() => {
        setSavedAssignment(false)
        setNotice('')
      }, 3000)
    } catch (error) {
      setNotice(errorMessage(error, 'Teacher assignment failed.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-stone-200 bg-[#f4f3f1] p-5 shadow-2xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-stone-500">Resource Allocation</p>
            <h2 className="mt-2 font-display text-3xl font-bold text-stone-900">Teacher assignment</h2>
          </div>

          <Link
            to="/admin/courses#unassign-teachers"
            className="inline-flex items-center gap-2 self-start rounded-xl border border-rose-200 bg-white px-4 py-2.5 text-xs font-semibold text-rose-700 shadow-2xs transition-colors hover:bg-rose-50 hover:text-rose-800 sm:text-sm lg:self-center"
            title="Go to Course Management to unassign teachers"
          >
            <UserMinus size={15} />
            Unassignment of teachers
            <ArrowRight size={14} />
          </Link>
        </div>
      </section>

      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-stone-200 bg-stone-50 p-8 text-center text-sm text-stone-500">Loading data...</div>
      ) : (
        <div className="mx-auto max-w-3xl">
          <div className="space-y-8">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-2xl font-bold text-stone-900">Course Information</h3>
                <span className="rounded-full bg-sky-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-sky-700 ring-1 ring-sky-200">Live</span>
              </div>

              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-6">
              <div className="flex gap-6">
              <div className="space-y-2">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Year</span>
                <div className="flex gap-2">
                  {[1, 2, 3, 4].map(y => (
                    <label key={y} className="flex items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2 cursor-pointer hover:bg-stone-100 transition-colors">
                      <input type="radio" name="year" value={y} checked={String(year) === String(y)} onChange={(e) => handleYearChange(e.target.value)} className="text-emerald-600 focus:ring-emerald-500" />
                      <span className="text-sm font-medium text-stone-700">{y}</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Term</span>
                <div className="flex gap-2">
                  {[1, 2].map(t => (
                    <label key={t} className="flex items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2 cursor-pointer hover:bg-stone-100 transition-colors">
                      <input type="radio" name="term" value={t} checked={String(term) === String(t)} onChange={(e) => handleTermChange(e.target.value)} className="text-emerald-600 focus:ring-emerald-500" />
                      <span className="text-sm font-medium text-stone-700">{t}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <label className="space-y-1.5 block">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Session</span>
              <select value={session} onChange={(e) => setSession(e.target.value)} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400">
                {sessionOptions.map(opt => <option key={opt} value={opt}>{opt}</option>)}
              </select>
            </label>

            <label className="space-y-1.5 block">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Department</span>
              {scopedDept ? (
                <div className="w-full rounded-xl border border-stone-200 bg-stone-100 px-3 py-2.5 text-stone-700 font-semibold cursor-not-allowed">
                  {scopedDept}
                </div>
              ) : (
                <select value={department} onChange={(e) => handleDeptChange(e.target.value)} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400">
                  {departments.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
                </select>
              )}
            </label>

            <label className="space-y-1.5 block">
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Course</span>
              <select 
                value={selectedCourseId} 
                onChange={(event) => setSelectedCourseId(event.target.value)} 
                className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400 disabled:opacity-60" 
                disabled={filteredCourses.length === 0}
              >
                <option value="">{filteredCourses.length === 0 ? `No courses for ${year}-${term}` : 'Select a course'}</option>
                {filteredCourses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.code} - {course.title}
                  </option>
                ))}
              </select>
              </label>
            </div>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-2xl font-bold text-stone-900">Teacher Information</h3>
                {!selectedCourseId && (
                  <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200">
                    Default UI (No course selected)
                  </span>
                )}
              </div>
              <div className="rounded-2xl border border-stone-200 bg-white p-5 shadow-2xs space-y-6">
                <label className="space-y-1.5 block max-w-[200px]">
                  <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Teacher Department</span>
                  {scopedDept ? (
                    <div className="w-full rounded-xl border border-stone-200 bg-stone-100 px-3 py-2.5 text-stone-700 font-semibold cursor-not-allowed">
                      {scopedDept}
                    </div>
                  ) : (
                    <select value={teacherDepartment} onChange={(e) => {
                      setTeacherDepartment(e.target.value)
                      setAssignments(assignments.map(a => ({...a, teacherId: ''})))
                    }} className="w-full rounded-xl border border-stone-200 bg-stone-50 px-3 py-2.5 outline-none focus:border-emerald-400">
                      {departments.map((dept) => <option key={dept} value={dept}>{dept}</option>)}
                    </select>
                  )}
                </label>

                <div className="space-y-4">
              {assignments.map((assignment, index) => (
                <div key={index} className="flex gap-4 items-end">
                  <div className="grid flex-1 grid-cols-[2fr_1fr] gap-4">
                    <label className="space-y-1.5 block">
                      <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Teacher {index + 1}</span>
                      <TeacherSelect 
                        teachers={teachers.filter(t => t.department === teacherDepartment)} 
                        value={assignment.teacherId} 
                        onChange={(val) => {
                          const newAssignments = [...assignments]
                          newAssignments[index].teacherId = val
                          setAssignments(newAssignments)
                        }} 
                      />
                    </label>

                    <div className="space-y-1.5 block">
                      <span className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-500">Section</span>
                      <div className="flex gap-2">
                        {['A', 'B', 'Both'].map(sec => (
                          <label key={sec} className="flex items-center justify-center gap-1.5 rounded-xl border border-stone-200 bg-stone-50 px-4 py-2 cursor-pointer hover:bg-stone-100 transition-colors">
                            <input type="radio" name={`section-${index}`} value={sec} checked={assignment.section === sec} onChange={(e) => {
                              const newAssignments = [...assignments]
                              newAssignments[index].section = e.target.value
                              setAssignments(newAssignments)
                            }} className="text-emerald-600 focus:ring-emerald-500" />
                            <span className="text-sm font-medium text-stone-700">{sec}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-2 mb-0.5">
                    <div className="w-11 shrink-0">
                      {index === assignments.length - 1 && (
                        <button type="button" onClick={() => setAssignments([...assignments, { teacherId: '', section: 'Both' }])} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 hover:bg-emerald-200 transition-colors" title="Add another teacher">
                          <Plus size={20} />
                        </button>
                      )}
                    </div>
                    <div className="w-11 shrink-0">
                      {index > 1 && (
                        <button type="button" onClick={() => {
                          const newAssignments = [...assignments]
                          newAssignments.splice(index, 1)
                          setAssignments(newAssignments)
                        }} className="flex h-11 w-11 items-center justify-center rounded-full bg-red-100 text-red-600 hover:bg-red-200 transition-colors" title="Remove teacher">
                          <X size={20} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-col sm:flex-row items-center gap-3">
              <button
                type="button"
                onClick={handleResetToDefault}
                className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-100 px-5 py-2.5 text-sm font-semibold text-stone-700 hover:bg-stone-200 transition-colors cursor-pointer"
                title="Reset form to default unassigned view"
              >
                <RotateCcw size={16} /> Reset
              </button>
              <button
                type="button"
                onClick={handleTeacherAssignment}
                disabled={!selectedCourseId || saving}
                className={`inline-flex w-full sm:flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-200 ${
                  !selectedCourseId
                    ? 'bg-stone-300 text-stone-500 cursor-not-allowed'
                    : savedAssignment
                    ? 'bg-emerald-600 hover:bg-emerald-700 cursor-pointer'
                    : 'bg-stone-900 hover:bg-stone-700 cursor-pointer'
                }`}
                title={!selectedCourseId ? 'Select a course first to save assignments' : undefined}
              >
                <Check size={16} /> {savedAssignment ? 'Saved!' : saving ? 'Saving...' : 'Save teacher assignment'}
              </button>
            </div>
            {!selectedCourseId && (
              <p className="text-xs text-stone-400 text-center sm:text-left">Please select a course above to assign teachers and save.</p>
            )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
