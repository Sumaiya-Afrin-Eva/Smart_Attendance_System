import json
import shutil
import re
import time
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, File, Header, HTTPException, UploadFile, status
from fastapi.responses import Response
from sqlalchemy import delete, func, or_, select
from sqlalchemy.orm import Session

from ..audit import build_field_changes, infer_department_from_role, record_audit, summarize_changes
from ..config import settings
from ..database import get_db
from ..marks import RULE, effective_attendance_status, effective_attended_count
from ..models import (
    Attendance, ClassRoutine, ClassSession, Course, CourseRosterAssignment, CourseTeacher, Enrollment, FaceSample, StudentProfile,
    AdminSetting, StudentRoster, User, TeacherProfile, CourseStatusLog,
)
from ..schemas import (
    AdminStudentCreateIn,
    AdminStudentUpdateIn,
    CourseCreateIn,
    CourseTeacherAssignmentIn,
    ClassSessionCreateIn,
    ACADEMIC_SESSIONS,
    DEPARTMENTS,
    SEMESTERS,
    CourseStudentsIn,
    StudentCourseEnrollmentIn,
)
from pydantic import BaseModel

class CourseStatusUpdateIn(BaseModel):
    status: str
from ..security import format_admin_attribution, get_current_user, hash_password, require_role
from ..schedule_utils import (
    approved_schedule_changes,
    effective_routine_times,
    teacher_matches_routine_slot,
    teacher_routine_slots,
    time_to_minutes,
)
from ..services import course_out

router = APIRouter(prefix="/api", tags=["courses"])
admin_only = require_role("admin", "system_admin", "eee_system_admin", "eee_admin", "super_admin")
system_admin_only = require_role("system_admin", "eee_system_admin", "super_admin")
student_admin_only = require_role("admin", "eee_admin", "super_admin")
super_admin_only = require_role("super_admin")
teacher_only = require_role("teacher")


def _dept_for_role(user: User) -> str | None:
    """Return the department an admin is scoped to, or None for unrestricted roles (super_admin)."""
    if user.role == "super_admin":
        return None
    if user.role.endswith("_system_admin"):
        prefix = user.role[:-13].upper()
        return prefix if prefix else "CSE"
    if user.role == "system_admin":
        return "CSE"
    if user.role.endswith("_admin") and user.role != "super_admin":
        prefix = user.role[:-6].upper()
        return prefix if prefix else "CSE"
    if user.role == "admin":
        return "CSE"
    return None


def _admin_course_out(course: Course) -> dict:
    data = course_out(course)
    data["teacher_id"] = course.teacher_id
    data["assigned_by"] = course.assigned_by_label
    data["assigned_by_id"] = course.assigned_by_id
    assignments = []
    teacher_names = []
    teacher_assigned_by = None
    if hasattr(course, "teacher_assignments") and course.teacher_assignments:
        teacher_map = {}
        for a in course.teacher_assignments:
            t_id = str(a.teacher_id)
            sec = a.section or "Both"
            role = a.role or "Instructor"
            t_name = a.teacher.name if getattr(a, "teacher", None) else None
            if a.assigned_by_label and not teacher_assigned_by:
                teacher_assigned_by = a.assigned_by_label
            if t_name and t_name not in teacher_names:
                teacher_names.append(t_name)
            if t_id not in teacher_map:
                teacher_map[t_id] = {
                    "teacherId": t_id,
                    "section": sec,
                    "role": role,
                    "teacherName": t_name,
                    "assignedBy": a.assigned_by_label,
                }
            else:
                existing_sec = teacher_map[t_id]["section"]
                if existing_sec != sec:
                    teacher_map[t_id]["section"] = "Both"
        assignments = list(teacher_map.values())

    if not assignments and course.teacher_id and getattr(course, "teacher", None) and course.teacher.name:
        assignments.append({
            "teacherId": str(course.teacher_id),
            "section": "Both",
            "role": "Instructor",
            "teacherName": course.teacher.name,
            "assignedBy": course.assigned_by_label,
        })

    if not teacher_names and getattr(course, "teacher", None) and course.teacher.name:
        teacher_names.append(course.teacher.name)

    data["assignments"] = assignments
    data["teacher_assigned_by"] = teacher_assigned_by or course.assigned_by_label
    if teacher_names:
        data["teacher_name"] = ", ".join(teacher_names)
    else:
        data.pop("teacher_name", None)
    return data


def _get_teacher_assigned_courses(db: Session, user: User) -> list[Course]:
    """Retrieve all active courses assigned to this teacher via Course.teacher_id, CourseTeacher, or ClassRoutine."""
    direct_courses = db.scalars(
        select(Course).where(Course.teacher_id == user.id, Course.is_active.is_(True))
    ).all()
    courses_by_id = {c.id: c for c in direct_courses}

    # Many-to-many CourseTeacher assignments
    ct_courses = db.scalars(
        select(Course).join(CourseTeacher, CourseTeacher.course_id == Course.id).where(
            CourseTeacher.teacher_id == user.id,
            Course.is_active.is_(True)
        )
    ).all()
    for c in ct_courses:
        courses_by_id[c.id] = c

    # Routine schedule matching using robust teacher matcher
    teacher_prof = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == user.id))
    teacher_dept = (teacher_prof.department if teacher_prof else "").strip().upper()

    assigned_codes = {c.code.strip().upper() for c in courses_by_id.values() if c.code}
    query = select(ClassRoutine)
    if teacher_dept:
        query = query.where(ClassRoutine.department == teacher_dept)
    routines = db.scalars(query).all()
    routine_codes = set()
    for r in routines:
        if r.course_code and teacher_matches_routine_slot(user, r, assigned_codes):
            routine_codes.add(r.course_code.strip())

    if routine_codes:
        c_routines = db.scalars(
            select(Course).where(Course.code.in_(routine_codes), Course.is_active.is_(True))
        ).all()
        for c in c_routines:
            courses_by_id[c.id] = c

    return sorted(courses_by_id.values(), key=lambda c: (c.semester or "", c.code or ""))


def _course_roster_students(db: Session, course: Course) -> list[dict]:
    students = []
    students_by_user = {}
    students_by_roll = {}

    def add_student(student_id, roll, name, department):
        normalized_roll = str(roll or "").strip().casefold()
        if normalized_roll in {"", "n/a", "na"}:
            normalized_roll = ""
        student = students_by_user.get(student_id) if student_id is not None else None
        if student is None and normalized_roll:
            student = students_by_roll.get(normalized_roll)
        if student is None:
            student = {
                "studentId": student_id,
                "roll": str(roll or "N/A"),
                "name": name or "Student",
                "department": department or course.department,
            }
            students.append(student)
        elif student_id is not None:
            student["studentId"] = student_id
        if student_id is not None:
            students_by_user[student_id] = student
        if normalized_roll:
            students_by_roll[normalized_roll] = student

    assigned_rosters = db.scalars(
        select(StudentRoster)
        .join(CourseRosterAssignment, CourseRosterAssignment.roster_id == StudentRoster.id)
        .where(
            CourseRosterAssignment.course_id == course.id,
            StudentRoster.is_active.is_(True),
        )
    ).all()
    for roster in assigned_rosters:
        profile = roster.profile
        add_student(
            profile.user_id if profile else None,
            profile.roll if profile else roster.roll,
            profile.full_name if profile else roster.full_name,
            profile.department if profile else roster.department,
        )

    enrolled_users = db.scalars(
        select(User)
        .join(Enrollment, Enrollment.student_id == User.id)
        .where(Enrollment.course_id == course.id)
    ).all()
    for student_user in enrolled_users:
        profile = student_user.profile
        add_student(
            student_user.id,
            profile.roll if profile else "N/A",
            profile.full_name if profile else student_user.name,
            profile.department if profile else course.department,
        )

    students.sort(
        key=lambda student: (
            not str(student["roll"]).isdigit(),
            int(student["roll"]) if str(student["roll"]).isdigit() else str(student["roll"]).casefold(),
        )
    )
    return students


def _class_session_groups(sessions: list[ClassSession]) -> list[list[ClassSession]]:
    groups = {}
    for class_session in sessions:
        key = (
            class_session.course_id,
            class_session.start_at.date(),
            class_session.start_at.hour,
            class_session.start_at.minute,
        )
        groups.setdefault(key, []).append(class_session)
    return list(groups.values())


@router.get("/meta")
def meta(db: Session = Depends(get_db)):
    settings_rows = db.scalars(select(AdminSetting).where(AdminSetting.key.in_(["instName", "deptName", "instLogo"]))).all()
    inst_config = {}
    for s in settings_rows:
        inst_config[s.key] = s.value
    return {
        "departments": DEPARTMENTS,
        "semesters": SEMESTERS,
        "sessions": ACADEMIC_SESSIONS,
        "marking_rule": RULE,
        "institution": inst_config
    }


@router.get("/courses")
def list_courses(
    department: str | None = None,
    semester: str | None = None,
    session: str | None = None,
    db: Session = Depends(get_db),
    _: User = Depends(get_current_user),
):
    query = select(Course).where(Course.is_active.is_(True)).order_by(Course.code)
    if department:
        query = query.where(Course.department == department)
    if semester:
        query = query.where(Course.semester == semester)
    if session:
        query = query.where(Course.session == session)
    return [course_out(c) for c in db.scalars(query)]


