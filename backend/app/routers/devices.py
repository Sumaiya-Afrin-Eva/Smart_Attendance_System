from datetime import datetime
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import build_field_changes, record_audit
from ..database import get_db
from ..models import DeviceReset, DeviceResetRequest, StudentProfile, StudentRoster, User
from ..security import require_role

router = APIRouter(prefix="/api", tags=["devices"])
admin_only = require_role("admin", "system_admin", "eee_system_admin", "eee_admin", "super_admin")
student_admin_only = require_role("admin", "eee_admin", "super_admin")
student_only = require_role("student")


class DeviceResetRequestIn(BaseModel):
    reason: str | None = Field(default=None, max_length=300)


class DeviceResetDecisionIn(BaseModel):
    decision: str = Field(pattern="^(approve|reject)$")


def _scoped_dept_for_admin(user: User, scope_dept_header: str | None = None) -> str | None:
    if user.role == "super_admin":
        if scope_dept_header:
            cleaned = scope_dept_header.strip().upper()
            if cleaned and cleaned != "ALL":
                return cleaned
        return None
    if user.role in {"admin", "cse_admin", "system_admin", "cse_system_admin"}:
        return "CSE"
    if user.role in {"eee_admin", "eee_system_admin"}:
        return "EEE"
    if user.role.endswith("_system_admin"):
        return user.role[:-13].upper()
    if user.role.endswith("_admin"):
        return user.role[:-6].upper()
    return None


def _format_reset_request(req: DeviceResetRequest, profile: StudentProfile | None, user: User | None) -> dict:
    return {
        "id": req.id,
        "student_id": req.student_id,
        "roster_id": req.roster_id,
        "student_name": (profile.full_name if profile else None) or (user.name if user else "Student"),
        "roll": profile.roll if profile else "",
        "email": user.email if user else "",
        "department": req.department,
        "old_device_id": req.old_device_id,
        "reason": req.reason,
        "status": req.status,
        "reviewed_by": req.reviewed_by,
        "reviewed_at": req.reviewed_at.isoformat() if req.reviewed_at else None,
        "created_at": req.created_at.isoformat() if req.created_at else None,
    }


@router.get("/students/me/device-reset-request")
def get_my_device_reset_status(
    user: User = Depends(student_only),
    db: Session = Depends(get_db),
):
    profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == user.id))
    latest = db.scalar(
        select(DeviceResetRequest)
        .where(DeviceResetRequest.student_id == user.id)
        .order_by(DeviceResetRequest.created_at.desc(), DeviceResetRequest.id.desc())
    )
    return {
        "device_bound": bool(profile and profile.device_id),
        "device_bound_at": profile.device_bound_at.isoformat() if (profile and profile.device_bound_at) else None,
        "latest_request": _format_reset_request(latest, profile, user) if latest else None,
    }


@router.post("/students/me/device-reset-request", status_code=status.HTTP_201_CREATED)
def submit_device_reset_request(
    body: DeviceResetRequestIn,
    user: User = Depends(student_only),
    db: Session = Depends(get_db),
):
    profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == user.id))
    if profile is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Complete your student profile first.")
    if not profile.device_id:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "No Android phone is currently bound to your account.",
        )

    existing_pending = db.scalar(
        select(DeviceResetRequest).where(
            DeviceResetRequest.student_id == user.id,
            DeviceResetRequest.status == "pending",
        )
    )
    if existing_pending is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "You already have a pending device reset request waiting for admin approval.",
        )

    reason_clean = (body.reason or "").strip() or None
    req = DeviceResetRequest(
        student_id=user.id,
        roster_id=profile.roster_id,
        department=profile.department or "CSE",
        old_device_id=profile.device_id,
        reason=reason_clean,
        status="pending",
    )
    db.add(req)
    db.commit()
    db.refresh(req)
    return _format_reset_request(req, profile, user)


@router.get("/admin/device-reset-requests")
def list_device_reset_requests(
    scope_dept: str | None = Header(default=None, alias="X-Admin-Scope-Dept"),
    admin: User = Depends(student_admin_only),
    db: Session = Depends(get_db),
):
    scoped_dept = _scoped_dept_for_admin(admin, scope_dept)
    query = select(DeviceResetRequest)
    if scoped_dept:
        query = query.where(DeviceResetRequest.department == scoped_dept)
    rows = db.scalars(
        query.order_by(DeviceResetRequest.created_at.desc(), DeviceResetRequest.id.desc())
    ).all()

    result = []
    for req in rows:
        profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == req.student_id))
        student_user = db.get(User, req.student_id)
        result.append(_format_reset_request(req, profile, student_user))
    # Sort pending requests to the top
    result.sort(key=lambda item: (0 if item["status"] == "pending" else 1))
    return result


