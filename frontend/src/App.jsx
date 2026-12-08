import { useEffect } from 'react'
import { Routes, Route, Navigate, useParams } from 'react-router-dom'
import ProtectedRoute from './components/ProtectedRoute'
import DashboardLayout from './layouts/DashboardLayout'
import Login from './pages/auth/Login'
import PasswordRecovery from './pages/auth/PasswordRecovery'
import Placeholder from './pages/Placeholder'
import Onboarding from './pages/student/Onboarding'
import FaceEnrollment from './pages/student/FaceEnrollment'
import StudentDashboard from './pages/student/StudentDashboard'
import StudentRoutine from './pages/student/StudentRoutine'
import MyAttendance from './pages/student/MyAttendance'
import MyCourses from './pages/student/MyCourses'
import MyProfile from './pages/student/MyProfile'
import TeacherDashboard from './pages/teacher/TeacherDashboard'
import TeacherMyCourses from './pages/teacher/TeacherMyCourses'
import TeacherRoutine from './pages/teacher/TeacherRoutine'
import TeacherHistory from './pages/teacher/TeacherHistory'
import TeacherAnalytics from './pages/teacher/TeacherAnalytics'
import TeacherSettings from './pages/teacher/TeacherSettings'
import AdminDashboard from './pages/admin/AdminDashboard'
import AdminCourses from './pages/admin/AdminCourses'
import AdminRoutine from './pages/admin/AdminRoutine'
import AdminTeacherAssignment from './pages/admin/AdminTeacherAssignment'
import TeacherManagement from './pages/admin/TeacherManagement'
import StudentManagement from './pages/admin/StudentManagement'
import StudentRosterForm from './pages/admin/StudentRosterForm'
import StudentTermManagement from './pages/admin/StudentTermManagement'
import StudentCourseAssignments from './pages/admin/StudentCourseAssignments'
import SecurityAlerts from './pages/admin/SecurityAlerts'
import SystemSettings from './pages/admin/SystemSettings'
import KioskManagement from './pages/admin/KioskManagement'
import AuditLogs from './pages/admin/AuditLogs'
import SuperAdminTenures from './pages/admin/SuperAdminTenures'

import FaceLab from './pages/biometrics/FaceLab'
import { useAuth } from './context/AuthContext'

function AdminDashboardRouter() {
  const { user } = useAuth()
  if (user?.role === 'super_admin') {
    return <Navigate to="/admin/super-admin" replace />
  }
  if (user?.role === 'admin' || user?.role === 'cse_admin') {
    return <Navigate to="/admin/student-admin" replace />
  }
  if (user?.role === 'system_admin' || user?.role === 'cse_system_admin') {
    return <Navigate to="/admin/system-admin" replace />
  }
  if (user?.role === 'eee_admin') {
    return <Navigate to="/admin/eee-student-admin" replace />
  }
  if (user?.role === 'eee_system_admin') {
    return <Navigate to="/admin/eee-system-admin" replace />
  }
  if (user?.role?.endsWith('_admin')) {
    const dept = user.role.replace('_admin', '').toLowerCase()
    return <Navigate to={`/admin/${dept}-student-admin`} replace />
  }
  if (user?.role?.endsWith('_system_admin')) {
    const dept = user.role.replace('_system_admin', '').toLowerCase()
    return <Navigate to={`/admin/${dept}-system-admin`} replace />
  }
  return <Navigate to="/admin/system-admin" replace />
}

function DynamicAdminPageRouter() {
  const { deptAdminView } = useParams()
  const { user } = useAuth()
  if (deptAdminView?.endsWith('-system-admin')) {
    const dept = deptAdminView.replace('-system-admin', '').toUpperCase()
    const expectedRole = dept === 'CSE' ? ['system_admin', 'cse_system_admin'] : [`${dept.toLowerCase()}_system_admin`]
    if (user?.role !== 'super_admin' && !expectedRole.includes(user?.role)) return <AdminDashboardRouter />
    return <AdminDashboard mode="system" department={dept} roleType="System Admin" />
  }
  if (deptAdminView?.endsWith('-student-admin')) {
    const dept = deptAdminView.replace('-student-admin', '').toUpperCase()
    const expectedRole = dept === 'CSE' ? ['admin', 'cse_admin'] : [`${dept.toLowerCase()}_admin`]
    if (user?.role !== 'super_admin' && !expectedRole.includes(user?.role)) return <AdminDashboardRouter />
    return <AdminDashboard mode="student" department={dept} roleType="Student Admin" />
  }
  return <AdminDashboardRouter />
}

function KioskRouter() {
  const { department = 'cse' } = useParams()
  const kioskId = department.toUpperCase()
  return <FaceLab kioskId={kioskId} />
}