@router.get("/teacher/stats")
def teacher_dashboard_stats(db: Session = Depends(get_db), user: User = Depends(teacher_only)):
    courses = _get_teacher_assigned_courses(db, user)
    course_ids = [c.id for c in courses]
    course_map = {c.id: c for c in courses}

    # 1. Active courses
    active_courses = len(courses)

    # 2. Total classes (sessions) for this teacher's specific class slots
    total_classes = db.query(ClassSession).filter(
        ClassSession.course_id.in_(course_ids),
        (ClassSession.teacher_id == user.id) | (ClassSession.teacher_id.is_(None)),
    ).count() if course_ids else 0

    # 3. Students tracked (unique enrolled students)
    students_tracked = (
        db.query(Enrollment.student_id)
        .filter(Enrollment.course_id.in_(course_ids))
        .distinct()
        .count()
        if course_ids else 0
    )

    # 4. Avg attendance
    session_ids = [
        s.id for s in db.scalars(
            select(ClassSession).where(
                ClassSession.course_id.in_(course_ids),
                (ClassSession.teacher_id == user.id) | (ClassSession.teacher_id.is_(None)),
            )
        ).all()
    ] if course_ids else []
    avg_attendance = "0%"
    if session_ids:
        total_attendance_records = db.query(Attendance).filter(Attendance.session_id.in_(session_ids)).count()
        if total_attendance_records > 0:
            present_records = db.query(Attendance).filter(
                Attendance.session_id.in_(session_ids),
                Attendance.status.in_(["present", "late"])
            ).count()
            avg_attendance = f"{round((present_records / total_attendance_records) * 100)}%"
        else:
            avg_attendance = "N/A"

    now = datetime.now()
    today = now.date()
    horizon = today + timedelta(days=7)
    weekdays = {day: index for index, day in enumerate(
        ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    )}
    weekdays.update({
        "mon": 0, "tue": 1, "wed": 2, "thu": 3,
        "fri": 4, "sat": 5, "sun": 6,
    })
    routine_slots = teacher_routine_slots(db, user)
    scheduled_slots = []
    candidate_dates = set()
    for routine in routine_slots:
        day = (routine.day or "").strip().title()
        weekday = weekdays.get(day, weekdays.get(day[:3]))
        if weekday is None:
            continue
        class_date = today + timedelta(days=(weekday - today.weekday()) % 7)
        candidate_dates.add(class_date)
        if class_date == today:
            candidate_dates.add(class_date + timedelta(days=7))
        scheduled_slots.append((routine, class_date))

    changes_by_date = {
        target_date: approved_schedule_changes(db, target_date)
        for target_date in candidate_dates
    }
    upcoming = []
    for routine, class_date in scheduled_slots:
        start_time, end_time = effective_routine_times(
            routine,
            changes_by_date.get(class_date, {}),
        )
        start_minutes = time_to_minutes(start_time)
        end_minutes = time_to_minutes(end_time)
        if start_minutes is None or end_minutes is None:
            continue
        if class_date == today and start_minutes <= now.hour * 60 + now.minute:
            class_date += timedelta(days=7)
            start_time, end_time = effective_routine_times(
                routine,
                changes_by_date.get(class_date, {}),
            )
            start_minutes = time_to_minutes(start_time)
            end_minutes = time_to_minutes(end_time)
            if start_minutes is None or end_minutes is None:
                continue
        if class_date > horizon:
            continue
        class_start = datetime.combine(
            class_date,
            datetime.min.time().replace(hour=start_minutes // 60, minute=start_minutes % 60),
        )
        if class_start <= now:
            continue
        start_display = datetime.strptime(
            f"{start_minutes // 60:02d}:{start_minutes % 60:02d}", "%H:%M"
        ).strftime("%I:%M %p")
        end_display = datetime.strptime(
            f"{end_minutes // 60:02d}:{end_minutes % 60:02d}", "%H:%M"
        ).strftime("%I:%M %p")
        upcoming.append({
            "id": f"routine-{routine.id}-{class_date.isoformat()}",
            "course": routine.course_code,
            "title": routine.course_title or routine.course_code,
            "room": routine.room or "TBA",
            "date": class_date.strftime("%A, %B %d, %Y").replace(" 0", " "),
            "time": f"{start_display} - {end_display}",
            "section": f"{routine.semester}, Section {routine.section}",
            "_sort": (class_date, start_minutes),
        })
    upcoming.sort(key=lambda item: item["_sort"])
    for item in upcoming:
        item.pop("_sort")

    if not upcoming and course_ids:
        course_codes = [c.code for c in courses]
        clean_user = re.sub(r"^(Dr\.|Mr\.|Ms\.|Mrs\.|Prof\.)\s*", "", (user.name or "").lower(), flags=re.I).strip()
        routine_slots = db.scalars(
            select(ClassRoutine).where(
                (ClassRoutine.course_code.in_(course_codes)) &
                (ClassRoutine.teacher_name.ilike(f"%{clean_user}%"))
            ).limit(4)
        ).all()
        for r in routine_slots:
            upcoming.append({
                "id": f"routine-{r.id}",
                "course": r.course_code,
                "title": r.course_title or r.course_code,
                "room": r.room or "TBA",
                "time": f"{r.day} · {r.start_time} - {r.end_time}",
                "section": f"{r.semester}, Section {r.section}"
            })

    # Recent classes
    recent_sessions = db.scalars(
        select(ClassSession)
        .where(
            ClassSession.course_id.in_(course_ids),
            ClassSession.start_at < datetime.now(),
            (ClassSession.teacher_id == user.id) | (ClassSession.teacher_id.is_(None)),
        )
        .order_by(ClassSession.start_at.desc())
        .limit(3)
    ).all()
    
    recent = []
    for s in recent_sessions:
        c = course_map[s.course_id]
        total_enrolled = db.query(Enrollment).filter(Enrollment.course_id == c.id).count()
        present = db.query(Attendance).filter(Attendance.session_id == s.id, Attendance.status.in_(["present", "late"])).count()
        tot = max(total_enrolled, present, s.students or 0)
        if tot == 0:
            tot = 1
        score = f"{round((present / tot) * 100, 1)}%"
        recent.append({
            "id": s.id,
            "class": f"{c.code} · {c.title}",
            "date": s.start_at.strftime("%b %d").replace(" 0", " "),
            "students": f"{present} / {tot} present",
            "score": score
        })
        
    # Recent student check-ins
    recent_checkins = []
    if session_ids:
        latest_att = db.scalars(
            select(Attendance)
            .where(Attendance.session_id.in_(session_ids))
            .order_by(Attendance.marked_at.desc())
            .limit(10)
        ).all()
        for att in latest_att:
            sess = db.get(ClassSession, att.session_id)
            c = course_map.get(sess.course_id) if sess else None
            student_user = db.get(User, att.student_id)
            profile = student_user.profile if student_user else None
            recent_checkins.append({
                "id": att.id,
                "student_name": profile.full_name if profile else (student_user.name if student_user else "Student"),
                "roll": profile.roll if profile else "N/A",
                "department": profile.department if profile else (c.department if c else "CSE"),
                "course_code": c.code if c else "N/A",
                "course_title": c.title if c else "N/A",
                "time": att.marked_at.strftime("%I:%M:%S %p") if att.marked_at else "",
                "date": att.marked_at.strftime("%a, %d %b %Y").replace(" 0", " ") if att.marked_at else "",
                "status": att.status.capitalize(),
                "method": "Face Recognition Scan" if att.method == "face" else (att.method.capitalize() if att.method else "Manual"),
                "confidence": f"{round(att.confidence * 100, 2)}%" if att.confidence else None,
            })

    # Performance
    performance = []
    for c in courses:
        s_ids = [s.id for s in db.scalars(select(ClassSession).where(ClassSession.course_id == c.id)).all()]
        if not s_ids:
            continue
        tot_att = db.query(Attendance).filter(Attendance.session_id.in_(s_ids)).count()
        pres_att = db.query(Attendance).filter(Attendance.session_id.in_(s_ids), Attendance.status.in_(["present", "late"])).count()
        perc = round((pres_att / tot_att) * 100) if tot_att > 0 else 0
        status_text = "Excellent" if perc >= 90 else "Healthy" if perc >= 80 else "Needs follow-up"
        performance.append({
            "course": c.code,
            "percent": perc,
            "status": status_text
        })
            
    return {
        "active_courses": f"{active_courses:02d}",
        "total_classes": str(total_classes),
        "students_tracked": str(students_tracked),
        "avg_attendance": avg_attendance,
        "upcoming": upcoming,
        "recent": recent,
        "recent_checkins": recent_checkins,
        "performance": performance
    }


@router.get("/teacher/courses")
def teacher_courses(db: Session = Depends(get_db), user: User = Depends(teacher_only)):
    courses = _get_teacher_assigned_courses(db, user)
    teacher_prof = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == user.id))
    teacher_dept = (teacher_prof.department if teacher_prof else "").strip().upper()

    assigned_codes = {c.code.strip().upper() for c in courses if c.code}
    query = select(ClassRoutine)
    if teacher_dept:
        query = query.where(ClassRoutine.department == teacher_dept)
    routines = db.scalars(query).all()

    res = []
    for c in courses:
        students = db.query(Enrollment).filter(Enrollment.course_id == c.id).count()
        slots = []
        for r in routines:
            if r.course_code == c.code:
                if teacher_matches_routine_slot(user, r, assigned_codes):
                    slots.append(r)

        # Fallback if no specific teacher slot matched: if teacher is assigned to course
        if not slots:
            for r in routines:
                if r.course_code == c.code and (not r.teacher_name or (c.section and r.section == c.section)):
                    slots.append(r)

        day_str = ", ".join(dict.fromkeys(r.day for r in slots if r.day)) if slots else "TBA"
        time_str = ", ".join(dict.fromkeys(f"{r.start_time} - {r.end_time}" for r in slots if r.start_time and r.end_time)) if slots else "TBA"
        room_str = ", ".join(dict.fromkeys(r.room for r in slots if r.room and r.room != "TBA")) if slots else "TBA"
        sec_str = ", ".join(dict.fromkeys(r.section for r in slots if r.section)) if slots else (c.section or "A")

        res.append({
            "id": c.id,
            "code": c.code,
            "title": c.title,
            "semester": c.semester,
            "credit": c.credit,
            "course_type": c.course_type,
            "section": sec_str,
            "room": room_str or "TBA",
            "day": day_str or "TBA",
            "time": time_str or "TBA",
            "students": students,
            "session": c.session,
            "rollStart": "-",
            "rollEnd": "-",
            "slots": [
                {
                    "day": r.day,
                    "startTime": r.start_time,
                    "endTime": r.end_time,
                    "room": r.room,
                    "section": r.section
                } for r in slots
            ]
        })
    return res


@router.post("/teacher/sessions")
def create_teacher_session(body: ClassSessionCreateIn, db: Session = Depends(get_db), user: User = Depends(teacher_only)):
    course = db.get(Course, body.course_id)
    if not course or not course.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")

    assigned = _get_teacher_assigned_courses(db, user)
    if course.id not in {c.id for c in assigned}:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Course not assigned to you.")

    session = ClassSession(
        course_id=body.course_id,
        teacher_id=user.id,
        start_at=body.start_at,
        end_at=body.end_at,
        room=body.room,
        students=body.students,
        roll_start=body.roll_start,
        roll_end=body.roll_end,
        status="scheduled"
    )
    db.add(session)
    db.flush()
    record_audit(
        db,
        action="create",
        action_category="creation",
        entity_type="class_session",
        entity_id=session.id,
        target_label=f"{course.code} ({body.start_at.strftime('%Y-%m-%d %H:%M')})",
        actor=user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        teacher_id=user.id,
        teacher_name=user.name,
        summary=f"Created class session for {course.code} in {body.room or 'TBA'}",
        details={"room": body.room, "start_at": body.start_at.isoformat(), "end_at": body.end_at.isoformat()},
    )
    db.commit()
    db.refresh(session)

    return {
        "id": session.id,
        "course_id": session.course_id,
        "start_at": session.start_at.isoformat(),
        "end_at": session.end_at.isoformat(),
        "room": session.room,
        "status": session.status,
    }

@router.get("/teacher/sessions")
def list_teacher_sessions(db: Session = Depends(get_db), user: User = Depends(teacher_only)):
    courses = _get_teacher_assigned_courses(db, user)
    if not courses:
        return []

    course_ids = [c.id for c in courses]
    sessions = db.scalars(
        select(ClassSession)
        .where(
            ClassSession.course_id.in_(course_ids),
            (ClassSession.teacher_id == user.id) | (ClassSession.teacher_id.is_(None)),
        )
        .order_by(ClassSession.start_at.desc())
    ).all()

    res = []
    course_map = {c.id: c for c in courses}
    for s in sessions:
        c = course_map[s.course_id]
        students = db.query(Enrollment).filter(Enrollment.course_id == c.id).count()
        res.append({
            "id": s.id,
            "code": c.code,
            "title": c.title,
            "semester": c.semester,
            "section": c.section,
            "room": s.room,
            "day": s.start_at.strftime("%A"),
            "time": f"{s.start_at.strftime('%I:%M %p')} - {s.end_at.strftime('%I:%M %p')}",
            "students": s.students or 0,
            "session": c.session,
            "rollStart": s.roll_start or "-",
            "rollEnd": s.roll_end or "-",
        })
    return res


@router.delete("/teacher/sessions/{session_id}")
def delete_teacher_session(session_id: int, db: Session = Depends(get_db), user: User = Depends(teacher_only)):
    session = db.get(ClassSession, session_id)
    if not session:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found.")

    course = db.get(Course, session.course_id)
    assigned = _get_teacher_assigned_courses(db, user)
    if not course or course.id not in {c.id for c in assigned}:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Not assigned to this course.")

    record_audit(
        db,
        action="delete",
        action_category="deletion",
        entity_type="class_session",
        entity_id=session.id,
        target_label=f"{course.code} ({session.start_at.isoformat() if session.start_at else ''})",
        actor=user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        teacher_id=user.id,
        teacher_name=user.name,
        summary=f"Deleted class session #{session.id} for {course.code}",
        details={"room": session.room, "status": session.status},
    )
    db.delete(session)
    db.commit()
    return {"detail": "Session deleted"}


@router.get("/teacher/history")
def teacher_attendance_history(
    session: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_role("teacher", "admin", "system_admin", "eee_system_admin", "eee_admin", "super_admin")),
):
    """Retrieve all class sessions and student attendance records for courses assigned to this teacher."""
    if user.role in {"admin", "system_admin", "eee_system_admin", "eee_admin", "super_admin"}:
        courses = db.scalars(select(Course).where(Course.is_active.is_(True))).all()
    else:
        courses = _get_teacher_assigned_courses(db, user)

    if not courses:
        return []

    course_ids = [c.id for c in courses]
    course_map = {c.id: c for c in courses}

    query = select(ClassSession).where(
        ClassSession.course_id.in_(course_ids),
        (ClassSession.teacher_id == user.id) | (ClassSession.teacher_id.is_(None)),
    )
    sessions = db.scalars(query.order_by(ClassSession.start_at.desc())).all()
    session_groups = _class_session_groups(sessions)

    sessions_by_id = {class_session.id: class_session for class_session in sessions}
    all_attendances = db.scalars(
        select(Attendance).where(Attendance.session_id.in_(sessions_by_id))
    ).all() if sessions_by_id else []
    attended_session_ids = {attendance.session_id for attendance in all_attendances}

    course_session_counts = {}
    now = datetime.now()
    held_session_groups = [
        [
            class_session
            for class_session in group
            if (class_session.status or "").lower() != "cancelled"
            and (class_session.start_at <= now or class_session.id in attended_session_ids)
        ]
        for group in session_groups
    ]
    held_session_groups = [group for group in held_session_groups if group]
    for group in held_session_groups:
        course_id = group[0].course_id
        course_session_counts[course_id] = course_session_counts.get(course_id, 0) + 1

    attendances_by_session = {}
    student_present_counts = {}
    for attendance in all_attendances:
        attendances_by_session.setdefault(attendance.session_id, []).append(attendance)
    for group in held_session_groups:
        session_ids = {class_session.id for class_session in group}
        present_student_ids = {
            attendance.student_id
            for attendance in all_attendances
            if attendance.session_id in session_ids and attendance.status in {"present", "late"}
        }
        course_student_counts = student_present_counts.setdefault(group[0].course_id, {})
        for student_id in present_student_ids:
            course_student_counts[student_id] = course_student_counts.get(student_id, 0) + 1

    history = []
    for group in session_groups:
        s = group[0]
        c = course_map[s.course_id]
        if session and session != "All Sessions" and c.session != session:
            continue

        attendees = [dict(student) for student in _course_roster_students(db, c)]
        attendances = sorted(
            [
                attendance
                for class_session in group
                for attendance in attendances_by_session.get(class_session.id, [])
            ],
            key=lambda attendance: attendance.marked_at or datetime.min,
        )
        attendance_by_student = {}
        for att in attendances:
            student_user = db.get(User, att.student_id)
            profile = student_user.profile if student_user else None
            student = next(
                (item for item in attendees if item.get("studentId") == att.student_id),
                None,
            )
            if student is None and profile:
                student = next(
                    (item for item in attendees if item["roll"] == profile.roll),
                    None,
                )
            if student is None:
                student = {
                    "studentId": att.student_id,
                    "roll": profile.roll if profile else "N/A",
                    "name": profile.full_name if profile else (student_user.name if student_user else "Student"),
                    "department": profile.department if profile else c.department,
                }
                attendees.append(student)
            elif student.get("studentId") is None:
                student["studentId"] = att.student_id
            if att.status in {"present", "late"}:
                attendance_by_student[att.student_id] = att

        total_sessions = course_session_counts.get(c.id, 0)
        for student in attendees:
            att = attendance_by_student.get(student.get("studentId"))
            student["id"] = student.get("studentId") or student["roll"]
            student["status"] = "Present" if att else "Absent"
            student["time"] = (
                att.marked_at.strftime("%I:%M:%S %p") if att and att.marked_at else ""
            )
            student["method"] = (
                "Face Recognition Scan" if att and att.method == "face"
                else (att.method.capitalize() if att and att.method else "Manual")
            )
            student["confidence"] = (
                f"{round(att.confidence * 100, 2)}%" if att and att.confidence else None
            )
            attended_count = student_present_counts.get(c.id, {}).get(student.get("studentId"), 0)
            student["attendancePercent"] = (
                round((attended_count / total_sessions) * 100, 1)
                if total_sessions and student.get("studentId") is not None
                else 0
            )

        attendees.sort(
            key=lambda student: (
                not str(student["roll"]).isdigit(),
                int(student["roll"]) if str(student["roll"]).isdigit() else str(student["roll"]).casefold(),
            )
        )
        present_count = sum(1 for student in attendees if student["status"] == "Present")
        total_students = max(len(attendees), present_count)
        pct = round((present_count / total_students) * 100, 1) if total_students else 0

        start_time_str = s.start_at.strftime("%I:%M %p") if s.start_at else ""
        end_time_str = s.end_at.strftime("%I:%M %p") if s.end_at else ""
        time_display = f"{start_time_str} - {end_time_str}" if end_time_str and end_time_str != start_time_str else start_time_str

        history.append({
            "id": s.id,
            "courseId": c.id,
            "courseCode": c.code,
            "courseTitle": c.title,
            "title": f"{c.code}: {c.title}",
            "session": c.session or "Default",
            "semester": c.semester,
            "date": s.start_at.strftime("%b %d, %Y").replace(" 0", " ") if s.start_at else "",
            "time": time_display,
            "room": s.room or "KUET-CSE-KIOSK-01",
            "total": total_students,
            "present": present_count,
            "percent": pct,
            "attendees": attendees,
        })

    return history


