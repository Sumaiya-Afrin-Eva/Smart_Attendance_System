from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import build_field_changes, record_audit
from ..database import get_db
from ..models import DeviceReset, StudentProfile, StudentRoster, User
from ..security import require_role

router = APIRouter(prefix="/api/admin/students", tags=["admin"])
admin_only = require_role("admin", "system_admin", "eee_system_admin", "eee_admin", "super_admin")


@router.post("/{roster_id}/reset-device")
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
