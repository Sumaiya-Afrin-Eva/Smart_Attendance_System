from datetime import datetime, timedelta, timezone

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import settings
from .database import get_db
from .models import SuperAdminTenure, User

bearer = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, hashed: str | None) -> bool:
    if not hashed:
        return False
    try:
        return bcrypt.checkpw(password.encode(), hashed.encode())
    except ValueError:
        return False


def create_token(user: User) -> str:
    expires = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_expire_minutes)
    payload = {"sub": str(user.id), "role": user.role, "exp": expires}
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def sync_super_admin_access(db: Session, user: User, now: datetime | None = None) -> bool:
    """Apply the appointment window to login and existing authenticated sessions."""
    if user.role != "super_admin":
        return user.is_active

    current_time = now or datetime.now(timezone.utc).replace(tzinfo=None)
    if current_time.tzinfo is not None:
        current_time = current_time.astimezone(timezone.utc).replace(tzinfo=None)
    active_term = db.scalar(
        select(SuperAdminTenure.id)
        .where(
            SuperAdminTenure.user_id == user.id,
            SuperAdminTenure.starts_at <= current_time,
            (SuperAdminTenure.ends_at.is_(None)) | (SuperAdminTenure.ends_at > current_time),
        )
        .limit(1)
    )
    if active_term is not None:
        if not user.is_active:
            user.is_active = True
            db.commit()
        return True

    has_started_term = db.scalar(
        select(SuperAdminTenure.id)
        .where(SuperAdminTenure.user_id == user.id, SuperAdminTenure.starts_at <= current_time)
        .limit(1)
    )
    if has_started_term is not None and user.is_active:
        user.is_active = False
        db.commit()
    return False


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not logged in")
    try:
        payload = jwt.decode(creds.credentials, settings.jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired. Please log in again.")
    user = db.get(User, int(payload["sub"]))
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not found or disabled")
    if user.role == "super_admin":
        if not sync_super_admin_access(db, user):
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Your Super Admin appointment is not currently active.")
    elif not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not found or disabled")
    return user


def format_admin_attribution(user: User) -> str:
    """Human-readable attribution string recording which admin created/assigned a resource."""
    role = (user.role or "").strip().lower()
    if role == "super_admin":
        role_title = "Super Admin"
    elif role == "system_admin" or role == "cse_system_admin":
        role_title = "CSE System Admin"
    elif role == "admin" or role == "cse_admin":
        role_title = "CSE Student Admin"
    elif role.endswith("_system_admin"):
        dept = role[:-13].upper()
        role_title = f"{dept} System Admin"
    elif role.endswith("_admin"):
        dept = role[:-6].upper()
        role_title = f"{dept} Student Admin"
    else:
        role_title = role.replace("_", " ").title() or "Admin"

    name = (user.name or "").strip()
    if name and name.lower() != role_title.lower() and role_title.lower() not in name.lower():
        return f"{name} ({role_title})"
    return role_title


def require_role(*roles: str):
    def checker(user: User = Depends(get_current_user)) -> User:
        if user.role == "super_admin":
            return user
        if user.role in roles:
            return user
        if "system_admin" in roles and user.role.endswith("_system_admin"):
            return user
        if "admin" in roles and user.role.endswith("_admin") and not user.role.endswith("_system_admin"):
            return user
        raise HTTPException(status.HTTP_403_FORBIDDEN, "You do not have access to this page")

    return checker