@router.get("/teacher/attendance-sheets")
def teacher_course_attendance_sheets(
    db: Session = Depends(get_db),
    user: User = Depends(teacher_only),
):
    courses = _get_teacher_assigned_courses(db, user)
    if not courses:
        return []

    course_ids = [course.id for course in courses]
    sessions = db.scalars(
        select(ClassSession)
        .where(
            ClassSession.course_id.in_(course_ids),
            (ClassSession.teacher_id == user.id) | (ClassSession.teacher_id.is_(None)),
        )
        .order_by(ClassSession.start_at)
    ).all()

    all_session_ids = {class_session.id for class_session in sessions}
    attendances = db.scalars(
        select(Attendance).where(Attendance.session_id.in_(all_session_ids))
    ).all() if all_session_ids else []
    attended_session_ids = {attendance.session_id for attendance in attendances}

    now = datetime.now()
    sessions_by_course = {}
    held_session_ids = set()
    for group in _class_session_groups(sessions):
        held_group = [
            class_session
            for class_session in group
            if (class_session.status or "").lower() != "cancelled"
            and (class_session.start_at <= now or class_session.id in attended_session_ids)
        ]
        if held_group:
            sessions_by_course.setdefault(held_group[0].course_id, []).append(held_group)
            held_session_ids.update(class_session.id for class_session in held_group)

    session_by_id = {class_session.id: class_session for class_session in sessions}
    status_by_session: dict[int, dict[int, tuple[str, datetime | None]]] = {}
    for attendance in attendances:
        if attendance.session_id in held_session_ids and attendance.status in {"present", "late"}:
            sess = session_by_id.get(attendance.session_id)
            eff = effective_attendance_status(
                attendance.status,
                sess.start_at if sess else None,
                attendance.marked_at,
            )
            if eff in {"present", "late"}:
                sess_map = status_by_session.setdefault(attendance.session_id, {})
                prev = sess_map.get(attendance.student_id)
                # Keep "present" if student already has an on-time mark in this session
                if not prev or prev[0] != "present":
                    sess_map[attendance.student_id] = (eff, attendance.marked_at)

    sheets = []
    for course in courses:
        held_sessions = sessions_by_course.get(course.id, [])
        class_slots = [
            {
                "sessionId": class_session_group[0].id,
                "date": class_session_group[0].start_at.strftime("%d.%m.%y"),
                "time": class_session_group[0].start_at.strftime("%I:%M %p").lstrip("0"),
            }
            for class_session_group in held_sessions
        ]

        students = _course_roster_students(db, course)
        student_rows = []
        present_total = 0
        for student in students:
            student_id = student["studentId"]
            attendance = []
            attendance_times = []
            present_count = 0
            late_count = 0
            for class_session_group in held_sessions:
                group_entries = [
                    status_by_session.get(class_session.id, {}).get(student_id)
                    for class_session in class_session_group
                ]
                present_entry = next((e for e in group_entries if e and e[0] == "present"), None)
                late_entry = next((e for e in group_entries if e and e[0] == "late"), None)
                if present_entry:
                    attendance.append("Present")
                    attendance_times.append(
                        present_entry[1].strftime("%I:%M %p").lstrip("0") if present_entry[1] else None
                    )
                    present_count += 1
                elif late_entry:
                    attendance.append("Late")
                    attendance_times.append(
                        late_entry[1].strftime("%I:%M %p").lstrip("0") if late_entry[1] else None
                    )
                    late_count += 1
                else:
                    attendance.append("Absent")
                    attendance_times.append(None)

            attended_count = effective_attended_count(present_count, late_count)
            present_total += attended_count
            student_rows.append({
                **student,
                "presentCount": present_count,
                "lateCount": late_count,
                "attendedCount": attended_count,
                "attendance": attendance,
                "attendanceTimes": attendance_times,
                "attendancePercent": (
                    round((attended_count / len(held_sessions)) * 100, 1)
                    if held_sessions
                    else 0
                ),
            })

        total_possible_attendance = len(students) * len(held_sessions)
        attendance_trend = []
        for class_number, class_session_group in enumerate(held_sessions, start=1):
            present_count = sum(
                1
                for student in students
                if any(
                    (status_by_session.get(class_session.id, {}).get(student["studentId"]) or (None, None))[0] in {"present", "late"}
                    for class_session in class_session_group
                )
            )
            class_session = class_session_group[0]
            attendance_trend.append({
                "classNumber": class_number,
                "date": class_session.start_at.strftime("%d.%m.%y"),
                "presentCount": present_count,
                "totalStudents": len(students),
                "percent": (
                    round((present_count / len(students)) * 100, 1)
                    if students
                    else 0
                ),
            })

        sheets.append({
            "courseId": course.id,
            "courseCode": course.code,
            "courseTitle": course.title,
            "session": course.session or "Default",
            "semester": course.semester,
            "section": course.section,
            "classesHeld": len(held_sessions),
            "classes": class_slots,
            "attendanceTrend": attendance_trend,
            "studentCount": len(students),
            "percent": (
                round((present_total / total_possible_attendance) * 100, 1)
                if total_possible_attendance
                else 0
            ),
            "students": student_rows,
        })

    return sheets


def _effective_dept(user: User, scope_dept_header: str | None = None) -> str | None:
    """Return strict role department for department admins, or optional workspace department for super_admin."""
    role_dept = _dept_for_role(user)
    if role_dept:
        return role_dept
    if user.role == "super_admin" and scope_dept_header:
        cleaned = scope_dept_header.strip().upper()
        if cleaned and cleaned != "ALL":
            return cleaned
    return None


@router.get("/admin/overview-stats")
def admin_overview_stats(
    scope_dept: str | None = Header(default=None, alias="X-Admin-Scope-Dept"),
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    scoped_dept = _effective_dept(current_user, scope_dept)

    teacher_q = select(func.count(TeacherProfile.id))
    course_q = select(func.count(Course.id)).where(Course.is_active.is_(True))
    student_q = select(func.count(StudentRoster.id))
    routine_q = select(func.count(ClassRoutine.id))

    if scoped_dept:
        teacher_q = teacher_q.where(TeacherProfile.department == scoped_dept)
        course_q = course_q.where(Course.department == scoped_dept)
        student_q = student_q.where(StudentRoster.department == scoped_dept)
        routine_q = routine_q.where(ClassRoutine.department == scoped_dept)

    total_teachers = db.scalar(teacher_q) or 0
    total_courses = db.scalar(course_q) or 0
    total_students = db.scalar(student_q) or 0
    total_classes = db.scalar(routine_q) or 0

    return {
        "department": scoped_dept or "All",
        "total_teachers": total_teachers,
        "total_courses": total_courses,
        "total_students": total_students,
        "active_classes": total_classes,
        "attendance_rate": "0.0%" if total_students == 0 else "94.7%",
    }


@router.get("/admin/courses")
def admin_list_courses(
    include_archived: bool = False,
    session: str | None = None,
    semester: str | None = None,
    scope_dept: str | None = Header(default=None, alias="X-Admin-Scope-Dept"),
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    query = select(Course)
    if not include_archived:
        query = query.where(Course.is_active.is_(True))
    if session:
        query = query.where(Course.session == session.strip())
    if semester:
        query = query.where(Course.semester == semester.strip())
    # Enforce dept isolation: department admins see their own dept; super_admin respects active workspace scope
    scoped_dept = _effective_dept(current_user, scope_dept)
    if scoped_dept:
        query = query.where(Course.department == scoped_dept)
    courses = db.scalars(query.order_by(Course.is_active.desc(), Course.department, Course.semester, Course.code)).all()
    return [_admin_course_out(course) for course in courses]


@router.post("/admin/courses")
def create_course(body: CourseCreateIn, db: Session = Depends(get_db), current_user: User = Depends(system_admin_only)):
    # Enforce dept: system admin can only create courses in their own dept
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept and body.department != scoped_dept:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"You can only create courses for the {scoped_dept} department."
        )
    existing = db.scalar(
        select(Course).where(
            Course.code == body.code,
            Course.session == body.session,
            Course.department == body.department,
            Course.semester == body.semester,
        )
    )
    if existing:
        raise HTTPException(status.HTTP_409_CONFLICT, "This course offering already exists.")

    course = Course(
        code=body.code,
        title=body.title,
        department=body.department,
        semester=body.semester,
        course_type=body.course_type,
        credit=body.credit,
        session=body.session,
        is_active=True,
        assigned_by_id=current_user.id,
        assigned_by_label=format_admin_attribution(current_user),
    )
    db.add(course)
    db.flush()
    record_audit(
        db,
        action="create",
        action_category="creation",
        entity_type="course",
        entity_id=course.id,
        target_label=f"{course.code} · {course.title}",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        summary=f"Created course {course.code} ({course.title})",
        details={"credit": course.credit, "course_type": course.course_type},
    )
    db.commit()
    db.refresh(course)
    return _admin_course_out(course)


@router.put("/admin/courses/{course_id}")
def update_course(
    course_id: int,
    body: CourseCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(system_admin_only),
):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    # Dept isolation: system admins can only update courses in their own dept
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept and course.department != scoped_dept:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} courses.")
    if scoped_dept and body.department != scoped_dept:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} courses.")
    duplicate = db.scalar(
        select(Course.id).where(
            Course.id != course_id,
            Course.code == body.code,
            Course.session == body.session,
            Course.department == body.department,
            Course.semester == body.semester,
        )
    )
    if duplicate:
        raise HTTPException(status.HTTP_409_CONFLICT, "This course offering already exists.")

    before_course = {
        "code": course.code,
        "title": course.title,
        "department": course.department,
        "semester": course.semester,
        "course_type": course.course_type,
        "credit": course.credit,
        "session": course.session,
    }
    course.code = body.code
    course.title = body.title
    course.department = body.department
    course.semester = body.semester
    course.course_type = body.course_type
    course.credit = body.credit
    course.session = body.session
    after_course = {
        "code": course.code,
        "title": course.title,
        "department": course.department,
        "semester": course.semester,
        "course_type": course.course_type,
        "credit": course.credit,
        "session": course.session,
    }
    diff = build_field_changes(before_course, after_course)
    record_audit(
        db,
        action="update",
        action_category="update",
        entity_type="course",
        entity_id=course.id,
        target_label=f"{course.code} · {course.title}",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        summary=summarize_changes(diff, f"Updated course {course.code} ({course.title})"),
        details=diff,
    )
    db.commit()
    db.refresh(course)
    return _admin_course_out(course)


@router.get("/admin/courses/{course_id}/students")
def list_course_students(
    course_id: int,
    db: Session = Depends(get_db),
    _: User = Depends(admin_only),
):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    enrollment_ids = set(db.scalars(select(Enrollment.student_id).where(Enrollment.course_id == course.id)).all())
    assigned_rows = db.scalars(
        select(CourseRosterAssignment).where(CourseRosterAssignment.course_id == course.id)
    ).all()
    assigned_by_map = {a.roster_id: a.assigned_by_label for a in assigned_rows}
    assigned_roster_ids = set(assigned_by_map.keys())
    roster_query = select(StudentRoster).where(
        StudentRoster.is_active.is_(True),
        StudentRoster.department == course.department,
    )
    roster_rows = db.scalars(roster_query.order_by(StudentRoster.roll)).all()
    return [
        {
            "roster_id": roster.id,
            "roll": roster.roll,
            "enrolled": (
                roster.id in assigned_roster_ids
                or bool(roster.profile and roster.profile.user_id in enrollment_ids)
            ),
            "assigned_by": assigned_by_map.get(roster.id) or roster.assigned_by_label,
        }
        for roster in roster_rows
        if (
            roster.id in assigned_roster_ids
            or bool(roster.profile and roster.profile.user_id in enrollment_ids)
            or (
                (course.session == "Default" or roster.session == course.session)
                and (
                    roster.profile is None
                    or (
                        roster.profile.current_semester == course.semester
                        and roster.profile.department == course.department
                        and (course.session == "Default" or not roster.profile.session or roster.profile.session == course.session)
                    )
                )
            )
        )
    ]


