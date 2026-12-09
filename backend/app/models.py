from datetime import date, datetime

from sqlalchemy import (
    Boolean, Date as SQLDate, DateTime as SQLDateTime, Float, ForeignKey, Integer, LargeBinary, String, Text,
    Index, TypeDecorator, UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base


class ISODateTime(TypeDecorator):
    impl = SQLDateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        if isinstance(value, str):
            value = value.strip()
            if not value:
                return None
            if value.endswith('Z'):
                value = value[:-1] + '+00:00'
            try:
                return datetime.fromisoformat(value)
            except ValueError:
                return datetime.strptime(value, '%Y-%m-%d %H:%M:%S')
        return value


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    role: Mapped[str] = mapped_column(String(20))  # student | teacher | admin
    picture: Mapped[str | None] = mapped_column(String(500), default=None)
    password_hash: Mapped[str | None] = mapped_column(String(200))  # staff only
    access_code_hash: Mapped[str | None] = mapped_column(String(200), default=None)  # one-time admin activation code
    pending_access_code: Mapped[str | None] = mapped_column(String(120), default=None)  # cleared once password is set
    must_set_password: Mapped[bool] = mapped_column(Boolean, default=False)
    admin_department: Mapped[str | None] = mapped_column(String(60), default=None)
    admin_designation: Mapped[str | None] = mapped_column(String(80), default=None)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), default=None)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)

    profile: Mapped["StudentProfile | None"] = relationship(back_populates="user", uselist=False, foreign_keys="StudentProfile.user_id")
    teacher_profile: Mapped["TeacherProfile | None"] = relationship(back_populates="user", uselist=False, foreign_keys="TeacherProfile.user_id")


class TeacherProfile(Base):
    __tablename__ = "teachers"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    department: Mapped[str | None] = mapped_column(String(40), default=None)
    designation: Mapped[str | None] = mapped_column(String(60), default=None)  # Lecturer | Assistant Professor | Professor
    education: Mapped[str | None] = mapped_column(String(500), default=None)
    professional_membership: Mapped[str | None] = mapped_column(String(500), default=None)
    research_fields: Mapped[str | None] = mapped_column(String(500), default=None)
    pabx_ext: Mapped[str | None] = mapped_column(String(20), default=None)
    phone: Mapped[str | None] = mapped_column(String(20), default=None)
    website: Mapped[str | None] = mapped_column(String(200), default=None)
    status: Mapped[str] = mapped_column(String(20), default="Active")  # Active | On leave | Pending | Disabled
    assigned_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), default=None)
    assigned_by_label: Mapped[str | None] = mapped_column(String(160), default=None)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now, onupdate=datetime.now)

    user: Mapped[User] = relationship(back_populates="teacher_profile", foreign_keys=[user_id])


class PasswordResetToken(Base):
    __tablename__ = "password_reset_tokens"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    expires_at: Mapped[float] = mapped_column(Float)
    created_at: Mapped[float] = mapped_column(Float)


class StudentRoster(Base):
    __tablename__ = "student_roster"

    id: Mapped[int] = mapped_column(primary_key=True)
    roll: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str | None] = mapped_column(String(255), unique=True, index=True)
    department: Mapped[str] = mapped_column(String(40))
    session: Mapped[str] = mapped_column(String(20), index=True)
    phone: Mapped[str | None] = mapped_column(String(20))
    photo_path: Mapped[str | None] = mapped_column(String(500))
    face_sample_paths: Mapped[str | None] = mapped_column(Text)
    face_enrollment_version: Mapped[int] = mapped_column(Integer, default=0)
    photo_data: Mapped[bytes | None] = mapped_column(LargeBinary)
    photo_mime_type: Mapped[str | None] = mapped_column(String(40))
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    assigned_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), default=None)
    assigned_by_label: Mapped[str | None] = mapped_column(String(160), default=None)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now, onupdate=datetime.now)

    profile: Mapped["StudentProfile | None"] = relationship(back_populates="roster", uselist=False)


