import csv
import io
import json
from datetime import datetime, time
from typing import Iterable

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from ..database import get_db
from ..models import (
    AuditLog,
    ClassRoutine,
    Course,
    DepartmentKiosk,
    StudentProfile,
    StudentRoster,
    TeacherProfile,
    User,
)
from ..schemas import ACADEMIC_SESSIONS, SEMESTERS
from ..security import get_current_user

router = APIRouter(prefix="/api/admin/audit-logs", tags=["audit-logs"])


def require_super_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "super_admin":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Only the Super Administrator can view audit logs.",
        )
    return user


CANONICAL_ACTION_CATEGORIES = [
    "creation",
    "update",
    "deletion",
    "login",
    "logout",
    "assignment",
    "approval",
    "attendance",
    "security",
]

CANONICAL_ACTIONS = [
    "login",
    "logout",
    "switch_dashboard",
    "create",
    "update",
    "delete",
    "archive",
    "restore",
    "bulk_upload",
    "assign",
    "unassign",
    "approve",
    "reject",
    "mark_attendance",
    "reset_device",
    "upload_photo",
    "face_enroll",
    "password_reset_request",
    "password_reset",
    "bootstrap_admin",
]

CANONICAL_ENTITY_TYPES = [
    "auth",
    "course",
    "routine",
    "teacher",
    "student",
    "enrollment",
    "schedule_request",
    "class_session",
    "attendance",
    "device",
    "kiosk",
    "setting",
]

CANONICAL_ROLES = [
    "super_admin",
    "system_admin",
    "admin",
    "eee_system_admin",
    "eee_admin",
    "teacher",
    "student",
    "kiosk",
]

SORT_COLUMNS = {
    "created_at": AuditLog.created_at,
    "action": AuditLog.action,
    "action_category": AuditLog.action_category,
    "actor_name": AuditLog.actor_name,
    "actor_role": AuditLog.actor_role,
    "entity_type": AuditLog.entity_type,
    "department": AuditLog.department,
    "course_code": AuditLog.course_code,
    "session": AuditLog.session,
    "term": AuditLog.term,
    "teacher_name": AuditLog.teacher_name,
    "student_roll": AuditLog.student_roll,
    "status": AuditLog.status,
}


def _split_multi(values: Iterable[str] | None) -> list[str]:
    if not values:
        return []
    seen: list[str] = []
    seen_lower: set[str] = set()
    for raw in values:
        if raw is None:
            continue
        for part in str(raw).split(","):
            clean = part.strip()
            if not clean:
                continue
            key = clean.casefold()
            if key not in seen_lower:
                seen_lower.add(key)
                seen.append(clean)
    return seen


def _parse_iso_date(raw: str, field_name: str) -> datetime:
    try:
        parsed = datetime.strptime(raw.strip(), "%Y-%m-%d")
        return parsed
    except ValueError as exc:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"Invalid {field_name} '{raw}'. Use YYYY-MM-DD format.",
        ) from exc