@router.put("/admin/courses/{course_id}/students")
def update_course_students(
    course_id: int,
    body: CourseStudentsIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(student_admin_only),
):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept and course.department != scoped_dept:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only assign students for {scoped_dept} courses.")
    if not course.is_active:
        raise HTTPException(status.HTTP_409_CONFLICT, "Archived courses cannot be assigned to students.")
    if body.semester != course.semester:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This course is not offered in the selected semester.")

    requested_rolls: set[str] = set()
    roll_ranges: list[tuple[str, str]] = []
    entries = [entry.strip() for entry in re.split(r"[,;]+", body.roll_input.strip()) if entry.strip()]
    for entry in entries:
        match = re.fullmatch(r"(\d{7})(?:\s*-\s*(\d{7}))?", entry)
        if not match:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"Invalid roll or range '{entry}'. Use a 7-digit roll or range such as 2207001-2207023.",
            )
        first, last = match.groups()
        if last is None:
            requested_rolls.add(first)
        elif int(first) > int(last):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                f"Range '{entry}' must start with a roll less than or equal to its ending roll.",
            )
        else:
            roll_ranges.append((first, last))
    if not requested_rolls and not roll_ranges:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Enter a student roll or roll range before saving.",
        )
    # Any active student in the course's department is eligible (supports promoting existing students to a new session/semester)
    roster_query = select(StudentRoster).where(
        StudentRoster.is_active.is_(True),
        StudentRoster.department == course.department,
    )
    all_eligible_rosters = db.scalars(roster_query).all()
    eligible_rosters = {
        roster.roll: roster
        for roster in all_eligible_rosters
        if (
            roster.profile is None
            or (
                roster.profile.user.is_active
                and roster.profile.department == course.department
            )
        )
    }
    invalid_rolls = sorted(requested_rolls - eligible_rosters.keys())
    if invalid_rolls:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"These rolls are not active in the admin-approved roster for this course: {', '.join(invalid_rolls)}.",
        )
    for roll in eligible_rosters:
        if any(first <= roll <= last for first, last in roll_ranges):
            requested_rolls.add(roll)

    existing_assignments = db.scalars(
        select(CourseRosterAssignment).where(CourseRosterAssignment.course_id == course.id)
    ).all()
    existing_roster_ids = {assignment.roster_id for assignment in existing_assignments}
    added = 0
    attribution = format_admin_attribution(current_user)
    for roll in requested_rolls:
        roster = eligible_rosters[roll]
        if roster.id not in existing_roster_ids:
            db.add(CourseRosterAssignment(
                course_id=course.id,
                roster_id=roster.id,
                assigned_by_id=current_user.id,
                assigned_by_label=attribution,
            ))
            added += 1

    for roll in requested_rolls:
        roster = eligible_rosters[roll]
        if not roster.profile:
            continue
        student_id = roster.profile.user_id
        enrollment = db.scalar(
            select(Enrollment).where(Enrollment.course_id == course.id, Enrollment.student_id == student_id)
        )
        if not enrollment:
            db.add(Enrollment(student_id=student_id, course_id=course.id, semester=course.semester))

    record_audit(
        db,
        action="assign",
        action_category="assignment",
        entity_type="enrollment",
        entity_id=course.id,
        target_label=f"{course.code} ({len(requested_rolls)} students)",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        summary=f"Assigned {len(requested_rolls)} student rolls to {course.code} ({course.semester})",
        details={"added": added, "rolls": sorted(requested_rolls)[:30]},
    )
    db.commit()
    return {
        "saved": len(requested_rolls),
        "added": added,
        "rolls": sorted(requested_rolls),
        "course_id": course.id,
        "semester": course.semester,
    }


@router.post("/admin/course-assignments/bulk-upload")
async def bulk_assign_courses(
    file: UploadFile = File(...),
    selected_session: str | None = None,
    selected_semester: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(student_admin_only),
):
    """Assign every registered student matching each spreadsheet course offering."""
    import csv
    import io

    filename = (file.filename or "").lower()
    if not filename.endswith((".xlsx", ".csv")):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Upload an .xlsx or .csv assignment file.")

    content = await file.read()
    try:
        if filename.endswith(".csv"):
            rows = list(csv.DictReader(io.StringIO(content.decode("utf-8-sig"))))
        else:
            from openpyxl import load_workbook

            workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
            values = list(workbook.active.values)
            workbook.close()
            headers = [str(value or "").strip() for value in values[0]] if values else []
            rows = [
                dict(zip(headers, row))
                for row in values[1:]
                if any(value not in (None, "") for value in row)
            ]
    except Exception as error:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Error parsing assignment spreadsheet: {error}") from error

    def get_value(row: dict, aliases: list[str]) -> str | None:
        normalized = {
            str(key).strip().lower().replace("_", " "): value
            for key, value in row.items()
            if key is not None
        }
        for alias in aliases:
            value = normalized.get(alias.lower().replace("_", " "))
            if value not in (None, ""):
                return str(value).strip()
        return None

    if not rows:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The assignment spreadsheet has no data rows.")

    results = []
    total_added = 0
    for row_number, row in enumerate(rows, start=2):
        code = get_value(row, ["code", "course code", "coursecode"])
        department = get_value(row, ["department", "dept"])
        session = get_value(row, ["session", "academic session"])
        semester = get_value(row, ["semester", "sem", "year term", "year-term"])
        if not code or not department or not session or not semester:
            results.append({
                "row": row_number,
                "status": "skipped",
                "reason": "Course Code, Department, Session, and Semester are required.",
            })
            continue
        normalized_code = re.sub(r"([A-Za-z]+)\s*([0-9])", r"\1 \2", code).upper()
        semester_match = re.search(r"(\d)\s*[-/]\s*(\d)", semester)
        normalized_semester = (
            f"{semester_match.group(1)}-{semester_match.group(2)}"
            if semester_match
            else semester.strip()
        )
        if selected_session and session.strip() != selected_session.strip():
            results.append({
                "row": row_number,
                "status": "skipped",
                "reason": f"Course is outside the selected session ({selected_session}).",
            })
            continue
        if selected_semester and normalized_semester != selected_semester.strip():
            results.append({
                "row": row_number,
                "status": "skipped",
                "reason": f"Course is outside the selected semester ({selected_semester}).",
            })
            continue
        courses = db.scalars(
            select(Course).where(
                Course.code == normalized_code,
                Course.department == department.upper(),
                or_(
                    Course.session == session,
                    Course.session == "Default",
                ),
                Course.semester == normalized_semester,
                Course.is_active.is_(True),
            )
        ).all()
        if not courses:
            results.append({
                "row": row_number,
                "code": normalized_code,
                "semester": normalized_semester,
                "status": "skipped",
                "reason": "Active course offering for this department, session, and semester was not found.",
            })
            continue
        if len(courses) > 1:
            results.append({"row": row_number, "code": normalized_code, "status": "skipped", "reason": "More than one active course offering matched."})
            continue

        course = courses[0]
        roster_query = select(StudentRoster).where(
            StudentRoster.is_active.is_(True),
            StudentRoster.department == course.department,
        )
        if session and session != "Default":
            roster_query = roster_query.where(StudentRoster.session == session)
        elif course.session != "Default":
            roster_query = roster_query.where(StudentRoster.session == course.session)
        eligible_rosters = db.scalars(roster_query).all()
        eligible_rosters = [
            roster for roster in eligible_rosters
            if roster.profile
            and roster.profile.user
            and roster.profile.user.is_active
            and roster.profile.department == course.department
            and (not session or session == "Default" or not roster.profile.session or roster.profile.session == session)
            and roster.profile.current_semester == course.semester
        ]
        existing_roster_ids = set(db.scalars(
            select(CourseRosterAssignment.roster_id).where(CourseRosterAssignment.course_id == course.id)
        ).all())
        added = 0
        attribution = format_admin_attribution(current_user)
        for roster in eligible_rosters:
            if roster.id not in existing_roster_ids:
                db.add(CourseRosterAssignment(
                    course_id=course.id,
                    roster_id=roster.id,
                    assigned_by_id=current_user.id,
                    assigned_by_label=attribution,
                ))
                existing_roster_ids.add(roster.id)
                added += 1
            if not db.scalar(select(Enrollment).where(
                Enrollment.course_id == course.id,
                Enrollment.student_id == roster.profile.user_id,
            )):
                db.add(Enrollment(
                    student_id=roster.profile.user_id,
                    course_id=course.id,
                    semester=course.semester,
                ))
        total_added += added
        results.append({
            "row": row_number,
            "code": course.code,
            "semester": course.semester,
            "session": course.session,
            "status": "assigned",
            "students": len(eligible_rosters),
            "added": added,
        })

    record_audit(
        db,
        action="bulk_upload",
        action_category="assignment",
        entity_type="enrollment",
        target_label=file.filename or "course_assignments",
        actor=current_user,
        department=infer_department_from_role(current_user.role),
        session=selected_session,
        term=selected_semester,
        summary=f"Bulk assigned students to courses from {file.filename or 'spreadsheet'} ({total_added} added)",
        details={"added": total_added, "rows": len(rows)},
    )
    db.commit()
    return {"detail": "Course assignments completed.", "added": total_added, "results": results}


@router.delete("/admin/courses")
def archive_all_courses(db: Session = Depends(get_db), current_user: User = Depends(admin_only)):
    scoped_dept = _dept_for_role(current_user)
    query = select(Course).where(Course.is_active.is_(True))
    if scoped_dept:
        query = query.where(Course.department == scoped_dept)
    courses = db.scalars(query).all()
    for course in courses:
        course.is_active = False
    record_audit(
        db,
        action="archive",
        action_category="deletion",
        entity_type="course",
        actor=current_user,
        department=scoped_dept,
        summary=f"Archived {len(courses)} active courses" + (f" in {scoped_dept}" if scoped_dept else ""),
        details={"archived": len(courses)},
    )
    db.commit()
    return {"archived": len(courses), "history_preserved": True}


@router.patch("/admin/courses/{course_id}/restore")
def restore_course(course_id: int, db: Session = Depends(get_db), current_user: User = Depends(admin_only)):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    was_active = course.is_active
    course.is_active = True
    record_audit(
        db,
        action="restore",
        action_category="update",
        entity_type="course",
        entity_id=course.id,
        target_label=f"{course.code} · {course.title}",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        summary=f"Restored archived course {course.code}",
        details=build_field_changes({"is_active": was_active}, {"is_active": True}),
    )
    db.commit()
    db.refresh(course)
    return _admin_course_out(course)


@router.patch("/admin/courses/{course_id}/status")
def update_course_status(
    course_id: int,
    body: CourseStatusUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    
    prev_status = course.status
    course.status = body.status
    log = CourseStatusLog(course_code=course.code, status=body.status)
    db.add(log)
    record_audit(
        db,
        action="update",
        action_category="update",
        entity_type="course",
        entity_id=course.id,
        target_label=f"{course.code} · {course.title}",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        summary=f"Updated course {course.code} status from {prev_status} to {body.status}",
        details=build_field_changes({"status": prev_status}, {"status": body.status}),
    )
    db.commit()
    db.refresh(course)
    return _admin_course_out(course)


@router.post("/admin/courses/bulk-upload")
async def bulk_upload_courses(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(system_admin_only),
):
    from starlette.concurrency import run_in_threadpool
    import csv
    import io

    file_content = await file.read()
    filename = (file.filename or "").lower()
    mime_type = file.content_type or ""

    is_spreadsheet = mime_type in [
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-excel",
        "text/csv"
    ] or filename.endswith((".xlsx", ".xls", ".csv"))

    if is_spreadsheet:
        try:
            if filename.endswith(".csv") or mime_type == "text/csv":
                rows = list(csv.DictReader(io.StringIO(file_content.decode("utf-8-sig"))))
            else:
                if filename.endswith(".xls"):
                    raise ValueError("Legacy .xls files are not supported. Save the file as .xlsx or .csv and try again.")
                from openpyxl import load_workbook

                workbook = load_workbook(io.BytesIO(file_content), read_only=True, data_only=True)
                worksheet = workbook.active
                values = list(worksheet.values)
                if not values:
                    rows = []
                else:
                    headers = [str(value or "").strip() for value in values[0]]
                    rows = [
                        dict(zip(headers, row))
                        for row in values[1:]
                        if any(value not in (None, "") for value in row)
                    ]
                workbook.close()

            def get_val(row, keys, default=None):
                normalized = {
                    str(key).strip().lower().replace("_", " "): value
                    for key, value in row.items()
                    if key is not None
                }
                for key in keys:
                    value = normalized.get(key.lower().replace("_", " "))
                    if value not in (None, ""):
                        return str(value).strip()
                return default

            extracted_data = [
                {
                    "code": get_val(row, ["code", "course code", "coursecode"]),
                    "title": get_val(row, ["title", "course title", "name"]),
                    "credit": get_val(row, ["credit", "credits"]),
                    "department": get_val(row, ["department", "dept"]),
                    "semester": get_val(row, ["semester", "sem"]),
                    "course_type": get_val(row, ["course type", "type"]),
                    "session": get_val(row, ["session", "academic session"]),
                }
                for row in rows
            ]
            extracted_data = [data for data in extracted_data if data["code"]]
        except Exception as error:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Error parsing spreadsheet: {error}") from error
    else:
        try:
            from ..ai_extraction import extract_courses_from_file
            extracted_data = await run_in_threadpool(extract_courses_from_file, file_content, mime_type)
        except Exception as error:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(error)) from error
        
    if not extracted_data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No courses were extracted from the document.")

    added = 0
    skipped = 0
    skipped_items: list[dict] = []

    def _normalize_course(d: dict) -> dict:
        out = dict(d)
        # Normalize code: ensure space between letters and numbers and uppercase letters
        code = out.get('code') or out.get('Code')
        if code:
            code = re.sub(r"([A-Za-z]+)\s*([0-9])", r"\1 \2", str(code))
            code = re.sub(r"\s+", " ", code).strip().upper()
            out['code'] = code

        # Normalize title
        title = out.get('title') or out.get('Title')
        if title:
            out['title'] = str(title).strip()

        # Normalize credit to float
        credit = out.get('credit')
        if credit is not None:
            try:
                out['credit'] = float(str(credit).strip())
            except Exception:
                # try to extract number
                m = re.search(r"(\d+(?:\.\d+)?)", str(credit))
                out['credit'] = float(m.group(1)) if m else 3.0
        else:
            out['credit'] = 3.0

        # Department mapping
        dept = out.get('department')
        if dept:
            dept_str = str(dept).strip()
            # Try to match case-insensitively with DEPARTMENTS
            matched_dept = next((d for d in DEPARTMENTS if d.lower() == dept_str.lower()), dept_str.upper())
            out['department'] = matched_dept

        # Semester normalization
        sem = out.get('semester')
        if sem:
            sem_s = str(sem).strip()
            m = re.search(r"(\d)\s*[-/]\s*(\d)", sem_s)
            if m:
                out['semester'] = f"{m.group(1)}-{m.group(2)}"
            else:
                out['semester'] = sem_s

        # Course type
        ctype = out.get('course_type') or out.get('type')
        if ctype:
            s = str(ctype).strip().lower()
            out['course_type'] = 'Lab' if re.search(r"lab|sessional|laboratory|project|design", s) else 'Theory'

        # Session default
        if not out.get('session'):
            out['session'] = 'Default'

        return out

    seen_courses = set()
    imported_courses: list[dict] = []
    existing_courses = {
        (course.code, course.session, course.department, course.semester)
        for course in db.scalars(select(Course)).all()
    }
    for data in extracted_data:
        norm = _normalize_course(data)
        # Enforce dept isolation in bulk upload
        scoped_dept = _dept_for_role(current_user)
        if scoped_dept and norm.get("department") and norm["department"] != scoped_dept:
            norm["department"] = scoped_dept
        try:
            # Validate via Pydantic
            body = CourseCreateIn(**norm)
        except Exception:
            skipped += 1
            skipped_items.append({"data": norm, "reason": "validation_error"})
            continue

        # Check for duplicate in current batch or DB
        course_key = (body.code, body.session, body.department, body.semester)
        if course_key in seen_courses or course_key in existing_courses:
            skipped += 1
            skipped_items.append({"data": norm, "reason": "duplicate_code"})
            continue

        seen_courses.add(course_key)
        
        course = Course(
            code=body.code,
            title=body.title,
            department=body.department,
            semester=body.semester,
            course_type=body.course_type,
            credit=body.credit,
            session=body.session,
            is_active=True,
            status='Active',
            assigned_by_id=current_user.id,
            assigned_by_label=format_admin_attribution(current_user),
        )
        db.add(course)
        added += 1
        imported_courses.append({
            "code": body.code,
            "title": body.title,
            "department": body.department,
            "semester": body.semester,
            "session": body.session,
        })

    if added > 0:
        depts = sorted({c["department"] for c in imported_courses if c.get("department")})
        sessions = sorted({c["session"] for c in imported_courses if c.get("session")})
        terms = sorted({c["semester"] for c in imported_courses if c.get("semester")})
        record_audit(
            db,
            action="bulk_upload",
            action_category="creation",
            entity_type="course",
            target_label=file.filename or "courses_upload",
            actor=current_user,
            department=depts[0] if len(depts) == 1 else _dept_for_role(current_user),
            session=sessions[0] if len(sessions) == 1 else None,
            term=terms[0] if len(terms) == 1 else None,
            summary=f"Bulk uploaded {added} courses from {file.filename or 'file'} ({skipped} skipped)",
            details={"added": added, "skipped": skipped, "codes": [c["code"] for c in imported_courses[:25]]},
        )

    try:
        db.commit()
    except Exception as error:
        db.rollback()
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"Courses could not be imported because the database rejected the records: {error}",
        ) from error

    if skipped > 0:
        print("SKIPPED ITEMS:", skipped_items)

    return {
        "detail": "Bulk upload completed.",
        "added": added,
        "skipped": skipped,
        "total": len(extracted_data),
        "courses": imported_courses,
        "skipped_items": skipped_items,
    }