export default function App() {
  useEffect(() => {
    const moveFocus = (event) => {
      const target = event.target
      if (!(target instanceof HTMLElement) || !target.matches('input, select, textarea')) return
      if (target instanceof HTMLTextAreaElement) return

      const form = target.closest('form')
      if (!form) return
      const fields = [...form.querySelectorAll('input:not([disabled]), select:not([disabled]), textarea:not([disabled])')]
        .filter((field) => field.offsetParent !== null)
      const currentIndex = fields.indexOf(target)
      if (currentIndex < 0) return

      const atStart = target instanceof HTMLInputElement && target.selectionStart === 0 && target.selectionEnd === 0
      const atEnd = target instanceof HTMLInputElement
        && target.selectionStart === target.value.length
        && target.selectionEnd === target.value.length
      const shouldMoveNext = event.key === 'Enter' || (event.key === 'ArrowRight' && atEnd)
      const shouldMovePrevious = event.key === 'ArrowUp' || (event.key === 'ArrowLeft' && atStart)
      if (!shouldMoveNext && !shouldMovePrevious) return

      const nextIndex = shouldMoveNext ? currentIndex + 1 : currentIndex - 1
      const nextField = fields[nextIndex]
      if (!nextField) return
      event.preventDefault()
      nextField.focus()
      if (nextField instanceof HTMLInputElement) nextField.select()
    }

    document.addEventListener('keydown', moveFocus)
    return () => document.removeEventListener('keydown', moveFocus)
  }, [])

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/login" replace />} />
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<PasswordRecovery />} />
      <Route path="/reset-password" element={<PasswordRecovery />} />

      {/* Teacher */}
      <Route element={<ProtectedRoute role="teacher" />}>
        <Route path="/teacher" element={<DashboardLayout />}>
          <Route index element={<TeacherDashboard />} />
          <Route path="routine" element={<TeacherRoutine />} />
          <Route path="my-courses" element={<TeacherMyCourses />} />
          <Route path="biometrics" element={<FaceLab />} />
          <Route path="history" element={<TeacherHistory />} />
          <Route path="history/:courseId" element={<TeacherHistory />} />
          <Route path="analytics" element={<TeacherAnalytics />} />
          <Route path="analytics/:courseId" element={<TeacherAnalytics />} />
          <Route path="settings" element={<TeacherSettings />} />
        </Route>
      </Route>

      {/* Student: profile setup is one-time; face enrollment is tracked per semester */}
      <Route element={<ProtectedRoute role="student" setupStep="profile" />}>
        <Route path="/student/setup" element={<Onboarding />} />
      </Route>
      <Route element={<ProtectedRoute role="student" setupStep="face" />}>
        <Route path="/student/setup/face" element={<FaceEnrollment />} />
      </Route>

      {/* Student: only after registration is complete */}
      <Route element={<ProtectedRoute role="student" />}>
        <Route path="/student" element={<DashboardLayout />}>
          <Route index element={<StudentDashboard />} />
          <Route path="routine" element={<StudentRoutine />} />
          <Route path="attendance" element={<MyAttendance />} />
          <Route path="courses" element={<MyCourses />} />
          <Route path="profile" element={<MyProfile />} />
        </Route>
      </Route>

      {/* Admin dashboards: strict Role-Based Access Control */}
      <Route element={<ProtectedRoute role={['admin', 'system_admin', 'eee_system_admin', 'eee_admin', 'super_admin']} />}>
        <Route path="/admin" element={<DashboardLayout />}>
          <Route index element={<AdminDashboardRouter />} />
          {/* Super Admin exclusive pages */}
          <Route element={<ProtectedRoute role="super_admin" />}>
            <Route path="super-admin" element={<AdminDashboard mode="super" department="All" roleType="Super Admin" />} />
            <Route path="super-admin-tenures" element={<SuperAdminTenures />} />
            <Route path="kiosks" element={<KioskManagement />} />
            <Route path="audit-logs" element={<AuditLogs />} />
            <Route path="settings" element={<SystemSettings />} />
          </Route>

          {/* Department Admin dashboards: isolated between department admins; Super Admin enters as Super Admin */}
          <Route element={<ProtectedRoute role={['system_admin', 'cse_system_admin', 'super_admin']} />}>
            <Route path="system-admin" element={<AdminDashboard mode="system" department="CSE" roleType="System Admin" />} />
          </Route>
          <Route element={<ProtectedRoute role={['eee_system_admin', 'super_admin']} />}>
            <Route path="eee-system-admin" element={<AdminDashboard mode="system" department="EEE" roleType="System Admin" />} />
          </Route>
          <Route element={<ProtectedRoute role={['admin', 'cse_admin', 'super_admin']} />}>
            <Route path="student-admin" element={<AdminDashboard mode="student" department="CSE" roleType="Student Admin" />} />
          </Route>
          <Route element={<ProtectedRoute role={['eee_admin', 'super_admin']} />}>
            <Route path="eee-student-admin" element={<AdminDashboard mode="student" department="EEE" roleType="Student Admin" />} />
          </Route>

          {/* System Admin + Super Admin pages */}
          <Route element={<ProtectedRoute role={['system_admin', 'eee_system_admin', 'super_admin']} />}>
            <Route path="courses" element={<AdminCourses />} />
            <Route path="routine" element={<AdminRoutine />} />
            <Route path="assignments" element={<AdminTeacherAssignment />} />
            <Route path="teachers" element={<TeacherManagement />} />
            <Route path="alerts" element={<SecurityAlerts />} />
          </Route>

          {/* Student Admin + Super Admin pages */}
          <Route element={<ProtectedRoute role={['admin', 'eee_admin', 'super_admin']} />}>
            <Route path="students" element={<StudentManagement />} />
            <Route path="students/new" element={<StudentRosterForm />} />
            <Route path="students/:studentId/edit" element={<StudentRosterForm />} />
            <Route path="student-terms" element={<StudentTermManagement />} />
            <Route path="student-assignments" element={<StudentCourseAssignments />} />
            <Route path="course-assignments" element={<StudentCourseAssignments />} />
          </Route>

          <Route path=":deptAdminView" element={<DynamicAdminPageRouter />} />
          <Route path="*" element={<AdminDashboardRouter />} />
        </Route>
      </Route>

      {/* Dedicated Standalone Classroom Kiosk Mode */}
      <Route path="/kiosk" element={<Navigate to="/kiosk/cse" replace />} />
      <Route path="/kiosk/:department" element={<KioskRouter />} />

      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  )
}
