import json
from datetime import datetime, timedelta, timezone

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import AuditLog, SuperAdminTenure, User
from app.routers.auth import admin_first_login_setup
from app.schemas import AdminFirstLoginSetupIn
from app.security import hash_password


def test_first_time_super_admin_setup_records_successful_login():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    test_session = sessionmaker(bind=engine, expire_on_commit=False)
    db = test_session()
    try:
        user = User(
            email="incoming.superadmin@example.com",
            name="Incoming Super Admin",
            role="super_admin",
            access_code_hash=hash_password("one-time-access-code"),
            must_set_password=True,
            is_active=True,
        )
        db.add(user)
        db.flush()
        db.add(
            SuperAdminTenure(
                user_id=user.id,
                starts_at=datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(minutes=1),
            )
        )
        db.commit()

        response = admin_first_login_setup(
            AdminFirstLoginSetupIn(
                email=user.email,
                access_code="one-time-access-code",
                new_password="new-personal-password",
            ),
            db,
        )

        login_event = db.scalar(
            select(AuditLog).where(
                AuditLog.action == "login",
                AuditLog.actor_id == user.id,
            )
        )
        assert response["user"]["email"] == user.email
        assert login_event is not None
        assert login_event.actor_role == "super_admin"
        assert login_event.summary == "Incoming Super Admin signed in (super_admin)"
        assert json.loads(login_event.details) == {"method": "first_login_setup"}
        assert "one-time-access-code" not in login_event.details
        assert "new-personal-password" not in login_event.details
        assert user.must_set_password is False
        assert user.access_code_hash is None
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()