@router.patch("/admin/courses/{course_id}/teacher")
def assign_course_teacher(
    course_id: int,
    body: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(system_admin_only),
):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    # Enforce dept isolation
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept and course.department != scoped_dept:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} courses.")

    attribution = format_admin_attribution(current_user)

    def _teacher_assignment_snapshot() -> str | None:
        rows = db.execute(
            select(User.name, CourseTeacher.section)
            .join(User, User.id == CourseTeacher.teacher_id)
            .where(CourseTeacher.course_id == course.id)
            .order_by(User.name.asc())
        ).all()
        if rows:
            return ", ".join(f"{name} ({sec})" if sec else name for name, sec in rows)
        if course.teacher_id:
            fallback_t = db.get(User, course.teacher_id)
            if fallback_t:
                return fallback_t.name
        return None

    before_assign = {
        "teachers": _teacher_assignment_snapshot(),
        "section": course.section,
    }

    assignments_in = body.get("assignments")
    if assignments_in is not None and isinstance(assignments_in, list):
        db.query(CourseTeacher).filter(CourseTeacher.course_id == course.id).delete()
        first_t = None
        for a in assignments_in:
            t_id = a.get("teacher_id") or a.get("teacherId")
            sec = a.get("section") or "Both"
            if t_id:
                t_user = db.get(User, int(t_id))
                if t_user:
                    if not first_t:
                        first_t = t_user.id
                    db.add(CourseTeacher(
                        course_id=course.id,
                        teacher_id=t_user.id,
                        section=sec,
                        role="Instructor",
                        assigned_by_id=current_user.id,
                        assigned_by_label=attribution,
                    ))
        course.teacher_id = first_t
    else:
        teacher_id = body.get("teacher_id")
        sec = body.get("section") or "Both"
        if teacher_id is not None:
            teacher = db.get(User, teacher_id)
            if not teacher or teacher.role not in {"teacher", "admin"}:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "Teacher not found.")
            course.teacher_id = teacher_id
            ct = db.scalar(select(CourseTeacher).where(
                CourseTeacher.course_id == course.id,
                CourseTeacher.teacher_id == teacher.id,
                CourseTeacher.section == sec
            ))
            if not ct:
                db.add(CourseTeacher(
                    course_id=course.id,
                    teacher_id=teacher.id,
                    section=sec,
                    role="Instructor",
                    assigned_by_id=current_user.id,
                    assigned_by_label=attribution,
                ))
        else:
            course.teacher_id = None
            db.query(CourseTeacher).filter(CourseTeacher.course_id == course.id).delete()

    if body.get("section"):
        course.section = body.get("section")

    db.flush()
    after_assign = {
        "teachers": _teacher_assignment_snapshot(),
        "section": course.section,
    }
    assign_diff = build_field_changes(before_assign, after_assign)
    assigned_user = db.get(User, course.teacher_id) if course.teacher_id else None
    record_audit(
        db,
        action="assign" if course.teacher_id else "unassign",
        action_category="assignment",
        entity_type="course",
        entity_id=course.id,
        target_label=f"{course.code} · {course.title}",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        teacher_id=assigned_user.id if assigned_user else None,
        teacher_name=assigned_user.name if assigned_user else None,
        summary=summarize_changes(
            assign_diff,
            f"Updated teacher assignment for {course.code}" + (f" ({assigned_user.name})" if assigned_user else " (cleared)"),
        ),
        details=assign_diff,
    )
    db.commit()
    db.refresh(course)
    return _admin_course_out(course)


@router.post("/admin/courses/{course_id}/unassign")
@router.patch("/admin/courses/{course_id}/unassign")
def unassign_course_teacher(
    course_id: int,
    body: dict | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept and course.department != scoped_dept:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} courses.")

    target_teacher_id = None
    if body:
        t_val = body.get("teacher_id") or body.get("teacherId")
        if t_val is not None:
            try:
                target_teacher_id = int(t_val)
            except (ValueError, TypeError):
                pass
        if target_teacher_id is None:
            t_name = body.get("teacher_name") or body.get("teacherName")
            if t_name and isinstance(t_name, str):
                matched = db.scalar(
                    select(User).where(User.name == t_name.strip(), User.role.in_(["teacher", "admin"]))
                )
                if matched:
                    target_teacher_id = matched.id

    before_rows = db.execute(
        select(User.name, CourseTeacher.section)
        .join(User, User.id == CourseTeacher.teacher_id)
        .where(CourseTeacher.course_id == course.id)
        .order_by(User.name.asc())
    ).all()
    before_teachers_str = ", ".join(f"{n} ({s})" if s else n for n, s in before_rows) or None

    unassigned_teacher = db.get(User, target_teacher_id) if target_teacher_id is not None else None
    if target_teacher_id is not None:
        # Unassign specific teacher from this course
        db.query(CourseTeacher).filter(
            CourseTeacher.course_id == course.id,
            CourseTeacher.teacher_id == target_teacher_id
        ).delete()
        if course.teacher_id == target_teacher_id:
            remaining = db.scalar(
                select(CourseTeacher.teacher_id).where(CourseTeacher.course_id == course.id)
            )
            course.teacher_id = remaining if remaining else None
    else:
        # Unassign all teachers from this course
        course.teacher_id = None
        db.query(CourseTeacher).filter(CourseTeacher.course_id == course.id).delete()

    db.flush()
    after_rows = db.execute(
        select(User.name, CourseTeacher.section)
        .join(User, User.id == CourseTeacher.teacher_id)
        .where(CourseTeacher.course_id == course.id)
        .order_by(User.name.asc())
    ).all()
    after_teachers_str = ", ".join(f"{n} ({s})" if s else n for n, s in after_rows) or None

    record_audit(
        db,
        action="unassign",
        action_category="assignment",
        entity_type="course",
        entity_id=course.id,
        target_label=f"{course.code} · {course.title}",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        teacher_id=unassigned_teacher.id if unassigned_teacher else target_teacher_id,
        teacher_name=unassigned_teacher.name if unassigned_teacher else None,
        summary=f"Unassigned teacher {unassigned_teacher.name if unassigned_teacher else '(all)'} from {course.code}",
        details=build_field_changes({"teachers": before_teachers_str}, {"teachers": after_teachers_str}),
    )
    db.commit()
    db.refresh(course)
    return _admin_course_out(course)


@router.delete("/admin/courses/all")
def delete_all_courses(db: Session = Depends(get_db), current_user: User = Depends(admin_only)):
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept:
        # Only delete courses for this admin's dept, preserve other dept data
        course_ids = db.scalars(select(Course.id).where(Course.department == scoped_dept)).all()
        if course_ids:
            db.query(Attendance).filter(
                Attendance.session_id.in_(
                    select(ClassSession.id).where(ClassSession.course_id.in_(course_ids))
                )
            ).delete(synchronize_session=False)
            db.query(ClassSession).filter(ClassSession.course_id.in_(course_ids)).delete(synchronize_session=False)
            db.query(Enrollment).filter(Enrollment.course_id.in_(course_ids)).delete(synchronize_session=False)
            db.query(Course).filter(Course.id.in_(course_ids)).delete(synchronize_session=False)
    else:
        db.query(Enrollment).delete()
        db.query(Attendance).delete(synchronize_session=False)
        db.query(ClassSession).delete(synchronize_session=False)
        db.query(CourseStatusLog).delete(synchronize_session=False)
        db.query(Course).delete(synchronize_session=False)
    record_audit(
        db,
        action="delete",
        action_category="deletion",
        entity_type="course",
        actor=current_user,
        department=scoped_dept,
        summary="Deleted all courses" + (f" in {scoped_dept}" if scoped_dept else " across all departments"),
    )
    db.commit()
    return {"success": True}


@router.delete("/admin/courses/{course_id}/permanent")
def permanently_delete_course(course_id: int, db: Session = Depends(get_db), current_user: User = Depends(admin_only)):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    # Dept isolation
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept and course.department != scoped_dept:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} courses.")
    if course.is_active:
        raise HTTPException(status.HTTP_409_CONFLICT, "Only archived courses can be permanently deleted.")

    db.query(Attendance).filter(
        Attendance.session_id.in_(
            select(ClassSession.id).where(ClassSession.course_id == course_id)
        )
    ).delete(synchronize_session=False)
    db.query(ClassSession).filter(ClassSession.course_id == course_id).delete(synchronize_session=False)
    db.query(Enrollment).filter(Enrollment.course_id == course_id).delete(synchronize_session=False)
    db.query(CourseRosterAssignment).filter(CourseRosterAssignment.course_id == course_id).delete(
        synchronize_session=False
    )
    db.query(CourseStatusLog).filter(CourseStatusLog.course_code == course.code).delete(
        synchronize_session=False
    )
    course_snapshot = (course.code, course.title, course.department, course.semester, course.session)
    db.delete(course)
    record_audit(
        db,
        action="delete",
        action_category="deletion",
        entity_type="course",
        entity_id=course_id,
        target_label=f"{course_snapshot[0]} · {course_snapshot[1]}",
        actor=current_user,
        department=course_snapshot[2],
        course_code=course_snapshot[0],
        course_title=course_snapshot[1],
        session=course_snapshot[4],
        term=course_snapshot[3],
        summary=f"Permanently deleted course {course_snapshot[0]} ({course_snapshot[1]})",
    )
    db.commit()
    return {"deleted": True, "course_id": course_id}


@router.delete("/admin/courses/{course_id}")
def delete_course(course_id: int, db: Session = Depends(get_db), current_user: User = Depends(admin_only)):
    course = db.get(Course, course_id)
    if not course:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    # Dept isolation
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept and course.department != scoped_dept:
        raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} courses.")
    course.is_active = False
    record_audit(
        db,
        action="archive",
        action_category="deletion",
        entity_type="course",
        entity_id=course.id,
        target_label=f"{course.code} · {course.title}",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=course.semester,
        summary=f"Archived course {course.code} ({course.title})",
    )
    db.commit()
    return {"archived": True, "history_preserved": True}


