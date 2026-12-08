"""Append-only audit logging helpers for system-wide traceability.

Audit entries are only inserted by backend operations and exposed strictly
read-only to the Super Admin API/UI (direct database maintenance remains intact).
"""
from __future__ import annotations

import json
import logging
from datetime import datetime
from typing import Any

from fastapi import Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import database
from .models import AuditLog, StudentProfile, StudentRoster, TeacherProfile, User

logger = logging.getLogger(__name__)

_SENSITIVE_KEY_TOKENS = (
    "password",
    "token",
    "secret",
    "access_code",
    "hash",
    "credential",
    "photo_data",
)

_FIELD_LABELS = {
    "name": "Name",
    "full_name": "Full Name",
    "email": "Email",
    "department": "Department",
    "designation": "Designation",
    "education": "Education",
    "professionalMembership": "Professional Membership",
    "researchFields": "Research Fields",
    "pabxExt": "PABX Ext",
    "phone": "Phone",
    "website": "Website",
    "status": "Status",
    "is_active": "Active Status",
    "picture": "Photo",
    "code": "Course Code",
    "title": "Course Title",
    "semester": "Term / Semester",
    "current_semester": "Term / Semester",
    "course_type": "Course Type",
    "credit": "Credit",
    "session": "Session",
    "section": "Section",
    "teachers": "Assigned Teachers",
    "roll": "Roll",
    "day": "Day",
    "start_time": "Start Time",
    "end_time": "End Time",
    "course_code": "Course Code",
    "course_title": "Course Title",
    "teacher_name": "Teacher",
    "room": "Room",
    "enabled": "Enabled",
    "value": "Value",
    "device_id": "Bound Device",
    "photo_path": "Photo",
    "face_enrollment_version": "Face Enrollment",
}


def _normalize_diff_value(value: Any) -> Any:
    if isinstance(value, str):
        cleaned = value.strip()
        return cleaned if cleaned else None
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value
    if isinstance(value, (list, tuple)):
        return [_normalize_diff_value(item) for item in value]
    return value