@router.post("/admin/device-reset-requests/{request_id}/decision")
def decide_device_reset_request(
    request_id: int,
    body: DeviceResetDecisionIn,
    admin: User = Depends(student_admin_only),
    db: Session = Depends(get_db),
):
    req = db.get(DeviceResetRequest, request_id)
    if req is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Device reset request not found.")
    if req.status != "pending":
        raise HTTPException(status.HTTP_409_CONFLICT, f"This request has already been {req.status}.")

    scoped_dept = _scoped_dept_for_admin(admin)
    if scoped_dept and req.department != scoped_dept:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"You can only review device reset requests for the {scoped_dept} department.",
        )

    profile = db.scalar(select(StudentProfile).where(StudentProfile.user_id == req.student_id))
    student_user = db.get(User, req.student_id)
    now = datetime.now()

    if body.decision == "approve":
        if profile is not None and profile.device_id:
            old_device = profile.device_id
            db.add(
                DeviceReset(
                    student_id=profile.user_id,
                    old_device_id=old_device,
                    reset_by=admin.email,
                )
            )
            profile.device_id = None
            profile.device_bound_at = None
        req.status = "approved"
        req.reviewed_by = admin.email
        req.reviewed_at = now
        record_audit(
            db,
            action="approve_device_reset",
            action_category="security",
            entity_type="device",
            entity_id=req.roster_id or req.id,
            target_label=f"{profile.roll if profile else ''} · {profile.full_name if profile else req.student_id}",
            actor=admin,
            department=req.department,
            student_id=req.student_id,
            student_roll=profile.roll if profile else None,
            student_name=profile.full_name if profile else None,
            summary=f"Approved device reset request for {profile.roll if profile else req.student_id}",
            details={"request_id": req.id, "old_device_id": req.old_device_id, "reason": req.reason},
        )
    else:
        req.status = "rejected"
        req.reviewed_by = admin.email
        req.reviewed_at = now
        record_audit(
            db,
            action="reject_device_reset",
            action_category="security",
            entity_type="device",
            entity_id=req.roster_id or req.id,
            target_label=f"{profile.roll if profile else ''} · {profile.full_name if profile else req.student_id}",
            actor=admin,
            department=req.department,
            student_id=req.student_id,
            student_roll=profile.roll if profile else None,
            student_name=profile.full_name if profile else None,
            summary=f"Rejected device reset request for {profile.roll if profile else req.student_id}",
            details={"request_id": req.id, "reason": req.reason},
        )

    db.commit()
    db.refresh(req)
    return _format_reset_request(req, profile, student_user)


@router.post("/admin/students/{roster_id}/reset-device")
def reset_student_device(
    roster_id: int,
    admin: User = Depends(admin_only),
    db: Session = Depends(get_db),
):
    profile = db.scalar(select(StudentProfile).where(StudentProfile.roster_id == roster_id))
    if profile is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Student profile not found.")
    if profile.device_id is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This student has no registered device.")

    old_device = profile.device_id
    roster = db.get(StudentRoster, roster_id)
    db.add(
        DeviceReset(
            student_id=profile.user_id,
            old_device_id=old_device,
            reset_by=admin.email,
        )
    )
    record_audit(
        db,
        action="reset_device",
        action_category="security",
        entity_type="device",
        entity_id=roster_id,
        target_label=f"{profile.roll} · {profile.full_name}",
        actor=admin,
        department=profile.department,
        session=profile.session or (roster.session if roster else None),
        term=profile.current_semester,
        student_id=profile.user_id,
        student_roll=profile.roll,
        student_name=profile.full_name,
        summary=f"Reset bound device for student {profile.roll} ({profile.full_name})",
        details=build_field_changes(
            {"device_id": old_device},
            {"device_id": None},
            extra={"roster_id": roster_id},
        ),
    )
    profile.device_id = None
    profile.device_bound_at = None
    db.commit()
    return {"status": "reset", "student_id": roster_id}
