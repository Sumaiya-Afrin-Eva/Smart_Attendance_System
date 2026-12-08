import secrets
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import record_audit
from ..database import get_db
from ..models import SuperAdminTenure, User
from ..security import hash_password, require_role

router = APIRouter(prefix="/api/super-admin/tenures", tags=["super-admin"])
SUPER_ADMIN_ALIASES = {"super.admin@kuet.ac.bd", "superadmin@kuet.ac.bd"}
DHAKA_TZ = ZoneInfo("Asia/Dhaka")


class SuperAdminTenureCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    department: str | None = Field(default=None, max_length=60)
    designation: str | None = Field(default=None, max_length=80)
    access_code: str | None = Field(default=None, max_length=100)
    starts_at: datetime
    ends_at: datetime | None = None

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        value = value.strip()
        if len(value) < 2:
            raise ValueError("Name must contain at least two characters.")
        return value

    @field_validator("department", "designation")
    @classmethod
    def clean_optional_profile_fields(cls, value: str | None) -> str | None:
        cleaned = value.strip() if value else ""
        return cleaned or None


class SuperAdminTenureUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    email: EmailStr | None = None
    department: str | None = Field(default=None, max_length=60)
    designation: str | None = Field(default=None, max_length=80)
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    clear_end_date: bool = False

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if len(cleaned) < 2:
            raise ValueError("Name must contain at least two characters.")
        return cleaned

    @field_validator("department", "designation")
    @classmethod
    def clean_optional_fields(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None


def _utc_naive(value: datetime) -> datetime:
    if value.tzinfo is None:
        value = value.replace(tzinfo=DHAKA_TZ)
    return value.astimezone(timezone.utc).replace(tzinfo=None)


def _utc_iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def _status_for(term: SuperAdminTenure, now: datetime) -> str:
    if term.starts_at > now:
        return "upcoming"
    if term.ends_at is not None and term.ends_at <= now:
        return "expired"
    return "current"


def _term_output(term: SuperAdminTenure, user: User, now: datetime) -> dict:
    return {
        "id": term.id,
        "user_id": user.id,
        "name": user.name,
        "email": user.email,
        "department": user.admin_department,
        "designation": user.admin_designation,
        "starts_at": _utc_iso(term.starts_at),
        "ends_at": _utc_iso(term.ends_at),
        "status": _status_for(term, now),
        "must_set_password": bool(user.must_set_password),
        "setup_code": user.pending_access_code if user.must_set_password else None,
    }


def _ensure_no_overlap(
    db: Session,
    starts_at: datetime,
    ends_at: datetime | None,
    excluded_term_id: int | None = None,
) -> None:
    requested_end = ends_at or datetime.max
    terms = db.scalars(select(SuperAdminTenure)).all()
    for existing in terms:
        if existing.id == excluded_term_id:
            continue
        existing_end = existing.ends_at
        if existing.starts_at < requested_end and (existing_end is None or starts_at < existing_end):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "This appointment overlaps another Super Admin appointment.",
            )