def build_field_changes(
    before: dict[str, Any],
    after: dict[str, Any],
    *,
    labels: dict[str, str] | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build a structured previous vs updated diff dictionary for audit log details."""
    label_map = {**_FIELD_LABELS, **(labels or {})}
    changes: list[dict[str, Any]] = []
    previous_snapshot: dict[str, Any] = {}
    updated_snapshot: dict[str, Any] = {}

    for key in dict.fromkeys([*before.keys(), *after.keys()]):
        if any(tok in key.lower() for tok in _SENSITIVE_KEY_TOKENS):
            continue
        old_val = _normalize_diff_value(before.get(key))
        new_val = _normalize_diff_value(after.get(key))
        if old_val != new_val:
            label = label_map.get(key, key.replace("_", " ").title())
            changes.append({
                "field": key,
                "label": label,
                "previous": old_val,
                "updated": new_val,
            })
            previous_snapshot[label] = old_val
            updated_snapshot[label] = new_val

    payload: dict[str, Any] = {
        "changes": changes,
        "previous": previous_snapshot,
        "updated": updated_snapshot,
    }
    if extra:
        sanitized_extra = _sanitize_value(extra)
        if isinstance(sanitized_extra, dict):
            payload.update(sanitized_extra)
    return payload


def summarize_changes(diff: dict[str, Any], fallback: str) -> str:
    """Summarize changed field names cleanly for the main summary text."""
    changes = diff.get("changes") or []
    if not changes:
        return (
            f"{fallback} (password updated)"
            if (diff.get("login_updated") or diff.get("password_updated"))
            else fallback
        )
    names = [str(item.get("label") or item.get("field")) for item in changes[:4]]
    suffix = f" (+{len(changes) - 4} more)" if len(changes) > 4 else ""
    return f"{fallback} ({', '.join(names)}{suffix})"


def _sanitize_value(value: Any, depth: int = 0) -> Any:
    if depth > 4:
        return str(value)[:200]
    if isinstance(value, dict):
        cleaned: dict[str, Any] = {}
        for key, item in value.items():
            key_str = str(key)
            if any(tok in key_str.lower() for tok in _SENSITIVE_KEY_TOKENS):
                continue
            cleaned[key_str] = _sanitize_value(item, depth + 1)
        return cleaned
    if isinstance(value, (list, tuple, set)):
        seq = list(value)
        clipped = [_sanitize_value(item, depth + 1) for item in seq[:50]]
        if len(seq) > 50:
            clipped.append(f"... (+{len(seq) - 50} more)")
        return clipped
    if isinstance(value, (datetime,)):
        return value.isoformat()
    if isinstance(value, (str, int, float, bool)) or value is None:
        if isinstance(value, str) and len(value) > 400:
            return value[:397] + "..."
        return value
    return str(value)[:300]


def infer_department_from_role(role: str | None) -> str | None:
    if not role:
        return None
    clean = role.strip().lower()
    if clean == "super_admin":
        return None
    if clean in {"system_admin", "admin"}:
        return "CSE"
    if clean.endswith("_system_admin"):
        return clean.removesuffix("_system_admin").upper() or None
    if clean.endswith("_admin"):
        return clean.removesuffix("_admin").upper() or None
    return None


def extract_client_ip(request: Request | None) -> str | None:
    if request is None:
        return None
    forwarded = request.headers.get("x-forwarded-for") or request.headers.get("cf-connecting-ip")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    if request.client and request.client.host:
        return str(request.client.host)[:64]
    return None


def _clip(value: Any, limit: int) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    return text[:limit]


def record_audit(
    db: Session | None,
    *,
    action: str,
    action_category: str,
    entity_type: str,
    summary: str,
    actor: User | None = None,
    actor_id: int | None = None,
    actor_name: str | None = None,
    actor_email: str | None = None,
    actor_role: str | None = None,
    entity_id: str | int | None = None,
    target_label: str | None = None,
    department: str | None = None,
    course_code: str | None = None,
    course_title: str | None = None,
    session: str | None = None,
    term: str | None = None,
    teacher_id: int | None = None,
    teacher_name: str | None = None,
    student_id: int | None = None,
    student_roll: str | None = None,
    student_name: str | None = None,
    details: dict | list | str | None = None,
    request: Request | None = None,
    ip_address: str | None = None,
    status: str = "success",
    auto_commit: bool = False,
) -> AuditLog | None:
    """Append an audit log row safely without ever disrupting the primary action."""
    try:
        resolved_actor_id = actor_id if actor_id is not None else (actor.id if actor else None)
        resolved_actor_name = actor_name or (actor.name if actor else None)
        resolved_actor_email = actor_email or (actor.email if actor else None)
        resolved_actor_role = actor_role or (actor.role if actor else None)
        resolved_dept = _clip(department, 40)
        resolved_session = _clip(session, 30)
        resolved_term = _clip(term, 20)
        resolved_teacher_id = teacher_id
        resolved_teacher_name = _clip(teacher_name, 120)
        resolved_student_id = student_id
        resolved_student_roll = _clip(student_roll, 30)
        resolved_student_name = _clip(student_name, 120)

        if actor is not None and db is not None:
            if not resolved_dept:
                resolved_dept = infer_department_from_role(actor.role)
            if actor.role == "teacher":
                if resolved_teacher_id is None:
                    resolved_teacher_id = actor.id
                if not resolved_teacher_name:
                    resolved_teacher_name = _clip(actor.name, 120)
                if not resolved_dept:
                    prof = db.scalar(select(TeacherProfile).where(TeacherProfile.user_id == actor.id))
                    if prof and prof.department:
                        resolved_dept = _clip(prof.department.upper(), 40)
            elif actor.role == "student":
                if resolved_student_id is None:
                    resolved_student_id = actor.id
                prof = db.scalar(select(StudentProfile).where(StudentProfile.user_id == actor.id))
                if prof:
                    if not resolved_student_roll:
                        resolved_student_roll = _clip(prof.roll, 30)
                    if not resolved_student_name:
                        resolved_student_name = _clip(prof.full_name or actor.name, 120)
                    if not resolved_dept:
                        resolved_dept = _clip(prof.department, 40)
                    if not resolved_session:
                        resolved_session = _clip(prof.session, 30)
                    if not resolved_term:
                        resolved_term = _clip(prof.current_semester, 20)
                else:
                    roster = (
                        db.scalar(select(StudentRoster).where(StudentRoster.email == actor.email))
                        if actor.email
                        else None
                    )
                    if roster:
                        if not resolved_student_roll:
                            resolved_student_roll = _clip(roster.roll, 30)
                        if not resolved_student_name:
                            resolved_student_name = _clip(roster.full_name or actor.name, 120)
                        if not resolved_dept:
                            resolved_dept = _clip(roster.department, 40)
                        if not resolved_session:
                            resolved_session = _clip(roster.session, 30)
                    elif not resolved_student_name:
                        resolved_student_name = _clip(actor.name, 120)

        if resolved_dept:
            resolved_dept = resolved_dept.upper()

        serialized_details: str | None = None
        if details is not None:
            if isinstance(details, str):
                serialized_details = details[:4000]
            else:
                serialized_details = json.dumps(_sanitize_value(details), ensure_ascii=False)[:4000]

        entry = AuditLog(
            action=_clip(action, 40) or "event",
            action_category=_clip(action_category, 30) or "update",
            actor_id=resolved_actor_id,
            actor_name=_clip(resolved_actor_name, 120),
            actor_email=_clip(resolved_actor_email, 255),
            actor_role=_clip(resolved_actor_role, 40),
            entity_type=_clip(entity_type, 50) or "system",
            entity_id=_clip(entity_id, 80),
            target_label=_clip(target_label, 255),
            department=resolved_dept,
            course_code=_clip(course_code, 30),
            course_title=_clip(course_title, 150),
            session=resolved_session,
            term=resolved_term,
            teacher_id=resolved_teacher_id,
            teacher_name=resolved_teacher_name,
            student_id=resolved_student_id,
            student_roll=resolved_student_roll,
            student_name=resolved_student_name,
            summary=_clip(summary, 500) or action,
            details=serialized_details,
            ip_address=_clip(ip_address or extract_client_ip(request), 64),
            status=_clip(status, 20) or "success",
        )

        if db is None:
            with database.SessionLocal() as own_db:
                own_db.add(entry)
                own_db.commit()
                own_db.refresh(entry)
                return entry

        db.add(entry)
        if auto_commit:
            db.commit()
            db.refresh(entry)
        return entry
    except Exception as exc:
        logger.warning("Failed to record audit log (%s/%s): %s", action, entity_type, exc)
        return None


def record_audit_isolated(**kwargs: Any) -> AuditLog | None:
    """Record an audit log in a dedicated DB session (safe for failed auth attempts)."""
    return record_audit(None, **kwargs)
