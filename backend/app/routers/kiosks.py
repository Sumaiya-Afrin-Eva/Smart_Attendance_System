import re
import secrets
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select, delete
from sqlalchemy.orm import Session

from ..audit import build_field_changes, record_audit
from ..database import get_db
from ..models import DepartmentKiosk, User
from ..security import get_current_user, require_role, hash_password
from ..config import settings

router = APIRouter(prefix="/api/admin/kiosks", tags=["kiosks"])
super_admin_only = require_role("super_admin")


def _generate_access_code(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(3).upper()}"


class CreateKioskIn(BaseModel):
    dept_code: str = Field(min_length=2, max_length=15)
    dept_name: str = Field(min_length=2, max_length=120)
    location: str | None = None
    system_admin_email: EmailStr
    system_admin_name: str | None = None
    system_admin_dept: str | None = None
    system_admin_designation: str | None = None
    system_admin_access_code: str | None = None
    student_admin_email: EmailStr
    student_admin_name: str | None = None
    student_admin_dept: str | None = None
    student_admin_designation: str | None = None
    student_admin_access_code: str | None = None
    access_code: str | None = None
    notes: str | None = None


def _ensure_default_kiosks(db: Session):
    """Seed default CSE and EEE kiosk entries if not already in department_kiosks."""
    defaults = [
        {
            "dept_code": "CSE",
            "dept_name": "Department of Computer Science and Engineering",
            "kiosk_id": "CSE",
            "location": "CSE Building, Ground Floor Lab 103",
            "system_admin_email": "sysadmin@kuet.ac.bd",
            "student_admin_email": "admin@kuet.ac.bd",
            "status": "Active",
            "access_code": "sysadmin123",
        },
        {
            "dept_code": "EEE",
            "dept_name": "Department of Electrical and Electronic Engineering",
            "kiosk_id": "EEE",
            "location": "EEE Building, Ground Floor Entrance",
            "system_admin_email": "eee.system.admin@kuet.ac.bd",
            "student_admin_email": "eee.student.admin@kuet.ac.bd",
            "status": "Active",
            "access_code": "eeesysadmin123",
        },
    ]
    for d in defaults:
        existing = db.scalar(select(DepartmentKiosk).where(DepartmentKiosk.dept_code == d["dept_code"]))
        if not existing:
            db.add(DepartmentKiosk(
                dept_code=d["dept_code"],
                dept_name=d["dept_name"],
                kiosk_id=d["kiosk_id"],
                location=d["location"],
                system_admin_email=d["system_admin_email"],
                student_admin_email=d["student_admin_email"],
                status=d["status"],
                access_code=d["access_code"],
            ))
    db.commit()


def _format_kiosk_out(kiosk: DepartmentKiosk, db: Session) -> dict:
    dept_upper = kiosk.dept_code.strip().upper()
    dept_slug = dept_upper.lower()

    sys_user = None
    if kiosk.system_admin_email:
        sys_user = db.scalar(select(User).where(User.email == kiosk.system_admin_email.strip().lower()))

    std_user = None
    if kiosk.student_admin_email:
        std_user = db.scalar(select(User).where(User.email == kiosk.student_admin_email.strip().lower()))

    sys_role = "system_admin" if dept_upper == "CSE" else (
        "eee_system_admin" if dept_upper == "EEE" else f"{dept_slug}_system_admin"
    )
    std_role = "admin" if dept_upper == "CSE" else (
        "eee_admin" if dept_upper == "EEE" else f"{dept_slug}_admin"
    )

    sys_path = "/admin/system-admin" if dept_upper == "CSE" else (
        "/admin/eee-system-admin" if dept_upper == "EEE" else f"/admin/{dept_slug}-system-admin"
    )
    std_path = "/admin/student-admin" if dept_upper == "CSE" else (
        "/admin/eee-student-admin" if dept_upper == "EEE" else f"/admin/{dept_slug}-student-admin"
    )

    return {
        "id": kiosk.id,
        "dept_code": dept_upper,
        "dept_name": kiosk.dept_name,
        "kiosk_id": kiosk.kiosk_id or dept_upper,
        "location": kiosk.location or f"{dept_upper} Academic Building",
        "status": kiosk.status or "Configured",
        "kiosk_url": f"/kiosk/{dept_slug}",
        "access_code": kiosk.access_code or "admin123",
        "notes": kiosk.notes,
        "system_admin_email": kiosk.system_admin_email,
        "student_admin_email": kiosk.student_admin_email,
        "system_admin_dashboard": sys_path,
        "student_admin_dashboard": std_path,
        "system_admin": {
            "email": kiosk.system_admin_email,
            "name": sys_user.name if sys_user else f"{dept_upper} System Administrator",
            "department": sys_user.admin_department if sys_user else dept_upper,
            "designation": sys_user.admin_designation if sys_user else None,
            "role": sys_role,
            "path": sys_path,
            "is_active": sys_user.is_active if sys_user else True,
            "must_set_password": bool(sys_user.must_set_password) if sys_user else False,
            "access_code": kiosk.system_admin_access_code if (sys_user and sys_user.must_set_password) else None,
        },
        "student_admin": {
            "email": kiosk.student_admin_email,
            "name": std_user.name if std_user else f"{dept_upper} Student Administrator",
            "department": std_user.admin_department if std_user else dept_upper,
            "designation": std_user.admin_designation if std_user else None,
            "role": std_role,
            "path": std_path,
            "is_active": std_user.is_active if std_user else True,
            "must_set_password": bool(std_user.must_set_password) if std_user else False,
            "access_code": kiosk.student_admin_access_code if (std_user and std_user.must_set_password) else None,
        },
        "created_at": kiosk.created_at.isoformat() if kiosk.created_at else None,
        "updated_at": kiosk.updated_at.isoformat() if kiosk.updated_at else None,
    }