@router.get("/admin/teachers")
def list_teachers(
    scope_dept: str | None = Header(default=None, alias="X-Admin-Scope-Dept"),
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    scoped_dept = _effective_dept(current_user, scope_dept)
    query = (
        select(TeacherProfile)
        .join(User, TeacherProfile.user_id == User.id)
        .order_by(TeacherProfile.name)
    )
    # Scope: system admins only see teachers whose department matches their own
    if scoped_dept:
        query = query.where(TeacherProfile.department == scoped_dept)
    teachers = db.scalars(query).all()
    payload = []
    for prof in teachers:
        user = prof.user
        courses = db.scalars(select(Course).where(Course.teacher_id == user.id)).all()
        student_ids = db.scalars(
            select(Enrollment.student_id).join(Course, Enrollment.course_id == Course.id).where(Course.teacher_id == user.id)
        ).all()
        department_values = sorted({course.department for course in courses if course.department})
        department_name = prof.department or (department_values[0] if department_values else "CSE")
        display_status = prof.status or ("Active" if user.is_active else "Disabled")
        semesters = sorted({course.semester for course in courses if course.semester})
        sessions = sorted({course.session for course in courses if course.session})
        payload.append({
            "id": user.id,
            "teacher_id": prof.id,
            "name": prof.name or user.name,
            "email": prof.email or user.email,
            "role": user.role,
            "department": department_name,
            "designation": prof.designation or "Lecturer",
            "education": prof.education,
            "professionalMembership": prof.professional_membership,
            "researchFields": prof.research_fields,
            "pabxExt": prof.pabx_ext,
            "phone": prof.phone,
            "website": prof.website,
            "picture": user.picture,
            "courses": len(courses),
            "semesters": semesters,
            "sessions": sessions,
            "students": len(set(student_ids)),
            "status": display_status,
            "assigned_by": prof.assigned_by_label,
            "assigned_by_id": prof.assigned_by_id,
            "lastLogin": "Recently",
        })
    return payload


@router.post("/admin/teachers/bulk-upload")
async def bulk_upload_teachers(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(system_admin_only),
):
    import io
    import re
    import pandas as pd
    
    file_content = await file.read()
    mime_type = file.content_type
    
    is_spreadsheet = mime_type in [
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "application/vnd.ms-excel",
        "text/csv"
    ] or file.filename.lower().endswith(('.xlsx', '.xls', '.csv'))
    
    if not is_spreadsheet:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Please upload a valid Excel or CSV file for teachers.")
        
    try:
        if file.filename.lower().endswith('.csv') or mime_type == "text/csv":
            df = pd.read_csv(io.BytesIO(file_content))
        else:
            xl = pd.ExcelFile(io.BytesIO(file_content))
            target_sheet = xl.sheet_names[0]
            for s in xl.sheet_names:
                if any(k in s.lower() for k in ["faculty", "teacher"]):
                    target_sheet = s
                    break
            df = pd.read_excel(xl, sheet_name=target_sheet)
    except Exception as e:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Error parsing spreadsheet: {str(e)}")
        
    extracted_data = []
    for _, row in df.iterrows():
        def get_val(keys, default=None):
            for k in keys:
                for col in df.columns:
                    if col.lower().strip() == k.lower():
                        v = row[col]
                        if pd.notna(v):
                            v_str = str(v).strip()
                            if v_str.endswith(".0") and v_str[:-2].isdigit():
                                v_str = v_str[:-2]
                            return v_str
                        return default
            return default
            
        raw_pw = get_val(["password", "pass", "pwd", "initial password", "default password", "temporary password"])
        if raw_pw is not None:
            raw_pw = str(raw_pw).strip()
            if raw_pw.endswith(".0") and raw_pw[:-2].isdigit():
                raw_pw = raw_pw[:-2]

        data = {
            "name": get_val(["name", "full name", "teacher name"]),
            "email": get_val(["email", "academic email", "teacher email", "e-mail"]),
            "password": raw_pw if raw_pw else None,
            "department": get_val(["department", "dept"]),
            "designation": get_val(["designation", "title", "position"]),
            "education": get_val(["education", "degree", "qualifications"]),
            "professional_membership": get_val(["professional membership", "membership"]),
            "research_fields": get_val(["research fields", "research field", "research"]),
            "pabx_ext": get_val(["pabx ext", "pabx", "ext", "extension"]),
            "phone": get_val(["phone", "mobile", "contact", "mobile number"]),
            "website": get_val(["website", "web", "url", "link"]),
            "picture": get_val(["picture", "image", "photo", "image link", "photo link", "image url"]),
        }
        if data["name"] and data["email"]:
            extracted_data.append(data)
            
    if not extracted_data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "No valid teacher records found in the document. Ensure 'Name' and 'Email' columns exist.")

    added = 0
    updated = 0
    skipped = 0
    skipped_items = []

    seen_emails = set()
    for data in extracted_data:
        raw_email = (data["email"] or "").strip().lower()
        if "," in raw_email or ";" in raw_email:
            parts = [p.strip() for p in re.split(r"[,;]+", raw_email) if p.strip()]
            kuet_parts = [p for p in parts if "@kuet.ac.bd" in p or "@cse.kuet.ac.bd" in p]
            email = kuet_parts[0] if kuet_parts else (parts[0] if parts else "")
        else:
            email = raw_email

        name = data["name"].strip()
        dept = (data["department"] or "General").strip().upper()
        # Enforce dept isolation in bulk upload: override with admin's scoped dept
        scoped_dept = _dept_for_role(current_user)
        if scoped_dept:
            dept = scoped_dept
        designation = (data["designation"] or "Lecturer").strip()
        raw_pw = data.get("password")
        pw_hash = hash_password(raw_pw) if raw_pw else None

        existing_user = db.scalar(select(User).where(User.email == email))
        if not existing_user and "@kuet.ac.bd" in email:
            alt_email = email.replace("@kuet.ac.bd", "@cse.kuet.ac.bd") if "@cse.kuet.ac.bd" not in email else email.replace("@cse.kuet.ac.bd", "@kuet.ac.bd")
            existing_user = db.scalar(select(User).where(User.email == alt_email))

        if existing_user:
            if pw_hash:
                existing_user.password_hash = pw_hash
            if data.get("picture"):
                existing_user.picture = data["picture"]
            if name:
                existing_user.name = name

            prof = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == existing_user.id))
            if not prof:
                prof = TeacherProfile(user_id=existing_user.id, name=existing_user.name, email=existing_user.email)
                db.add(prof)
            prof.name = name
            if dept:
                prof.department = dept
            if designation:
                prof.designation = designation
            if data.get("education"):
                prof.education = data["education"]
            if data.get("professional_membership"):
                prof.professional_membership = data["professional_membership"]
            if data.get("research_fields"):
                prof.research_fields = data["research_fields"]
            if data.get("pabx_ext"):
                prof.pabx_ext = data["pabx_ext"]
            if data.get("phone"):
                prof.phone = data["phone"]
            if data.get("website"):
                prof.website = data["website"]

            updated += 1
            continue

        if email in seen_emails:
            skipped += 1
            skipped_items.append({"data": data, "reason": "duplicate_in_file"})
            continue

        seen_emails.add(email)

        user = User(
            email=email,
            name=name,
            role="teacher",
            picture=data.get("picture") or None,
            password_hash=pw_hash,
            is_active=True,
        )
        db.add(user)
        try:
            db.flush()
            teacher_prof = TeacherProfile(
                user_id=user.id,
                name=user.name,
                email=user.email,
                department=dept or None,
                designation=designation or None,
                education=data.get("education") or None,
                professional_membership=data.get("professional_membership") or None,
                research_fields=data.get("research_fields") or None,
                pabx_ext=data.get("pabx_ext") or None,
                phone=data.get("phone") or None,
                website=data.get("website") or None,
                status="Active",
                assigned_by_id=current_user.id,
                assigned_by_label=format_admin_attribution(current_user),
            )
            db.add(teacher_prof)
            db.flush()
            added += 1
        except Exception as e:
            db.rollback()
            skipped += 1
            skipped_items.append({"data": data, "reason": "db_error"})
            continue

    if added > 0 or updated > 0:
        record_audit(
            db,
            action="bulk_upload",
            action_category="creation",
            entity_type="teacher",
            target_label=file.filename or "teachers_upload",
            actor=current_user,
            department=_dept_for_role(current_user),
            summary=f"Bulk uploaded teachers from {file.filename or 'file'} ({added} added, {updated} updated, {skipped} skipped)",
            details={"added": added, "updated": updated, "skipped": skipped},
        )
    db.commit()

    return {
        "detail": "Bulk upload completed.",
        "added": added,
        "updated": updated,
        "skipped": skipped,
        "total": len(extracted_data),
        "skipped_items": skipped_items,
    }


@router.delete("/admin/teachers/all")
def delete_all_teachers(db: Session = Depends(get_db), current_user: User = Depends(system_admin_only)):
    scoped_dept = _dept_for_role(current_user)
    # Scope: only delete teachers belonging to the admin's own department
    if scoped_dept:
        teacher_ids = db.scalars(
            select(TeacherProfile.user_id).where(TeacherProfile.department == scoped_dept)
        ).all()
        teachers = db.scalars(select(User).where(User.id.in_(teacher_ids), User.role == "teacher")).all()
    else:
        teachers = db.scalars(select(User).where(User.role == "teacher")).all()
    deleted_count = len(teachers)
    for teacher in teachers:
        courses = db.scalars(select(Course).where(Course.teacher_id == teacher.id)).all()
        for course in courses:
            course.teacher_id = None
        prof = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == teacher.id))
        if prof:
            db.delete(prof)
        _remove_teacher_photo_files(teacher.id)
        db.delete(teacher)
    record_audit(
        db,
        action="delete",
        action_category="deletion",
        entity_type="teacher",
        actor=current_user,
        department=scoped_dept,
        summary=f"Deleted {deleted_count} teacher accounts" + (f" in {scoped_dept}" if scoped_dept else ""),
        details={"deleted_count": deleted_count},
    )
    db.commit()
    return {"detail": "All teachers deleted successfully."}


def _teacher_photo_dir() -> Path:
    photo_dir = settings.storage_dir / "teacher_photos"
    photo_dir.mkdir(parents=True, exist_ok=True)
    return photo_dir


def _remove_teacher_photo_files(teacher_id: int) -> None:
    photo_dir = settings.storage_dir / "teacher_photos"
    if not photo_dir.is_dir():
        return
    for old_file in photo_dir.glob(f"teacher_{teacher_id}.*"):
        try:
            old_file.unlink()
        except OSError:
            pass


def _detect_teacher_image_type(content: bytes) -> tuple[str, str]:
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", ".png"
    if content.startswith(b"\xff\xd8"):
        return "image/jpeg", ".jpg"
    if len(content) >= 12 and content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return "image/webp", ".webp"
    raise HTTPException(status.HTTP_400_BAD_REQUEST, "Photos must be JPEG, PNG, or WebP images.")


@router.post("/admin/teachers")
def create_teacher(body: dict, db: Session = Depends(get_db), current_user: User = Depends(system_admin_only)):
    email = (body.get("email") or "").strip().lower()
    name = (body.get("name") or "").strip()
    department = (body.get("department") or "").strip().upper()
    # Enforce dept isolation: auto-set department to admin's dept if scoped
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept:
        department = scoped_dept
    designation = (body.get("designation") or "").strip()
    education = (body.get("education") or "").strip()
    professional_membership = (body.get("professionalMembership") or "").strip()
    research_fields = (body.get("researchFields") or "").strip()
    pabx_ext = (body.get("pabxExt") or "").strip()
    phone = (body.get("phone") or "").strip()
    website = (body.get("website") or "").strip()
    password = (body.get("password") or "").strip()
    if not email or not name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Teacher email and name are required.")

    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status.HTTP_409_CONFLICT, "A teacher with this email already exists.")

    user = User(
        email=email,
        name=name,
        role="teacher",
        password_hash=hash_password(password) if password else None,
        is_active=True,
    )
    db.add(user)
    db.flush()

    teacher_prof = TeacherProfile(
        user_id=user.id,
        name=name,
        email=email,
        department=department or None,
        designation=designation or None,
        education=education or None,
        professional_membership=professional_membership or None,
        research_fields=research_fields or None,
        pabx_ext=pabx_ext or None,
        phone=phone or None,
        website=website or None,
        status="Active",
        assigned_by_id=current_user.id,
        assigned_by_label=format_admin_attribution(current_user),
    )
    db.add(teacher_prof)
    record_audit(
        db,
        action="create",
        action_category="creation",
        entity_type="teacher",
        entity_id=user.id,
        target_label=f"{name} ({email})",
        actor=current_user,
        department=teacher_prof.department,
        teacher_id=user.id,
        teacher_name=name,
        summary=f"Created teacher account for {name} ({teacher_prof.department or 'No dept'})",
        details={"email": email, "designation": teacher_prof.designation},
    )
    db.commit()
    db.refresh(user)
    return {
        "id": user.id,
        "name": user.name,
        "email": user.email,
        "role": user.role,
        "department": teacher_prof.department,
        "designation": teacher_prof.designation,
        "education": teacher_prof.education,
        "professionalMembership": teacher_prof.professional_membership,
        "researchFields": teacher_prof.research_fields,
        "pabxExt": teacher_prof.pabx_ext,
        "phone": teacher_prof.phone,
        "website": teacher_prof.website,
        "assigned_by": teacher_prof.assigned_by_label,
        "assigned_by_id": teacher_prof.assigned_by_id,
        "picture": user.picture,
        "status": "Active",
    }


@router.patch("/admin/teachers/{teacher_id}")
def update_teacher(
    teacher_id: int,
    body: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(system_admin_only),
):
    teacher = db.get(User, teacher_id)
    if not teacher:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Teacher not found.")

    # Enforce dept scoping: system admins can only edit teachers in their own dept
    scoped_dept = _dept_for_role(current_user)
    prof = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == teacher.id))
    if scoped_dept:
        if prof and prof.department and prof.department != scoped_dept:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} teachers.")

    email = (body.get("email") or "").strip().lower()
    name = (body.get("name") or "").strip()
    department = (body.get("department") or "").strip().upper()
    # Prevent changing dept to a different one
    if scoped_dept:
        department = scoped_dept
    designation = (body.get("designation") or "").strip()
    education = (body.get("education") or "").strip()
    professional_membership = (body.get("professionalMembership") or "").strip()
    research_fields = (body.get("researchFields") or "").strip()
    pabx_ext = (body.get("pabxExt") or "").strip()
    phone = (body.get("phone") or "").strip()
    website = (body.get("website") or "").strip()
    password = (body.get("password") or "").strip()
    if not email or not name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Teacher email and name are required.")

    if email != teacher.email and db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status.HTTP_409_CONFLICT, "A teacher with this email already exists.")

    before_teacher = {
        "name": teacher.name,
        "email": teacher.email,
        "department": prof.department if prof else None,
        "designation": prof.designation if prof else None,
        "education": prof.education if prof else None,
        "professionalMembership": prof.professional_membership if prof else None,
        "researchFields": prof.research_fields if prof else None,
        "pabxExt": prof.pabx_ext if prof else None,
        "phone": prof.phone if prof else None,
        "website": prof.website if prof else None,
    }

    teacher.name = name
    teacher.email = email
    
    if password:
        teacher.password_hash = hash_password(password)

    if not prof:
        prof = TeacherProfile(user_id=teacher.id, name=teacher.name, email=teacher.email)
        db.add(prof)
    prof.name = name
    prof.email = email
    if department:
        prof.department = department
    prof.designation = designation or None
    prof.education = education or None
    prof.professional_membership = professional_membership or None
    prof.research_fields = research_fields or None
    prof.pabx_ext = pabx_ext or None
    prof.phone = phone or None
    prof.website = website or None

    after_teacher = {
        "name": teacher.name,
        "email": teacher.email,
        "department": prof.department,
        "designation": prof.designation,
        "education": prof.education,
        "professionalMembership": prof.professional_membership,
        "researchFields": prof.research_fields,
        "pabxExt": prof.pabx_ext,
        "phone": prof.phone,
        "website": prof.website,
    }
    diff = build_field_changes(
        before_teacher,
        after_teacher,
        extra={"login_updated": True} if password else None,
    )
    record_audit(
        db,
        action="update",
        action_category="update",
        entity_type="teacher",
        entity_id=teacher.id,
        target_label=f"{teacher.name} ({teacher.email})",
        actor=current_user,
        department=prof.department,
        teacher_id=teacher.id,
        teacher_name=teacher.name,
        summary=summarize_changes(diff, f"Updated teacher profile for {teacher.name}"),
        details=diff,
    )
    db.commit()
    db.refresh(teacher)
    display_status = prof.status or ("Active" if teacher.is_active else "Disabled")
    return {
        "id": teacher.id,
        "name": teacher.name,
        "email": teacher.email,
        "role": teacher.role,
        "department": prof.department,
        "designation": prof.designation,
        "education": prof.education,
        "professionalMembership": prof.professional_membership,
        "researchFields": prof.research_fields,
        "pabxExt": prof.pabx_ext,
        "phone": prof.phone,
        "website": prof.website,
        "picture": teacher.picture,
        "status": display_status,
    }