class StudentProfile(Base):
    __tablename__ = "student_profiles"
    __table_args__ = (Index("uq_student_profiles_device_id", "device_id", unique=True),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), unique=True)
    roster_id: Mapped[int | None] = mapped_column(ForeignKey("student_roster.id"), unique=True, index=True)
    roll: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    full_name: Mapped[str] = mapped_column(String(120))
    department: Mapped[str] = mapped_column(String(40))
    series: Mapped[str] = mapped_column(String(10))  # batch year, e.g. "2021"
    session: Mapped[str] = mapped_column(String(20), default="")
    section: Mapped[str | None] = mapped_column(String(5))
    current_semester: Mapped[str] = mapped_column(String(5))  # "3-2"
    phone: Mapped[str | None] = mapped_column(String(20))
    device_id: Mapped[str | None] = mapped_column(String(64), default=None)
    device_bound_at: Mapped[datetime | None] = mapped_column(ISODateTime(), default=None)
    updated_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now, onupdate=datetime.now)

    user: Mapped[User] = relationship(back_populates="profile")
    roster: Mapped[StudentRoster | None] = relationship(back_populates="profile")


class DeviceReset(Base):
    __tablename__ = "device_resets"

    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    old_device_id: Mapped[str] = mapped_column(String(64))
    reset_by: Mapped[str] = mapped_column(String(255))
    reset_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class DeviceResetRequest(Base):
    __tablename__ = "device_reset_requests"

    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    roster_id: Mapped[int | None] = mapped_column(ForeignKey("student_roster.id"), index=True, default=None)
    department: Mapped[str] = mapped_column(String(40), index=True, default="CSE")
    old_device_id: Mapped[str] = mapped_column(String(64))
    reason: Mapped[str | None] = mapped_column(String(300), default=None)
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)  # pending | approved | rejected
    reviewed_by: Mapped[str | None] = mapped_column(String(255), default=None)
    reviewed_at: Mapped[datetime | None] = mapped_column(ISODateTime(), default=None)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class StudentSemesterFaceEnrollment(Base):
    __tablename__ = "student_semester_face_enrollments"
    __table_args__ = (UniqueConstraint("user_id", "semester"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    semester: Mapped[str] = mapped_column(String(5), index=True)
    enrollment_version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class SystemMigration(Base):
    __tablename__ = "system_migrations"

    name: Mapped[str] = mapped_column(String(120), primary_key=True)
    applied_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class SuperAdminTenure(Base):
    __tablename__ = "super_admin_tenures"
    __table_args__ = (Index("ix_super_admin_tenures_user_start", "user_id", "starts_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    starts_at: Mapped[datetime] = mapped_column(ISODateTime(), index=True)
    ends_at: Mapped[datetime | None] = mapped_column(ISODateTime(), default=None, index=True)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), default=None)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class ConsumedAttendanceQr(Base):
    __tablename__ = "consumed_attendance_qr"

    id: Mapped[int] = mapped_column(primary_key=True)
    jti: Mapped[str] = mapped_column(String(36), unique=True, index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("class_sessions.id"), index=True)
    expires_at: Mapped[int] = mapped_column(Integer, index=True)
    used_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class ConsumedKioskQrFallback(Base):
    __tablename__ = "consumed_kiosk_qr_fallbacks"

    id: Mapped[int] = mapped_column(primary_key=True)
    jti: Mapped[str] = mapped_column(String(36), unique=True, index=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("class_sessions.id"), index=True)
    expires_at: Mapped[int] = mapped_column(Integer, index=True)
    used_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class FaceSample(Base):
    __tablename__ = "face_samples"

    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    file_path: Mapped[str] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class AdminSetting(Base):
    __tablename__ = "admin_settings"

    id: Mapped[int] = mapped_column(primary_key=True)
    key: Mapped[str] = mapped_column(String(50), unique=True, index=True)
    label: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(String(300), default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    value: Mapped[str | None] = mapped_column(String(500), default=None)
    updated_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now, onupdate=datetime.now)


class Course(Base):
    __tablename__ = "courses"
    __table_args__ = (
        UniqueConstraint("code", "session", "department", "semester"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(String(20), index=True)
    title: Mapped[str] = mapped_column(String(150))
    credit: Mapped[float] = mapped_column(Float, default=3.0)
    department: Mapped[str] = mapped_column(String(40), index=True)
    semester: Mapped[str] = mapped_column(String(5), index=True)  # "3-2"
    course_type: Mapped[str] = mapped_column(String(10), default="Theory")  # Theory | Lab
    session: Mapped[str] = mapped_column(String(20), default="Default") # "2025-2026" or "Default"
    section: Mapped[str] = mapped_column(String(10), default="A") # "A", "B", etc.
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    teacher_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    status: Mapped[str] = mapped_column(String(20), default="Active") # "Active" or "Inactive"
    assigned_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), default=None)
    assigned_by_label: Mapped[str | None] = mapped_column(String(160), default=None)

    teacher: Mapped["User | None"] = relationship(foreign_keys=[teacher_id])
    teacher_assignments: Mapped[list["CourseTeacher"]] = relationship(
        back_populates="course", cascade="all, delete-orphan"
    )


class CourseTeacher(Base):
    __tablename__ = "course_teachers"
    __table_args__ = (
        UniqueConstraint("course_id", "teacher_id", "section"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), index=True)
    teacher_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    section: Mapped[str] = mapped_column(String(10), default="Both")
    role: Mapped[str | None] = mapped_column(String(40), default="Instructor")
    assigned_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), default=None)
    assigned_by_label: Mapped[str | None] = mapped_column(String(160), default=None)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)

    course: Mapped["Course"] = relationship(back_populates="teacher_assignments")
    teacher: Mapped["User"] = relationship(foreign_keys=[teacher_id])


