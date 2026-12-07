import { useEffect, useState } from 'react'
import { BookOpen, Users, Clock, CheckCircle2 } from 'lucide-react'
import api from '../../lib/api'

export default function TeacherMyCourses() {
  const [courses, setCourses] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function loadCourses() {
      try {
        const { data } = await api.get('/teacher/courses')
        setCourses(data)
      } catch (err) {
        console.error('Failed to load courses', err)
      } finally {
        setLoading(false)
      }
    }
    loadCourses()
  }, [])

  return (
    <div className="space-y-5">
      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-stone-400">Your Assigned Courses</p>
        <h2 className="mt-1 font-display text-2xl font-bold text-stone-900">Assigned Classes & Modules</h2>
        <p className="mt-1 text-sm text-stone-500">
          Below is the list of courses that the administrator has assigned to you.
        </p>
      </header>

      {loading ? (
        <p className="py-8 text-sm font-medium text-stone-500">Loading your courses...</p>
      ) : courses.length === 0 ? (
        <div className="flex items-center gap-3 border-y border-stone-200/70 py-6 text-stone-500">
          <BookOpen className="text-emerald-700" size={22} />
          <span className="text-sm font-medium">No courses assigned to you yet.</span>
        </div>
      ) : (
        <div className="divide-y divide-stone-200/70 border-y border-stone-200/70">
          {courses.map((course) => (
            <article
              key={course.id}
              className="grid gap-4 px-3 py-5 transition-colors hover:bg-white/50 lg:grid-cols-[minmax(14rem,2fr)_repeat(4,minmax(4rem,0.7fr))_minmax(9rem,1.2fr)_auto] lg:items-center lg:gap-5"
            >
              <div className="min-w-0">
                <div className="mb-1.5 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-widest text-emerald-700">{course.code}</span>
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                    <CheckCircle2 size={12} /> Active
                  </span>
                  <span className="text-xs font-semibold text-stone-500">{course.semester}</span>
                </div>
                <h3 className="font-display text-base font-bold leading-snug text-stone-900">{course.title}</h3>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4 lg:contents">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Type</p>
                  <p className="mt-0.5 text-sm font-semibold capitalize text-stone-800">{course.course_type}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Credit</p>
                  <p className="mt-0.5 text-sm font-semibold text-stone-800">{course.credit}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Section</p>
                  <p className="mt-0.5 text-sm font-semibold text-stone-800">{course.section}</p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-stone-500">Session</p>
                  <p className="mt-0.5 text-sm font-semibold text-stone-800">{course.session}</p>
                </div>
              </div>

              <div className="flex min-w-0 items-start gap-2 text-xs">
                <Clock size={14} className="mt-0.5 shrink-0 text-emerald-600" />
                <div className="min-w-0">
                  <p className="font-semibold text-stone-800">
                    {course.day && course.day !== 'TBA' ? course.day : 'Not scheduled'}
                  </p>
                  {course.day && course.day !== 'TBA' && (
                    <p className="truncate text-[11px] text-stone-500">{course.time}</p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 text-xs font-medium text-stone-500 lg:flex-col lg:items-end lg:justify-center">
                <span className="flex items-center gap-1.5 whitespace-nowrap">
                  <Users size={14} />
                  {course.students} students
                </span>
                {course.slots && course.slots.length > 0 && (
                  <span className="whitespace-nowrap font-semibold text-emerald-700">
                    {course.slots.length} {course.slots.length === 1 ? 'period' : 'periods'} / wk
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