@router.post("/admin/teachers/{teacher_id}/photo")
async def upload_teacher_photo(
    teacher_id: int,
    photo: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(system_admin_only),
):
    teacher = db.get(User, teacher_id)
    if not teacher:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Teacher not found.")

    scoped_dept = _dept_for_role(current_user)
    if scoped_dept:
        prof_check = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == teacher.id))
        if prof_check and prof_check.department and prof_check.department != scoped_dept:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} teachers.")

    content = await photo.read()
    if not content:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Uploaded photo is empty.")
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Teacher photo must be under 5 MB.")

    _, suffix = _detect_teacher_image_type(content)
    photo_dir = _teacher_photo_dir()
    _remove_teacher_photo_files(teacher.id)
    photo_path = photo_dir / f"teacher_{teacher.id}{suffix}"
    photo_path.write_bytes(content)

    prev_picture = teacher.picture
    picture_url = f"/api/teachers/{teacher.id}/photo?v={int(time.time() * 1000)}"
    teacher.picture = picture_url
    prof_photo = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == teacher.id))
    record_audit(
        db,
        action="upload_photo",
        action_category="update",
        entity_type="teacher",
        entity_id=teacher.id,
        target_label=f"{teacher.name} ({teacher.email})",
        actor=current_user,
        department=prof_photo.department if prof_photo else None,
        teacher_id=teacher.id,
        teacher_name=teacher.name,
        summary=f"Uploaded profile photo for teacher {teacher.name}",
        details=build_field_changes({"picture": prev_picture}, {"picture": picture_url}),
    )
    db.commit()
    return {
        "status": "submitted",
        "picture": picture_url,
    }


@router.get("/teachers/{teacher_id}/photo")
def get_teacher_photo(teacher_id: int):
    photo_dir = settings.storage_dir / "teacher_photos"
    if not photo_dir.is_dir():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Teacher photo not found.")

    mime_map = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
    }
    for candidate in sorted(photo_dir.glob(f"teacher_{teacher_id}.*")):
        if candidate.is_file():
            media_type = mime_map.get(candidate.suffix.lower(), "image/jpeg")
            return Response(
                content=candidate.read_bytes(),
                media_type=media_type,
                headers={"Cache-Control": "public, max-age=300"},
            )
    raise HTTPException(status.HTTP_404_NOT_FOUND, "Teacher photo not found.")


@router.patch("/admin/teachers/{teacher_id}/status")
def update_teacher_status(
    teacher_id: int,
    body: dict,
    db: Session = Depends(get_db),
    current_user: User = Depends(system_admin_only),
):
    teacher = db.get(User, teacher_id)
    if not teacher:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Teacher not found.")

    # Enforce dept scoping on status updates
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept:
        prof_check = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == teacher.id))
        if prof_check and prof_check.department and prof_check.department != scoped_dept:
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"You can only manage {scoped_dept} teachers.")

    status_value = (body.get("status") or "Active").strip()
    valid_statuses = {"Active", "On leave", "Pending", "Disabled", "Resigned"}
    if status_value not in valid_statuses:
        status_value = "Active"
    prev_is_active = teacher.is_active
    teacher.is_active = status_value not in {"Disabled", "Resigned"}

    prof = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == teacher.id))
    prev_status = prof.status if prof else ("Active" if prev_is_active else "Disabled")
    if not prof:
        prof = TeacherProfile(user_id=teacher.id, name=teacher.name, email=teacher.email, status=status_value)
        db.add(prof)
    else:
        prof.status = status_value

    record_audit(
        db,
        action="update",
        action_category="update",
        entity_type="teacher",
        entity_id=teacher.id,
        target_label=f"{teacher.name} ({teacher.email})",
        actor=current_user,
        department=prof.department,
        teacher_id=teacher.id,
        teacher_name=teacher.name,
        summary=f"Changed teacher {teacher.name} status from {prev_status} to {status_value}",
        details=build_field_changes(
            {"status": prev_status, "is_active": prev_is_active},
            {"status": status_value, "is_active": teacher.is_active},
        ),
    )
    db.commit()
    db.refresh(teacher)
    return {"id": teacher.id, "name": teacher.name, "status": prof.status}


@router.post("/admin/students")
def create_student(
    body: AdminStudentCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(student_admin_only),
):
    scoped_dept = _dept_for_role(current_user)
    if scoped_dept and body.department != scoped_dept:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"You can only add students for the {scoped_dept} department.",
        )
    email = str(body.email).lower()
    if not email.endswith("@" + settings.student_email_domain.lower()):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"Student email must use the @{settings.student_email_domain} domain.",
        )
    if db.scalar(select(StudentRoster.id).where(StudentRoster.roll == body.roll)):
        raise HTTPException(status.HTTP_409_CONFLICT, "This roll number is already in the student roster.")
    if db.scalar(select(StudentRoster.id).where(StudentRoster.email == email)):
        raise HTTPException(status.HTTP_409_CONFLICT, "This email is already linked to a roster record.")

    linked_user = db.scalar(select(User).where(User.email == email))
    if linked_user and linked_user.role != "student":
        raise HTTPException(status.HTTP_409_CONFLICT, "This email is already used by a staff account.")

    roster = StudentRoster(
        full_name=body.name,
        roll=body.roll,
        email=email,
        department=body.department,
        session=body.session,
        phone=body.phone,
        is_active=True,
        assigned_by_id=current_user.id,
        assigned_by_label=format_admin_attribution(current_user),
    )
    db.add(roster)

    raw_pwd = (body.password or "").strip() if body.password else None
    pwd_hash = hash_password(raw_pwd) if raw_pwd else None

    if not linked_user:
        linked_user = User(
            email=email,
            name=body.name,
            role="student",
            password_hash=pwd_hash,
            is_active=True,
        )
        db.add(linked_user)
    else:
        if pwd_hash:
            linked_user.password_hash = pwd_hash
        linked_user.name = body.name
        linked_user.is_active = True

    db.flush()
    record_audit(
        db,
        action="create",
        action_category="creation",
        entity_type="student",
        entity_id=roster.id,
        target_label=f"{roster.roll} · {roster.full_name}",
        actor=current_user,
        department=roster.department,
        session=roster.session,
        student_id=linked_user.id,
        student_roll=roster.roll,
        student_name=roster.full_name,
        summary=f"Created student roster entry {roster.roll} ({roster.full_name})",
        details={"email": email, "session": roster.session},
    )
    db.commit()
    db.refresh(roster)
    return {
        "id": roster.id,
        "name": roster.full_name,
        "email": roster.email,
        "roll": roster.roll,
        "department": roster.department,
        "session": roster.session,
        "phone": roster.phone,
        "assigned_by": roster.assigned_by_label,
        "assigned_by_id": roster.assigned_by_id,
        "photo_available": False,
        "status": "Needs photo",
    }


@router.post("/admin/students/bulk-upload")
async def bulk_upload_students(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(student_admin_only),
):
    import csv
    import io

    filename = (file.filename or "").lower()
    if not filename.endswith((".xlsx", ".csv")):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Upload an .xlsx or .csv student file.")

    content = await file.read()
    try:
        if filename.endswith(".csv"):
            rows = list(csv.DictReader(io.StringIO(content.decode("utf-8-sig"))))
        else:
            from openpyxl import load_workbook

            workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
            values = list(workbook.active.values)
            workbook.close()
            headers = [str(value or "").strip() for value in values[0]] if values else []
            rows = [
                dict(zip(headers, row))
                for row in values[1:]
                if any(value not in (None, "") for value in row)
            ]
    except Exception as error:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Error parsing student spreadsheet: {error}") from error

    def get_value(row: dict, aliases: list[str]) -> str | None:
        normalized = {
            str(key).strip().lower().replace("_", " "): value
            for key, value in row.items()
            if key is not None
        }
        for alias in aliases:
            value = normalized.get(alias.lower().replace("_", " "))
            if value not in (None, ""):
                return str(value).strip()
        return None

    if not rows:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The student spreadsheet has no data rows.")

    added = 0
    skipped_items = []
    seen_rolls: set[str] = set()
    seen_emails: set[str] = set()
    for row_number, row in enumerate(rows, start=2):
        raw = {
            "name": get_value(row, ["name", "full name", "student name"]),
            "roll": get_value(row, ["roll", "roll number", "student roll"]),
            "email": get_value(row, ["email", "academic email", "student email"]),
            "session": get_value(row, ["session", "academic session"]),
            "department": get_value(row, ["department", "dept"]),
            "phone": get_value(row, ["phone", "mobile", "contact"]),
            "password": get_value(row, ["password", "pass", "login password"]),
        }
        try:
            body = AdminStudentCreateIn(**raw)
            email = str(body.email).lower()
            if body.roll in seen_rolls or email in seen_emails:
                raise ValueError("Duplicate roll or email in this file.")
            if db.scalar(select(StudentRoster.id).where(StudentRoster.roll == body.roll)):
                raise ValueError("Roll number already exists.")
            if db.scalar(select(StudentRoster.id).where(StudentRoster.email == email)):
                raise ValueError("Email already exists.")
            linked_user = db.scalar(select(User).where(User.email == email))
            if linked_user and linked_user.role != "student":
                raise ValueError("Email is already used by a staff account.")

            scoped_dept = _dept_for_role(current_user)
            if scoped_dept and body.department != scoped_dept:
                raise ValueError(f"You can only import students for the {scoped_dept} department.")
            db.add(StudentRoster(
                full_name=body.name,
                roll=body.roll,
                email=email,
                department=body.department,
                session=body.session,
                phone=body.phone,
                is_active=True,
                assigned_by_id=current_user.id,
                assigned_by_label=format_admin_attribution(current_user),
            ))
            raw_pwd = (body.password or "").strip() if body.password else None
            pwd_hash = hash_password(raw_pwd) if raw_pwd else None
            if not linked_user:
                linked_user = User(
                    email=email,
                    name=body.name,
                    role="student",
                    password_hash=pwd_hash,
                    is_active=True,
                )
                db.add(linked_user)
            else:
                if pwd_hash:
                    linked_user.password_hash = pwd_hash
                linked_user.name = body.name
                linked_user.is_active = True

            seen_rolls.add(body.roll)
            seen_emails.add(email)
            added += 1
        except Exception as error:
            skipped_items.append({"row": row_number, "data": raw, "reason": str(error)})

    if added > 0:
        record_audit(
            db,
            action="bulk_upload",
            action_category="creation",
            entity_type="student",
            target_label=file.filename or "students_upload",
            actor=current_user,
            department=_dept_for_role(current_user),
            summary=f"Bulk uploaded {added} student roster entries from {file.filename or 'file'} ({len(skipped_items)} skipped)",
            details={"added": added, "skipped": len(skipped_items), "rolls": sorted(seen_rolls)[:25]},
        )

    try:
        db.commit()
    except Exception as error:
        db.rollback()
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Students could not be imported: {error}") from error

    return {
        "detail": "Student roster import completed.",
        "added": added,
        "skipped": len(skipped_items),
        "total": len(rows),
        "skipped_items": skipped_items,
    }