class CourseStatusLog(Base):
    __tablename__ = "course_status_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    course_code: Mapped[str] = mapped_column(String(20), index=True)
    status: Mapped[str] = mapped_column(String(20))
    timestamp: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)



class Enrollment(Base):
    __tablename__ = "enrollments"
    __table_args__ = (UniqueConstraint("student_id", "course_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("courses.id"))
    semester: Mapped[str] = mapped_column(String(5))
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)

    course: Mapped[Course] = relationship()


class CourseRosterAssignment(Base):
    __tablename__ = "course_roster_assignments"
    __table_args__ = (UniqueConstraint("course_id", "roster_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("courses.id"), index=True)
    roster_id: Mapped[int] = mapped_column(ForeignKey("student_roster.id"), index=True)
    assigned_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), default=None)
    assigned_by_label: Mapped[str | None] = mapped_column(String(160), default=None)


class ClassSession(Base):
    __tablename__ = "class_sessions"

    id: Mapped[int] = mapped_column(primary_key=True)
    course_id: Mapped[int] = mapped_column(ForeignKey("courses.id"), index=True)
    teacher_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), index=True, default=None)
    start_at: Mapped[datetime] = mapped_column(ISODateTime())
    end_at: Mapped[datetime] = mapped_column(ISODateTime())
    room: Mapped[str | None] = mapped_column(String(40))
    students: Mapped[int | None] = mapped_column(Integer, default=0)
    roll_start: Mapped[str | None] = mapped_column(String(20), default="")
    roll_end: Mapped[str | None] = mapped_column(String(20), default="")
    status: Mapped[str] = mapped_column(String(20), default="scheduled")  # scheduled | ongoing | completed | cancelled

    course: Mapped[Course] = relationship()