@router.get("")
def list_kiosks(db: Session = Depends(get_db), user: User = Depends(super_admin_only)):
    """List all registered department kiosks and associated admin accounts (Super Admin only)."""
    _ensure_default_kiosks(db)
    kiosks = db.scalars(select(DepartmentKiosk).order_by(DepartmentKiosk.id)).all()
    return [_format_kiosk_out(k, db) for k in kiosks]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_department_kiosk(
    body: CreateKioskIn,
    db: Session = Depends(get_db),
    user: User = Depends(super_admin_only),
):
    """Super Admin creates a new department kiosk and automatically provisions
    independent System Admin and Student Admin dashboards.
    """
    _ensure_default_kiosks(db)

    # 1. Normalize department code (e.g. ME, CE, ECE)
    raw_dept = re.sub(r"[^A-Za-z0-9]", "", body.dept_code.strip()).upper()
    if not raw_dept:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid department code.")
    dept_slug = raw_dept.lower()

    # 2. Check if department kiosk already exists
    existing_kiosk = db.scalar(select(DepartmentKiosk).where(DepartmentKiosk.dept_code == raw_dept))
    if existing_kiosk:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Kiosk for department '{raw_dept}' already exists.")

    sys_email = body.system_admin_email.strip().lower()
    std_email = body.student_admin_email.strip().lower()

    if sys_email == std_email:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "System Admin and Student Admin emails must be different.")

    # 3. Check if emails already exist in users
    if db.scalar(select(User.id).where(User.email == sys_email)):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"User with email '{sys_email}' already exists.")

    if db.scalar(select(User.id).where(User.email == std_email)):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"User with email '{std_email}' already exists.")

    # 4. Provision System Admin user (passwordless onboarding via one-time access code)
    fallback_code = (body.access_code or "").strip()
    sys_access_code = (body.system_admin_access_code or "").strip() or fallback_code or _generate_access_code(f"{raw_dept}-SYS")
    std_access_code = (body.student_admin_access_code or "").strip() or fallback_code or _generate_access_code(f"{raw_dept}-STD")

    sys_role = f"{dept_slug}_system_admin"
    sys_name = body.system_admin_name.strip() if body.system_admin_name else f"{raw_dept} System Administrator"
    sys_user = User(
        email=sys_email,
        name=sys_name,
        role=sys_role,
        password_hash=None,
        access_code_hash=hash_password(sys_access_code),
        must_set_password=True,
        admin_department=(body.system_admin_dept or "").strip() or raw_dept,
        admin_designation=(body.system_admin_designation or "").strip() or None,
        created_by_id=user.id,
        is_active=True,
    )
    db.add(sys_user)

    # 5. Provision Student Admin user (passwordless onboarding via one-time access code)
    std_role = f"{dept_slug}_admin"
    std_name = body.student_admin_name.strip() if body.student_admin_name else f"{raw_dept} Student Administrator"
    std_user = User(
        email=std_email,
        name=std_name,
        role=std_role,
        password_hash=None,
        access_code_hash=hash_password(std_access_code),
        must_set_password=True,
        admin_department=(body.student_admin_dept or "").strip() or raw_dept,
        admin_designation=(body.student_admin_designation or "").strip() or None,
        created_by_id=user.id,
        is_active=True,
    )
    db.add(std_user)

    # 6. Create DepartmentKiosk record
    kiosk = DepartmentKiosk(
        dept_code=raw_dept,
        dept_name=body.dept_name.strip(),
        kiosk_id=raw_dept,
        location=body.location.strip() if body.location else f"{raw_dept} Academic Building",
        system_admin_email=sys_email,
        student_admin_email=std_email,
        status="Configured",
        access_code=fallback_code or sys_access_code,
        system_admin_access_code=sys_access_code,
        student_admin_access_code=std_access_code,
        notes=body.notes.strip() if body.notes else None,
    )
    db.add(kiosk)
    db.flush()
    record_audit(
        db,
        action="create",
        action_category="creation",
        entity_type="kiosk",
        entity_id=kiosk.id,
        target_label=f"{raw_dept} ({body.dept_name.strip()})",
        actor=user,
        department=raw_dept,
        summary=f"Provisioned department kiosk {raw_dept} and admin accounts",
        details={
            "dept_code": raw_dept,
            "dept_name": body.dept_name.strip(),
            "location": kiosk.location,
            "system_admin_email": sys_email,
            "student_admin_email": std_email,
        },
    )
    db.commit()
    db.refresh(kiosk)

    return {
        "message": f"Successfully created {raw_dept} Kiosk and provisioned {raw_dept} System Admin and Student Admin dashboards.",
        "kiosk": _format_kiosk_out(kiosk, db),
    }


