import { BookOpen } from 'lucide-react'
import { useEnrollments, useProfile } from '../../lib/queries'
import { Badge, Card, EmptyState, Spinner } from '../../components/ui'

export default function MyCourses() {
  const { data: profile, isLoading } = useProfile()
  const { data: enrollments, isLoading: loadingEnrollments } = useEnrollments()

  if (isLoading || loadingEnrollments) return <Spinner label="Loading registered courses…" />

  return (
    <div className="space-y-7">
      {/* Header Info */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-stone-900">Enrolled Courses</h2>
          <p className="mt-1 text-sm text-stone-500 font-medium">
            Active Semester {profile?.current_semester}
          </p>
        </div>
      </div>

      {/* Course Lists by Semester */}
      {enrollments?.length ? (
        <div className="space-y-7">
          {enrollments.map(({ semester, courses }) => {
            const totalCredits = courses.reduce((s, c) => s + c.credit, 0)
            return (
              <section key={semester} aria-label={`Semester ${semester} curriculum`}>
                <div className="mb-3 flex items-center gap-3">
                  <BookOpen size={20} className="shrink-0 text-emerald-700" aria-hidden="true" />
                  <div>
                    <h3 className="font-display text-base font-semibold tracking-tight text-stone-900">
                      Semester {semester} Curriculum
                    </h3>
                    <p className="mt-0.5 text-xs text-stone-500 sm:text-sm">
                      {courses.length} Registered Courses · Total {totalCredits} Credit Units
                    </p>
                  </div>
                </div>
                <ul className="divide-y divide-stone-200/70">
                  {courses.map((c) => (
                    <li
                      key={c.id}
                      className="grid gap-1.5 px-2 py-4 transition-colors hover:bg-emerald-50/40 sm:grid-cols-[minmax(9rem,0.8fr)_minmax(0,2fr)_auto] sm:items-center sm:gap-5"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="font-display text-sm font-bold text-stone-900 font-mono">{c.code}</span>
                        <Badge tone={c.type === 'Lab' ? 'cyan' : 'slate'} className="text-xs">
                          {c.type}
                        </Badge>
                      </div>
                      <p className="min-w-0 font-display text-base font-semibold leading-snug text-stone-900">{c.title}</p>
                      <p className="text-xs font-medium text-stone-500 font-mono sm:text-right">{c.credit} Credit Units</p>
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      ) : (
        <Card>
          <EmptyState
            icon={BookOpen}
            title="No courses assigned yet"
            text="Your assigned courses will appear here."
          />
        </Card>
      )}
    </div>
  )
}