@router.get("")
def list_super_admin_tenures(
    _actor: User = Depends(require_role("super_admin")),
    db: Session = Depends(get_db),
):
    if _actor.role != "super_admin":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Only the Super Admin can view appointment history.")
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    rows = db.execute(
        select(SuperAdminTenure, User)
        .join(User, User.id == SuperAdminTenure.user_id)
        .order_by(SuperAdminTenure.starts_at.desc(), SuperAdminTenure.id.desc())
    ).all()
    return [_term_output(term, user, now) for term, user in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_super_admin_tenure(
    body: SuperAdminTenureCreate,
    actor: User = Depends(require_role("super_admin")),
    db: Session = Depends(get_db),
):
    email = str(body.email).strip().lower()
    if email in SUPER_ADMIN_ALIASES:
        raise HTTPException(status.HTTP_409_CONFLICT, "That email is reserved for the existing Super Admin account.")

    starts_at = _utc_naive(body.starts_at)
    ends_at = _utc_naive(body.ends_at) if body.ends_at is not None else None
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if starts_at <= now or (ends_at is not None and ends_at <= starts_at):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "The appointment must start in the future and any end date must be after its start.",
        )
    # Auto-close the latest open-ended appointment (current OR upcoming) that starts before the new appointment
    handover_term = db.scalar(
        select(SuperAdminTenure)
        .where(
            SuperAdminTenure.starts_at < starts_at,
            SuperAdminTenure.ends_at.is_(None),
        )
        .order_by(SuperAdminTenure.starts_at.desc())
    )
    _ensure_no_overlap(
        db,
        starts_at,
        ends_at,
        excluded_term_id=handover_term.id if handover_term else None,
    )

    user = db.scalar(select(User).where(User.email == email))
    setup_code = None
    department = body.department.strip() if body.department else None
    designation = body.designation.strip() if body.designation else None
    custom_code = (body.access_code or "").strip()
    if user is not None and user.role != "super_admin":
        raise HTTPException(status.HTTP_409_CONFLICT, "This email already belongs to a non-Super Admin account.")
    if user is None:
        setup_code = custom_code or f"SA-{secrets.token_hex(3).upper()}"
        user = User(
            email=email,
            name=body.name.strip(),
            role="super_admin",
            password_hash=None,
            access_code_hash=hash_password(setup_code),
            pending_access_code=setup_code,
            must_set_password=True,
            admin_department=department,
            admin_designation=designation,
            is_active=True,
            created_by_id=actor.id,
        )
        db.add(user)
        db.flush()
    elif user.must_set_password or not user.password_hash:
        setup_code = custom_code or f"SA-{secrets.token_hex(3).upper()}"
        user.access_code_hash = hash_password(setup_code)
        user.pending_access_code = setup_code
        user.must_set_password = True
        user.name = body.name.strip()
        user.is_active = True
    if user is not None:
        if department:
            user.admin_department = department
        if designation:
            user.admin_designation = designation

    if handover_term is not None:
        handover_term.ends_at = starts_at
        record_audit(
            db,
            action="update_super_admin_tenure",
            action_category="update",
            entity_type="super_admin_tenure",
            entity_id=handover_term.id,
            target_label=actor.email,
            actor=actor,
            summary=f"Set {actor.name}'s appointment end for the scheduled handover",
            details={
                "previous_ends_at": None,
                "ends_at": _utc_iso(starts_at),
                "handover_to": user.email,
            },
        )

    term = SuperAdminTenure(
        user_id=user.id,
        starts_at=starts_at,
        ends_at=ends_at,
        created_by_id=actor.id,
    )
    db.add(term)
    db.flush()
    record_audit(
        db,
        action="schedule_super_admin",
        action_category="creation",
        entity_type="super_admin_tenure",
        entity_id=term.id,
        target_label=user.email,
        actor=actor,
        summary=f"Scheduled {user.name} as Super Admin",
        details={
            "starts_at": _utc_iso(starts_at),
            "ends_at": _utc_iso(ends_at),
            "department": user.admin_department,
            "designation": user.admin_designation,
            "handover_from_term_id": handover_term.id if handover_term else None,
        },
    )
    db.commit()
    db.refresh(term)
    response = _term_output(term, user, now)
    if setup_code:
        response["setup_code"] = setup_code
    return response


@router.patch("/{term_id}")
def update_super_admin_tenure(
    term_id: int,
    body: SuperAdminTenureUpdate,
    actor: User = Depends(require_role("super_admin")),
    db: Session = Depends(get_db),
):
    term = db.get(SuperAdminTenure, term_id)
    if term is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Super Admin appointment not found.")

    user = db.get(User, term.user_id)
    if user is None:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "Appointment account not found.")

    now = datetime.now(timezone.utc).replace(tzinfo=None)
    if term.ends_at is not None and term.ends_at <= now:
        raise HTTPException(status.HTTP_409_CONFLICT, "Expired appointments cannot be changed.")

    new_starts_at = _utc_naive(body.starts_at) if body.starts_at is not None else term.starts_at
    if body.clear_end_date:
        new_ends_at = None
    elif body.ends_at is not None:
        new_ends_at = _utc_naive(body.ends_at)
    else:
        new_ends_at = term.ends_at

    if new_ends_at is not None and new_ends_at <= new_starts_at:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "The appointment end must be after its start.",
        )

    _ensure_no_overlap(db, new_starts_at, new_ends_at, excluded_term_id=term.id)

    if body.email is not None:
        new_email = str(body.email).strip().lower()
        if new_email != user.email:
            conflict = db.scalar(select(User).where(User.email == new_email))
            if conflict and conflict.id != user.id:
                raise HTTPException(status.HTTP_409_CONFLICT, f"Email '{new_email}' is already used by another account.")
            user.email = new_email

    if body.name is not None:
        user.name = body.name
    if "department" in body.model_fields_set:
        user.admin_department = body.department
    if "designation" in body.model_fields_set:
        user.admin_designation = body.designation

    previous_start = term.starts_at
    previous_end = term.ends_at
    term.starts_at = new_starts_at
    term.ends_at = new_ends_at

    if new_ends_at is not None and new_ends_at <= now:
        user.is_active = False

    record_audit(
        db,
        action="update_super_admin_tenure",
        action_category="update",
        entity_type="super_admin_tenure",
        entity_id=term.id,
        target_label=user.email,
        actor=actor,
        summary=f"Updated Super Admin appointment for {user.name}",
        details={
            "name": user.name,
            "email": user.email,
            "department": user.admin_department,
            "designation": user.admin_designation,
            "previous_starts_at": _utc_iso(previous_start),
            "starts_at": _utc_iso(new_starts_at),
            "previous_ends_at": _utc_iso(previous_end),
            "ends_at": _utc_iso(new_ends_at),
        },
    )
    db.commit()
    db.refresh(term)
    db.refresh(user)
    return _term_output(term, user, now)