def _build_filter_conditions(
    *,
    q: str | None = None,
    date: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    department: list[str] | None = None,
    course: list[str] | None = None,
    session: list[str] | None = None,
    term: list[str] | None = None,
    semester: list[str] | None = None,
    teacher: list[str] | None = None,
    student: list[str] | None = None,
    action: list[str] | None = None,
    action_category: list[str] | None = None,
    actor_role: list[str] | None = None,
    entity_type: list[str] | None = None,
    status_filter: list[str] | None = None,
) -> list:
    conditions = []

    if date and date.strip():
        day = _parse_iso_date(date, "date").date()
        conditions.append(AuditLog.created_at >= datetime.combine(day, time.min))
        conditions.append(AuditLog.created_at <= datetime.combine(day, time.max))
    else:
        if date_from and date_from.strip():
            start_day = _parse_iso_date(date_from, "date_from").date()
            conditions.append(AuditLog.created_at >= datetime.combine(start_day, time.min))
        if date_to and date_to.strip():
            end_day = _parse_iso_date(date_to, "date_to").date()
            conditions.append(AuditLog.created_at <= datetime.combine(end_day, time.max))

    depts = _split_multi(department)
    if depts:
        conditions.append(func.upper(func.trim(AuditLog.department)).in_([d.upper() for d in depts]))

    courses = _split_multi(course)
    if courses:
        conditions.append(func.upper(func.trim(AuditLog.course_code)).in_([c.upper() for c in courses]))

    sessions = _split_multi(session)
    if sessions:
        conditions.append(func.trim(AuditLog.session).in_(sessions))

    terms = _split_multi([*(term or []), *(semester or [])])
    if terms:
        conditions.append(func.trim(AuditLog.term).in_(terms))

    teachers = _split_multi(teacher)
    if teachers:
        t_ors = []
        for item in teachers:
            if item.isdigit():
                tid = int(item)
                t_ors.append(AuditLog.teacher_id == tid)
                t_ors.append(and_(AuditLog.actor_role == "teacher", AuditLog.actor_id == tid))
            else:
                low = item.casefold()
                t_ors.append(func.lower(func.trim(AuditLog.teacher_name)) == low)
                t_ors.append(and_(AuditLog.actor_role == "teacher", func.lower(func.trim(AuditLog.actor_name)) == low))
                t_ors.append(and_(AuditLog.actor_role == "teacher", func.lower(func.trim(AuditLog.actor_email)) == low))
        conditions.append(or_(*t_ors))

    students = _split_multi(student)
    if students:
        s_ors = []
        for item in students:
            if item.isdigit() and len(item) < 7:
                sid = int(item)
                s_ors.append(AuditLog.student_id == sid)
                s_ors.append(and_(AuditLog.actor_role == "student", AuditLog.actor_id == sid))
                s_ors.append(func.lower(func.trim(AuditLog.student_roll)) == item.casefold())
            else:
                low = item.casefold()
                s_ors.append(func.lower(func.trim(AuditLog.student_roll)) == low)
                s_ors.append(func.lower(func.trim(AuditLog.student_name)) == low)
                s_ors.append(and_(AuditLog.actor_role == "student", func.lower(func.trim(AuditLog.actor_email)) == low))
        conditions.append(or_(*s_ors))

    actions = _split_multi(action)
    if actions:
        conditions.append(func.lower(func.trim(AuditLog.action)).in_([a.casefold() for a in actions]))

    categories = _split_multi(action_category)
    if categories:
        conditions.append(func.lower(func.trim(AuditLog.action_category)).in_([c.casefold() for c in categories]))

    roles = _split_multi(actor_role)
    if roles:
        role_ors = []
        for r in roles:
            rl = r.casefold()
            if rl == "dept_admin":
                role_ors.append(AuditLog.actor_role.in_(["admin", "system_admin", "eee_admin", "eee_system_admin"]))
                role_ors.append(and_(AuditLog.actor_role.like("%_admin"), AuditLog.actor_role != "super_admin"))
            else:
                role_ors.append(func.lower(func.trim(AuditLog.actor_role)) == rl)
        conditions.append(or_(*role_ors))

    entities = _split_multi(entity_type)
    if entities:
        conditions.append(func.lower(func.trim(AuditLog.entity_type)).in_([e.casefold() for e in entities]))

    statuses = _split_multi(status_filter)
    if statuses:
        conditions.append(func.lower(func.trim(AuditLog.status)).in_([s.casefold() for s in statuses]))

    if q and q.strip():
        needle = f"%{q.strip()}%"
        conditions.append(
            or_(
                AuditLog.summary.ilike(needle),
                AuditLog.actor_name.ilike(needle),
                AuditLog.actor_email.ilike(needle),
                AuditLog.actor_role.ilike(needle),
                AuditLog.action.ilike(needle),
                AuditLog.action_category.ilike(needle),
                AuditLog.entity_type.ilike(needle),
                AuditLog.target_label.ilike(needle),
                AuditLog.department.ilike(needle),
                AuditLog.course_code.ilike(needle),
                AuditLog.course_title.ilike(needle),
                AuditLog.session.ilike(needle),
                AuditLog.term.ilike(needle),
                AuditLog.teacher_name.ilike(needle),
                AuditLog.student_name.ilike(needle),
                AuditLog.student_roll.ilike(needle),
                AuditLog.details.ilike(needle),
                AuditLog.ip_address.ilike(needle),
            )
        )

    return conditions