class Attendance(Base):
    __tablename__ = "attendance"
    __table_args__ = (UniqueConstraint("session_id", "student_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    session_id: Mapped[int] = mapped_column(ForeignKey("class_sessions.id"), index=True)
    student_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    status: Mapped[str] = mapped_column(String(10))  # present | late
    marked_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)
    method: Mapped[str] = mapped_column(String(10), default="face")  # face | manual | backup
    confidence: Mapped[float | None] = mapped_column(Float)


class ClassRoutine(Base):
    __tablename__ = "class_routines"

    id: Mapped[int] = mapped_column(primary_key=True)
    department: Mapped[str] = mapped_column(String(40), index=True)
    semester: Mapped[str] = mapped_column(String(20), index=True)
    section: Mapped[str] = mapped_column(String(10), default="A")
    day: Mapped[str] = mapped_column(String(20), index=True)
    start_time: Mapped[str] = mapped_column(String(20))
    end_time: Mapped[str] = mapped_column(String(20))
    course_code: Mapped[str] = mapped_column(String(30), index=True)
    course_title: Mapped[str | None] = mapped_column(String(120), default=None)
    course_type: Mapped[str | None] = mapped_column(String(20), default="Theory")
    teacher_name: Mapped[str | None] = mapped_column(String(120), default=None)
    room: Mapped[str | None] = mapped_column(String(50), default=None)
    session: Mapped[str | None] = mapped_column(String(20), default="2025-2026")
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class ClassScheduleChangeRequest(Base):
    __tablename__ = "class_schedule_change_requests"
    __table_args__ = (
        Index("ix_schedule_change_date_status", "target_date", "status"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    routine_id: Mapped[int] = mapped_column(ForeignKey("class_routines.id", ondelete="CASCADE"), index=True)
    teacher_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    target_date: Mapped[date] = mapped_column(SQLDate(), index=True)
    requested_start_time: Mapped[str] = mapped_column(String(20))
    requested_end_time: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(20), default="pending", index=True)
    reviewed_by: Mapped[int | None] = mapped_column(ForeignKey("users.id"), default=None)
    reviewed_at: Mapped[datetime | None] = mapped_column(ISODateTime(), default=None)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)


class DepartmentKiosk(Base):
    __tablename__ = "department_kiosks"

    id: Mapped[int] = mapped_column(primary_key=True)
    dept_code: Mapped[str] = mapped_column(String(20), unique=True, index=True)
    dept_name: Mapped[str] = mapped_column(String(120))
    kiosk_id: Mapped[str] = mapped_column(String(50), unique=True, index=True)
    location: Mapped[str | None] = mapped_column(String(200), default=None)
    system_admin_email: Mapped[str | None] = mapped_column(String(255), default=None)
    student_admin_email: Mapped[str | None] = mapped_column(String(255), default=None)
    status: Mapped[str] = mapped_column(String(30), default="Configured")
    ip_address: Mapped[str | None] = mapped_column(String(50), default=None)
    access_code: Mapped[str | None] = mapped_column(String(100), default=None)
    system_admin_access_code: Mapped[str | None] = mapped_column(String(100), default=None)
    student_admin_access_code: Mapped[str | None] = mapped_column(String(100), default=None)
    notes: Mapped[str | None] = mapped_column(Text, default=None)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now)
    updated_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now, onupdate=datetime.now)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    __table_args__ = (
        Index("ix_audit_logs_created_action", "created_at", "action"),
        Index("ix_audit_logs_dept_term_session", "department", "term", "session"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    created_at: Mapped[datetime] = mapped_column(ISODateTime(), default=datetime.now, index=True)
    action: Mapped[str] = mapped_column(String(40), index=True)
    action_category: Mapped[str] = mapped_column(String(30), index=True)
    actor_id: Mapped[int | None] = mapped_column(Integer, index=True, default=None)
    actor_name: Mapped[str | None] = mapped_column(String(120), index=True, default=None)
    actor_email: Mapped[str | None] = mapped_column(String(255), index=True, default=None)
    actor_role: Mapped[str | None] = mapped_column(String(40), index=True, default=None)
    entity_type: Mapped[str] = mapped_column(String(50), index=True)
    entity_id: Mapped[str | None] = mapped_column(String(80), index=True, default=None)
    target_label: Mapped[str | None] = mapped_column(String(255), default=None)
    department: Mapped[str | None] = mapped_column(String(40), index=True, default=None)
    course_code: Mapped[str | None] = mapped_column(String(30), index=True, default=None)
    course_title: Mapped[str | None] = mapped_column(String(150), default=None)
    session: Mapped[str | None] = mapped_column(String(30), index=True, default=None)
    term: Mapped[str | None] = mapped_column(String(20), index=True, default=None)
    teacher_id: Mapped[int | None] = mapped_column(Integer, index=True, default=None)
    teacher_name: Mapped[str | None] = mapped_column(String(120), index=True, default=None)
    student_id: Mapped[int | None] = mapped_column(Integer, index=True, default=None)
    student_roll: Mapped[str | None] = mapped_column(String(30), index=True, default=None)
    student_name: Mapped[str | None] = mapped_column(String(120), index=True, default=None)
    summary: Mapped[str] = mapped_column(String(500))
    details: Mapped[str | None] = mapped_column(Text, default=None)
    ip_address: Mapped[str | None] = mapped_column(String(64), default=None)
    status: Mapped[str] = mapped_column(String(20), default="success", index=True)