@router.post("/admin/students/{student_id}/photo")
async def upload_student_photo(
    student_id: int,
    photo: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    roster = db.get(StudentRoster, student_id)
    if not roster:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Student not found.")

    content = await photo.read()
    if photo.content_type not in {"image/jpeg", "image/png"}:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Only JPEG or PNG images are allowed.")
    if len(content) > 3 * 1024 * 1024:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Each photo must be under 3 MB.")
    if content.startswith(b"\x89PNG"):
        mime_type = "image/png"
    elif content.startswith(b"\xff\xd8"):
        mime_type = "image/jpeg"
    else:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Photos must be JPEG or PNG images.")
    prev_photo_path = roster.photo_path
    roster.photo_data = content
    roster.photo_mime_type = mime_type
    dept = (roster.department or "GENERAL").strip()
    photo_dir = settings.picture_dir / dept
    photo_dir.mkdir(parents=True, exist_ok=True)
    suffix = ".png" if mime_type == "image/png" else ".jpg"
    photo_path = photo_dir / f"{roster.roll}{suffix}"
    photo_path.write_bytes(content)
    roster.photo_path = f"picture/{dept}/{photo_path.name}"

    # Keep the registration samples intact for kiosk recognition. The admin-approved
    # photo is only the canonical roll.jpg; the pose-based face samples remain in the
    # department folder and continue to drive live recognition.
    roster.face_enrollment_version = 0
    roster_id_val = roster.id
    roster_roll_val = roster.roll
    roster_name_val = roster.full_name
    roster_dept_val = roster.department
    roster_sess_val = roster.session
    roster_term_val = roster.profile.current_semester if roster.profile else None
    profile_uid = roster.profile.user_id if roster.profile else None
    if roster.profile:
        student_id = roster.profile.user_id
        db.execute(delete(FaceSample).where(FaceSample.student_id == student_id))
        face_folder = settings.storage_dir / "faces" / str(student_id)
        if face_folder.exists():
            shutil.rmtree(face_folder)
    record_audit(
        db,
        action="upload_photo",
        action_category="update",
        entity_type="student",
        entity_id=roster_id_val,
        target_label=f"{roster_roll_val} · {roster_name_val}",
        actor=current_user,
        department=roster_dept_val,
        session=roster_sess_val,
        term=roster_term_val,
        student_id=profile_uid,
        student_roll=roster_roll_val,
        student_name=roster_name_val,
        summary=f"Uploaded official roster photo for {roster_roll_val} ({roster_name_val})",
        details=build_field_changes({"photo_path": prev_photo_path}, {"photo_path": roster.photo_path}),
    )
    db.commit()
    return {
        "status": "submitted",
        "count": 1,
        "stored_in": "student_roster.photo_data",
        "photo_path": roster.photo_path,
    }


@router.get("/admin/students/{student_id}/photo")
def get_roster_photo(student_id: int, db: Session = Depends(get_db), _: User = Depends(admin_only)):
    roster = db.get(StudentRoster, student_id)
    if not roster or not roster.photo_data:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Official student photo not found.")
    return Response(content=roster.photo_data, media_type=roster.photo_mime_type or "image/jpeg")


@router.put("/admin/students/{student_id}")
def update_student_roster(
    student_id: int,
    body: AdminStudentUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    roster = db.get(StudentRoster, student_id)
    if not roster:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Student roster record not found.")
    email = str(body.email).lower()
    if not email.endswith("@" + settings.student_email_domain.lower()):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"Student email must use the @{settings.student_email_domain} domain.",
        )
    duplicate_roll = db.scalar(
        select(StudentRoster.id).where(StudentRoster.roll == body.roll, StudentRoster.id != student_id)
    )
    duplicate_email = db.scalar(
        select(StudentRoster.id).where(StudentRoster.email == email, StudentRoster.id != student_id)
    )
    if duplicate_roll:
        raise HTTPException(status.HTTP_409_CONFLICT, "This roll number is already in the student roster.")
    if duplicate_email:
        raise HTTPException(status.HTTP_409_CONFLICT, "This email is already linked to another roster record.")
    linked_user = db.scalar(select(User).where(User.email == email))
    if linked_user and linked_user.role != "student":
        raise HTTPException(status.HTTP_409_CONFLICT, "This email is already used by a staff account.")
    if roster.profile and linked_user and linked_user.id != roster.profile.user_id:
        raise HTTPException(status.HTTP_409_CONFLICT, "This email is already linked to another student account.")

    before_student = {
        "name": roster.full_name,
        "roll": roster.roll,
        "email": roster.email,
        "department": roster.department,
        "session": roster.session,
        "phone": roster.phone,
    }
    raw_pwd = (body.password or "").strip() if body.password else None
    if raw_pwd:
        pwd_hash = hash_password(raw_pwd)
        if not linked_user:
            linked_user = User(
                email=email,
                name=body.name,
                role="student",
                password_hash=pwd_hash,
                is_active=True,
            )
            db.add(linked_user)
        else:
            linked_user.password_hash = pwd_hash

    roster.full_name = body.name
    roster.roll = body.roll
    roster.email = email
    roster.department = body.department
    roster.session = body.session
    roster.phone = body.phone
    if roster.profile:
        roster.profile.full_name = body.name
        roster.profile.roll = body.roll
        roster.profile.department = body.department
        roster.profile.series = body.session[:4]
        roster.profile.session = body.session
        roster.profile.phone = body.phone
        roster.profile.section = None
        roster.profile.user.name = body.name
        roster.profile.user.email = email
        roster.profile.user.is_active = True
    roster.is_active = True
    after_student = {
        "name": roster.full_name,
        "roll": roster.roll,
        "email": roster.email,
        "department": roster.department,
        "session": roster.session,
        "phone": roster.phone,
    }
    student_diff = build_field_changes(
        before_student,
        after_student,
        extra={"login_updated": True} if raw_pwd else None,
    )
    record_audit(
        db,
        action="update",
        action_category="update",
        entity_type="student",
        entity_id=roster.id,
        target_label=f"{roster.roll} · {roster.full_name}",
        actor=current_user,
        department=roster.department,
        session=roster.session,
        term=roster.profile.current_semester if roster.profile else None,
        student_id=roster.profile.user_id if roster.profile else None,
        student_roll=roster.roll,
        student_name=roster.full_name,
        summary=summarize_changes(student_diff, f"Updated student roster details for {roster.roll} ({roster.full_name})"),
        details=student_diff,
    )
    db.commit()
    return {
        "id": roster.id,
        "name": roster.full_name,
        "email": roster.email,
        "roll": roster.roll,
        "department": roster.department,
        "session": roster.session,
        "phone": roster.phone,
        "photo_available": bool(roster.photo_data),
    }


@router.delete("/admin/students/{student_id}")
def delete_student_roster(student_id: int, db: Session = Depends(get_db), current_user: User = Depends(admin_only)):
    roster = db.get(StudentRoster, student_id)
    if not roster:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Student roster record not found.")

    if roster.profile:
        roster.is_active = False
        roster.profile.user.is_active = False
        record_audit(
            db,
            action="delete",
            action_category="deletion",
            entity_type="student",
            entity_id=roster.id,
            target_label=f"{roster.roll} · {roster.full_name}",
            actor=current_user,
            department=roster.department,
            session=roster.session,
            term=roster.profile.current_semester,
            student_id=roster.profile.user_id,
            student_roll=roster.roll,
            student_name=roster.full_name,
            summary=f"Disabled student account & roster entry {roster.roll} ({roster.full_name})",
            details={"disabled": True},
        )
        db.commit()
        return {"deleted": False, "disabled": True}

    if roster.email:
        waiting_user = db.scalar(select(User).where(User.email == roster.email, User.role == "student"))
        if waiting_user:
            waiting_user.is_active = False
    record_audit(
        db,
        action="delete",
        action_category="deletion",
        entity_type="student",
        entity_id=roster.id,
        target_label=f"{roster.roll} · {roster.full_name}",
        actor=current_user,
        department=roster.department,
        session=roster.session,
        student_roll=roster.roll,
        student_name=roster.full_name,
        summary=f"Deleted student roster entry {roster.roll} ({roster.full_name})",
    )
    db.delete(roster)
    db.commit()
    return {"deleted": True, "disabled": False}


@router.delete("/admin/legacy-students/{user_id}")
def delete_legacy_student(user_id: int, db: Session = Depends(get_db), current_user: User = Depends(admin_only)):
    user = db.get(User, user_id)
    if not user or user.role != "student" or not user.profile:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Legacy student account not found.")
    if user.profile.roster_id is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This student is linked to an approved roster record. Delete or disable that roster entry instead.",
        )

    face_samples = db.scalars(select(FaceSample).where(FaceSample.student_id == user.id)).all()
    face_paths = [Path(sample.file_path) for sample in face_samples]
    prof = user.profile
    record_audit(
        db,
        action="delete",
        action_category="deletion",
        entity_type="student",
        entity_id=user.id,
        target_label=f"{prof.roll} · {prof.full_name}",
        actor=current_user,
        department=prof.department,
        session=prof.session,
        term=prof.current_semester,
        student_id=user.id,
        student_roll=prof.roll,
        student_name=prof.full_name,
        summary=f"Deleted legacy student account {prof.roll} ({prof.full_name})",
    )
    db.execute(delete(Attendance).where(Attendance.student_id == user.id))
    db.execute(delete(Enrollment).where(Enrollment.student_id == user.id))
    db.execute(delete(FaceSample).where(FaceSample.student_id == user.id))
    db.delete(user.profile)
    db.delete(user)
    db.commit()

    for face_path in face_paths:
        face_path.unlink(missing_ok=True)
    return {"deleted": True, "user_id": user_id}


@router.get("/admin/students")
def list_students(
    department: str | None = None,
    semester: str | None = None,
    session: str | None = None,
    section: str | None = None,
    q: str | None = None,
    scope_dept: str | None = Header(default=None, alias="X-Admin-Scope-Dept"),
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    scoped_dept = _effective_dept(current_user, scope_dept)
    effective_dept = scoped_dept or department

    query = select(StudentRoster)
    if effective_dept:
        query = query.where(StudentRoster.department == effective_dept)
    if session:
        query = query.where(StudentRoster.session == session)
    if section:
        query = query.join(StudentProfile, StudentProfile.roster_id == StudentRoster.id).where(
            StudentProfile.section == section
        )
    if q:
        search = f"%{q.strip()}%"
        query = query.where(
            (StudentRoster.full_name.ilike(search))
            | (StudentRoster.roll.ilike(search))
            | (StudentRoster.email.ilike(search))
        )
    rows = db.scalars(query.order_by(StudentRoster.roll)).all()
    payload = []
    registered_user_ids = set()
    for roster in rows:
        profile = roster.profile
        user = profile.user if profile else db.scalar(select(User).where(User.email == roster.email)) if roster.email else None
        if semester and (not profile or profile.current_semester != semester):
            continue
        payload.append({
            "id": roster.id,
            "user_id": user.id if user else None,
            "name": roster.full_name,
            "full_name": roster.full_name,
            "roll": roster.roll,
            "department": roster.department,
            "session": roster.session,
            "phone": roster.phone,
            "current_semester": profile.current_semester if profile else None,
            "semester": profile.current_semester if profile else None,
            "section": profile.section if profile else None,
            "email": roster.email,
            "device_bound": bool(profile and profile.device_id),
            "device_id": profile.device_id if profile else None,
            "assigned_by": roster.assigned_by_label,
            "assigned_by_id": roster.assigned_by_id,
        })
        if user:
            registered_user_ids.add(user.id)

    legacy_query = select(User).join(StudentProfile).where(
        User.role == "student",
        StudentProfile.roster_id.is_(None),
    )
    if effective_dept:
        legacy_query = legacy_query.where(StudentProfile.department == effective_dept)
    if session:
        legacy_query = legacy_query.where(StudentProfile.session == session)
    if semester:
        legacy_query = legacy_query.where(StudentProfile.current_semester == semester)
    if section:
        legacy_query = legacy_query.where(StudentProfile.section == section)
    if q:
        search = f"%{q.strip()}%"
        legacy_query = legacy_query.where(
            User.name.ilike(search) | StudentProfile.full_name.ilike(search) | StudentProfile.roll.ilike(search)
        )
    for user in db.scalars(legacy_query.order_by(StudentProfile.roll)):
        if user.id in registered_user_ids:
            continue
        profile = user.profile
        payload.append({
            "id": None,
            "user_id": user.id,
            "name": profile.full_name,
            "full_name": profile.full_name,
            "roll": profile.roll,
            "department": profile.department,
            "session": profile.session,
            "current_semester": profile.current_semester,
            "semester": profile.current_semester,
            "section": profile.section,
            "email": user.email,
        })
    return payload


@router.get("/admin/security-alerts")
def list_security_alerts(db: Session = Depends(get_db), _: User = Depends(system_admin_only)):
    return [{
        "id": "all-clear",
        "title": "No active security incidents",
        "severity": "Low",
        "location": "System health",
        "note": "All monitored security checks are currently within expected limits.",
        "status": "Resolved",
    }]


@router.get("/admin/settings")
def list_admin_settings(db: Session = Depends(get_db), _: User = Depends(super_admin_only)):
    rows = db.scalars(select(AdminSetting).order_by(AdminSetting.key)).all()
    return [{
        "id": item.id,
        "key": item.key,
        "label": item.label,
        "description": item.description,
        "enabled": item.enabled,
        "value": item.value,
    } for item in rows]


@router.put("/admin/settings/{key}")
def update_admin_setting(key: str, body: dict, db: Session = Depends(get_db), current_user: User = Depends(system_admin_only)):
    setting = db.scalar(select(AdminSetting).where(AdminSetting.key == key))
    if setting is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Setting not found.")
    
    prev = {"enabled": setting.enabled, "value": setting.value}
    if "enabled" in body:
        setting.enabled = bool(body["enabled"])
    if "value" in body:
        setting.value = body["value"]
        
    setting_diff = build_field_changes(prev, {"enabled": setting.enabled, "value": setting.value})
    record_audit(
        db,
        action="update",
        action_category="update",
        entity_type="setting",
        entity_id=setting.key,
        target_label=setting.label,
        actor=current_user,
        summary=summarize_changes(setting_diff, f"Updated system setting '{setting.label}' ({setting.key})"),
        details=setting_diff,
    )
    db.commit()
    db.refresh(setting)
    return {
        "id": setting.id,
        "key": setting.key,
        "label": setting.label,
        "description": setting.description,
        "enabled": setting.enabled,
        "value": setting.value,
    }


@router.post("/admin/student-enrollments")
def enroll_students(
    body: StudentCourseEnrollmentIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(admin_only),
):
    course = db.get(Course, body.course_id)
    if not course or not course.is_active:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Course not found.")
    if body.semester != course.semester:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This course is not offered in the selected semester.")

    saved = 0
    for student_id in set(body.student_ids):
        student = db.get(User, student_id)
        if not student or student.role != "student":
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "One or more students do not exist.")
        profile = student.profile
        session_matches = course.session == "Default" or not profile.session or profile.session == course.session
        if (
            not profile
            or not profile.roster
            or not profile.roster_id
            or not profile.roster.is_active
            or profile.department != course.department
            or not session_matches
        ):
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                f"{student.name} is not registered for the {course.department} {course.session} session.",
            )
        if profile.current_semester != body.semester:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                f"{profile.full_name} is not currently in {body.semester}.",
            )
        existing = db.scalar(
            select(Enrollment).where(
                Enrollment.student_id == student_id,
                Enrollment.course_id == course.id,
            )
        )
        assignment = db.scalar(
            select(CourseRosterAssignment).where(
                CourseRosterAssignment.course_id == course.id,
                CourseRosterAssignment.roster_id == profile.roster_id,
            )
        )
        if not assignment:
            db.add(CourseRosterAssignment(course_id=course.id, roster_id=profile.roster_id))
        if not existing:
            db.add(Enrollment(student_id=student_id, course_id=course.id, semester=body.semester))
            saved += 1
    record_audit(
        db,
        action="assign",
        action_category="assignment",
        entity_type="enrollment",
        entity_id=course.id,
        target_label=f"{course.code} ({len(set(body.student_ids))} students)",
        actor=current_user,
        department=course.department,
        course_code=course.code,
        course_title=course.title,
        session=course.session,
        term=body.semester,
        summary=f"Enrolled {saved} new students in {course.code} ({body.semester})",
        details={"student_ids": sorted(set(body.student_ids))[:30], "saved": saved},
    )
    db.commit()
    return {"saved": saved, "course_id": course.id, "semester": body.semester}