def _serialize_log(row: AuditLog) -> dict:
    parsed_details = None
    if row.details:
        try:
            parsed_details = json.loads(row.details)
        except ValueError:
            parsed_details = row.details
    return {
        "id": row.id,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "action": row.action,
        "action_category": row.action_category,
        "actor_id": row.actor_id,
        "actor_name": row.actor_name,
        "actor_email": row.actor_email,
        "actor_role": row.actor_role,
        "entity_type": row.entity_type,
        "entity_id": row.entity_id,
        "target_label": row.target_label,
        "department": row.department,
        "course_code": row.course_code,
        "course_title": row.course_title,
        "session": row.session,
        "term": row.term,
        "teacher_id": row.teacher_id,
        "teacher_name": row.teacher_name,
        "student_id": row.student_id,
        "student_roll": row.student_roll,
        "student_name": row.student_name,
        "summary": row.summary,
        "details": parsed_details,
        "ip_address": row.ip_address,
        "status": row.status,
    }


def _csv_safe(value: object) -> str:
    if value is None:
        return ""
    text = str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


@router.get("")
def list_audit_logs(
    q: str | None = None,
    date: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    department: list[str] | None = Query(None),
    course: list[str] | None = Query(None),
    session: list[str] | None = Query(None),
    term: list[str] | None = Query(None),
    semester: list[str] | None = Query(None),
    teacher: list[str] | None = Query(None),
    student: list[str] | None = Query(None),
    action: list[str] | None = Query(None),
    action_category: list[str] | None = Query(None),
    actor_role: list[str] | None = Query(None),
    entity_type: list[str] | None = Query(None),
    status_filter: list[str] | None = Query(None, alias="status"),
    sort_by: str = "created_at",
    sort_dir: str = "desc",
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
    db: Session = Depends(get_db),
    _: User = Depends(require_super_admin),
):
    """Strictly read-only audit log query with single & multi-criteria group filtering."""
    conditions = _build_filter_conditions(
        q=q,
        date=date,
        date_from=date_from,
        date_to=date_to,
        department=department,
        course=course,
        session=session,
        term=term,
        semester=semester,
        teacher=teacher,
        student=student,
        action=action,
        action_category=action_category,
        actor_role=actor_role,
        entity_type=entity_type,
        status_filter=status_filter,
    )

    total = db.scalar(select(func.count(AuditLog.id)).where(*conditions)) or 0

    category_rows = db.execute(
        select(AuditLog.action_category, func.count(AuditLog.id))
        .where(*conditions)
        .group_by(AuditLog.action_category)
    ).all()
    category_counts = {cat: count for cat, count in category_rows if cat}

    sort_col = SORT_COLUMNS.get(sort_by, AuditLog.created_at)
    is_asc = sort_dir.strip().lower() == "asc"
    order_clauses = (
        [sort_col.asc(), AuditLog.id.asc()] if is_asc else [sort_col.desc(), AuditLog.id.desc()]
    )

    offset = (page - 1) * page_size
    rows = db.scalars(
        select(AuditLog)
        .where(*conditions)
        .order_by(*order_clauses)
        .offset(offset)
        .limit(page_size)
    ).all()

    total_pages = max(1, (total + page_size - 1) // page_size)
    return {
        "read_only": True,
        "items": [_serialize_log(row) for row in rows],
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "summary_counts": {
            "total": total,
            "creation": category_counts.get("creation", 0),
            "update": category_counts.get("update", 0),
            "deletion": category_counts.get("deletion", 0),
            "login": category_counts.get("login", 0),
            "logout": category_counts.get("logout", 0),
            "assignment": category_counts.get("assignment", 0),
            "approval": category_counts.get("approval", 0),
            "attendance": category_counts.get("attendance", 0),
            "security": category_counts.get("security", 0),
        },
    }


@router.get("/filters")
def get_audit_filter_options(
    db: Session = Depends(get_db),
    _: User = Depends(require_super_admin),
):
    """Return merged live values from system records and recorded audit logs for UI filters."""
    dept_set: set[str] = {"CSE", "EEE"}
    for val in db.scalars(select(DepartmentKiosk.dept_code)).all():
        if val:
            dept_set.add(val.strip().upper())
    for val in db.scalars(select(Course.department).distinct()).all():
        if val:
            dept_set.add(val.strip().upper())
    for val in db.scalars(select(TeacherProfile.department).distinct()).all():
        if val:
            dept_set.add(val.strip().upper())
    for val in db.scalars(select(StudentRoster.department).distinct()).all():
        if val:
            dept_set.add(val.strip().upper())
    for val in db.scalars(select(AuditLog.department).distinct()).all():
        if val:
            dept_set.add(val.strip().upper())

    course_map: dict[str, dict] = {}
    for code, title, dept, sem, sess in db.execute(
        select(Course.code, Course.title, Course.department, Course.semester, Course.session)
    ).all():
        if not code:
            continue
        norm = code.strip().upper()
        if norm not in course_map:
            course_map[norm] = {
                "code": norm,
                "title": title,
                "department": dept,
                "term": sem,
                "session": sess,
            }
    for code, title, dept, sem, sess in db.execute(
        select(AuditLog.course_code, AuditLog.course_title, AuditLog.department, AuditLog.term, AuditLog.session).distinct()
    ).all():
        if not code:
            continue
        norm = code.strip().upper()
        if norm not in course_map:
            course_map[norm] = {
                "code": norm,
                "title": title,
                "department": dept,
                "term": sem,
                "session": sess,
            }

    session_set: set[str] = set(ACADEMIC_SESSIONS)
    for model_col in (Course.session, StudentRoster.session, ClassRoutine.session, AuditLog.session):
        for val in db.scalars(select(model_col).distinct()).all():
            if val and val.strip():
                session_set.add(val.strip())

    term_set: set[str] = set(SEMESTERS)
    for model_col in (Course.semester, StudentProfile.current_semester, ClassRoutine.semester, AuditLog.term):
        for val in db.scalars(select(model_col).distinct()).all():
            if val and val.strip():
                term_set.add(val.strip())

    teacher_map: dict[str, dict] = {}
    for uid, name, dept, email in db.execute(
        select(TeacherProfile.user_id, TeacherProfile.name, TeacherProfile.department, TeacherProfile.email)
    ).all():
        if not name:
            continue
        key = name.strip().casefold()
        teacher_map[key] = {
            "id": uid,
            "name": name.strip(),
            "department": dept,
            "email": email,
        }
    for tid, tname, dept in db.execute(
        select(AuditLog.teacher_id, AuditLog.teacher_name, AuditLog.department).distinct()
    ).all():
        if not tname:
            continue
        key = tname.strip().casefold()
        if key not in teacher_map:
            teacher_map[key] = {
                "id": tid,
                "name": tname.strip(),
                "department": dept,
                "email": None,
            }

    student_map: dict[str, dict] = {}
    for roll, full_name, dept, sess in db.execute(
        select(StudentRoster.roll, StudentRoster.full_name, StudentRoster.department, StudentRoster.session)
    ).all():
        if not roll:
            continue
        key = roll.strip().upper()
        student_map[key] = {
            "roll": key,
            "name": (full_name or "").strip(),
            "department": dept,
            "session": sess,
        }
    for sid, sroll, sname, dept, sess in db.execute(
        select(
            AuditLog.student_id,
            AuditLog.student_roll,
            AuditLog.student_name,
            AuditLog.department,
            AuditLog.session,
        ).distinct()
    ).all():
        ident = (sroll or sname or "").strip()
        if not ident:
            continue
        key = ident.upper()
        if key not in student_map:
            student_map[key] = {
                "id": sid,
                "roll": sroll.strip() if sroll else None,
                "name": sname.strip() if sname else None,
                "department": dept,
                "session": sess,
            }

    recorded_actions = {a for a in db.scalars(select(AuditLog.action).distinct()).all() if a}
    recorded_categories = {c for c in db.scalars(select(AuditLog.action_category).distinct()).all() if c}
    recorded_roles = {r for r in db.scalars(select(AuditLog.actor_role).distinct()).all() if r}
    recorded_entities = {e for e in db.scalars(select(AuditLog.entity_type).distinct()).all() if e}

    return {
        "departments": sorted(dept_set),
        "courses": sorted(course_map.values(), key=lambda c: c["code"]),
        "sessions": sorted(session_set, reverse=True),
        "terms": sorted(term_set),
        "teachers": sorted(teacher_map.values(), key=lambda t: t["name"].casefold()),
        "students": sorted(student_map.values(), key=lambda s: (s.get("roll") or s.get("name") or "").casefold()),
        "actions": sorted(set(CANONICAL_ACTIONS) | recorded_actions),
        "action_categories": sorted(set(CANONICAL_ACTION_CATEGORIES) | recorded_categories),
        "actor_roles": sorted(set(CANONICAL_ROLES) | recorded_roles),
        "entity_types": sorted(set(CANONICAL_ENTITY_TYPES) | recorded_entities),
    }


@router.get("/export")
def export_audit_logs_csv(
    q: str | None = None,
    date: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    department: list[str] | None = Query(None),
    course: list[str] | None = Query(None),
    session: list[str] | None = Query(None),
    term: list[str] | None = Query(None),
    semester: list[str] | None = Query(None),
    teacher: list[str] | None = Query(None),
    student: list[str] | None = Query(None),
    action: list[str] | None = Query(None),
    action_category: list[str] | None = Query(None),
    actor_role: list[str] | None = Query(None),
    entity_type: list[str] | None = Query(None),
    status_filter: list[str] | None = Query(None, alias="status"),
    db: Session = Depends(get_db),
    _: User = Depends(require_super_admin),
):
    """Export filtered audit logs as a read-only CSV snapshot."""
    conditions = _build_filter_conditions(
        q=q,
        date=date,
        date_from=date_from,
        date_to=date_to,
        department=department,
        course=course,
        session=session,
        term=term,
        semester=semester,
        teacher=teacher,
        student=student,
        action=action,
        action_category=action_category,
        actor_role=actor_role,
        entity_type=entity_type,
        status_filter=status_filter,
    )
    rows = db.scalars(
        select(AuditLog)
        .where(*conditions)
        .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .limit(5000)
    ).all()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([
        "ID",
        "Timestamp",
        "Category",
        "Action",
        "Status",
        "Actor Name",
        "Actor Email",
        "Actor Role",
        "Entity Type",
        "Target",
        "Department",
        "Course",
        "Session",
        "Term",
        "Teacher",
        "Student Roll",
        "Student Name",
        "Summary",
        "IP Address",
    ])
    for row in rows:
        writer.writerow([
            row.id,
            row.created_at.isoformat() if row.created_at else "",
            _csv_safe(row.action_category),
            _csv_safe(row.action),
            _csv_safe(row.status),
            _csv_safe(row.actor_name),
            _csv_safe(row.actor_email),
            _csv_safe(row.actor_role),
            _csv_safe(row.entity_type),
            _csv_safe(row.target_label),
            _csv_safe(row.department),
            _csv_safe(row.course_code),
            _csv_safe(row.session),
            _csv_safe(row.term),
            _csv_safe(row.teacher_name),
            _csv_safe(row.student_roll),
            _csv_safe(row.student_name),
            _csv_safe(row.summary),
            _csv_safe(row.ip_address),
        ])

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="audit_logs.csv"'},
    )