class UpdateDepartmentAdminIn(BaseModel):
    admin_type: str = Field(pattern="^(system|student)$")
    name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    department: str | None = None
    designation: str | None = None
    access_code: str | None = None
    reset_access_code: bool = False


@router.put("/{dept_code}/admin")
def update_department_admin(
    dept_code: str,
    body: UpdateDepartmentAdminIn,
    request: Request,
    db: Session = Depends(get_db),
    user: User = Depends(super_admin_only),
):
    """Super Admin edits or replaces a department's System Admin or Student Admin.
    When the email changes or reset_access_code is requested, the password is cleared
    and a fresh one-time access code is issued for first-time activation.
    """
    _ensure_default_kiosks(db)
    clean_dept = dept_code.strip().upper()
    dept_slug = clean_dept.lower()
    kiosk = db.scalar(select(DepartmentKiosk).where(DepartmentKiosk.dept_code == clean_dept))
    if not kiosk:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Department '{clean_dept}' not found.")

    is_system = body.admin_type == "system"
    old_email = (kiosk.system_admin_email if is_system else kiosk.student_admin_email or "").strip().lower()
    new_email = body.email.strip().lower()
    new_name = body.name.strip()

    target_role = (
        ("system_admin" if clean_dept == "CSE" else ("eee_system_admin" if clean_dept == "EEE" else f"{dept_slug}_system_admin"))
        if is_system
        else ("admin" if clean_dept == "CSE" else ("eee_admin" if clean_dept == "EEE" else f"{dept_slug}_admin"))
    )

    admin_user = None
    if old_email:
        admin_user = db.scalar(select(User).where(User.email == old_email))
    if not admin_user:
        admin_user = db.scalar(select(User).where(User.role == target_role))

    account_created = admin_user is None
    before = {
        "name": admin_user.name if admin_user else None,
        "email": admin_user.email if admin_user else old_email or None,
        "department": admin_user.admin_department if admin_user else None,
        "designation": admin_user.admin_designation if admin_user else None,
        "role": admin_user.role if admin_user else None,
        "is_active": admin_user.is_active if admin_user else None,
    }

    # Prevent email collision with a different user
    conflict = db.scalar(select(User).where(User.email == new_email))
    if conflict and (not admin_user or conflict.id != admin_user.id):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Email '{new_email}' is already used by another account.")

    email_changed = new_email != old_email
    should_reset = email_changed or body.reset_access_code or (admin_user is None)
    issued_code = None

    if should_reset:
        prefix = f"{clean_dept}-{'SYS' if is_system else 'STD'}"
        issued_code = (body.access_code or "").strip() or _generate_access_code(prefix)

    new_dept = (body.department or "").strip() or clean_dept
    new_desig = (body.designation or "").strip() or None

    if not admin_user:
        admin_user = User(
            email=new_email,
            name=new_name,
            role=target_role,
            password_hash=None,
            access_code_hash=hash_password(issued_code),
            must_set_password=True,
            admin_department=new_dept,
            admin_designation=new_desig,
            created_by_id=user.id,
            is_active=True,
        )
        db.add(admin_user)
    else:
        admin_user.name = new_name
        admin_user.email = new_email
        admin_user.admin_department = new_dept
        admin_user.admin_designation = new_desig
        admin_user.is_active = True
        if should_reset and issued_code:
            admin_user.password_hash = None
            admin_user.access_code_hash = hash_password(issued_code)
            admin_user.must_set_password = True

    db.flush()

    if is_system:
        kiosk.system_admin_email = new_email
        if should_reset:
            kiosk.system_admin_access_code = issued_code
    else:
        kiosk.student_admin_email = new_email
        if should_reset:
            kiosk.student_admin_access_code = issued_code

    role_label = "System Admin" if is_system else "Student Admin"
    audit_entry = record_audit(
        db,
        action="update_department_admin",
        action_category="update",
        entity_type="administrator",
        entity_id=admin_user.id,
        target_label=f"{clean_dept} {role_label} ({new_email})",
        actor=user,
        department=clean_dept,
        summary=f"Updated {clean_dept} {role_label} account from {old_email or 'unassigned'} to {new_email}",
        details=build_field_changes(
            before,
            {
                "name": admin_user.name,
                "email": admin_user.email,
                "department": admin_user.admin_department,
                "designation": admin_user.admin_designation,
                "role": admin_user.role,
                "is_active": admin_user.is_active,
            },
            labels={"role": "Administrator Role"},
            extra={
                "department_code": clean_dept,
                "department_name": kiosk.dept_name,
                "admin_type": "system" if is_system else "student",
                "activation_reset": should_reset,
                "new_account_created": account_created,
            },
        ),
        request=request,
    )
    if audit_entry is None:
        db.rollback()
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "The administrator update could not be recorded in the audit log; no changes were saved.",
        )

    db.commit()
    db.refresh(kiosk)

    return {
        "message": (
            f"Updated {clean_dept} {'System' if is_system else 'Student'} Admin. "
            + (f"New one-time access code: {issued_code}" if issued_code else "Profile details saved.")
        ),
        "access_code": issued_code,
        "kiosk": _format_kiosk_out(kiosk, db),
    }


@router.delete("/{dept_code}")
def delete_department_kiosk(
    dept_code: str,
    db: Session = Depends(get_db),
    user: User = Depends(super_admin_only),
):
    """Delete a custom department kiosk and deactivate associated admins. Default CSE and EEE cannot be removed."""
    clean_dept = dept_code.strip().upper()
    if clean_dept in {"CSE", "EEE"}:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Default core department kiosk '{clean_dept}' cannot be deleted.")

    kiosk = db.scalar(select(DepartmentKiosk).where(DepartmentKiosk.dept_code == clean_dept))
    if not kiosk:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Department kiosk '{clean_dept}' not found.")

    if kiosk.system_admin_email:
        sys_u = db.scalar(select(User).where(User.email == kiosk.system_admin_email))
        if sys_u:
            db.delete(sys_u)
    if kiosk.student_admin_email:
        std_u = db.scalar(select(User).where(User.email == kiosk.student_admin_email))
        if std_u:
            db.delete(std_u)

    dept_name = kiosk.dept_name
    record_audit(
        db,
        action="delete",
        action_category="deletion",
        entity_type="kiosk",
        entity_id=kiosk.id,
        target_label=f"{clean_dept} ({dept_name})",
        actor=user,
        department=clean_dept,
        summary=f"Deleted department kiosk {clean_dept} and associated admin accounts",
        details={
            "dept_code": clean_dept,
            "dept_name": dept_name,
            "system_admin_email": kiosk.system_admin_email,
            "student_admin_email": kiosk.student_admin_email,
        },
    )
    db.delete(kiosk)
    db.commit()

    return {"message": f"Department kiosk '{clean_dept}' and its admin accounts have been deleted."}
