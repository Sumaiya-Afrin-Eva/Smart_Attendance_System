from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import SuperAdminTenure, User
from app.routers.super_admin import (
    SuperAdminTenureCreate,
    SuperAdminTenureEndUpdate,
    create_super_admin_tenure,
    update_super_admin_tenure_end,
)
from app.security import hash_password, sync_super_admin_access, verify_password


@pytest.fixture
def db():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    test_session = sessionmaker(bind=engine, expire_on_commit=False)
    session = test_session()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


def create_current_super_admin(db, ends_at=None):
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    password_hash = hash_password("existing-admin-password")
    user = User(
        email="current.superadmin@example.com",
        name="Current Super Admin",
        role="super_admin",
        password_hash=password_hash,
        is_active=True,
    )
    db.add(user)
    db.flush()
    term = SuperAdminTenure(
        user_id=user.id,
        starts_at=now - timedelta(days=1),
        ends_at=ends_at,
    )
    db.add(term)
    db.commit()
    return user, term, password_hash


def test_scheduled_admin_gets_one_time_setup_code_and_overlaps_are_rejected(db):
    actor, current_term, _ = create_current_super_admin(db, datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(minutes=30))
    now = datetime.now(timezone.utc)
    starts_at = now + timedelta(hours=1)
    ends_at = now + timedelta(hours=3)

    teacher_password_hash = hash_password("teacher-password")
    teacher = User(
        email="teacher@example.com",
        name="Incoming Admin",
        role="teacher",
        password_hash=teacher_password_hash,
        is_active=True,
    )
    db.add(teacher)
    db.commit()
    with pytest.raises(HTTPException) as teacher_email_error:
        create_super_admin_tenure(
            SuperAdminTenureCreate(
                name=teacher.name,
                email=teacher.email,
                starts_at=starts_at,
                ends_at=ends_at,
            ),
            actor,
            db,
        )
    assert teacher_email_error.value.status_code == 409
    assert teacher.role == "teacher"
    assert teacher.password_hash == teacher_password_hash

    body = SuperAdminTenureCreate(
        name="Incoming Admin",
        email="incoming.admin@example.com",
        department="CSE",
        designation="Professor",
        starts_at=starts_at,
    )

    scheduled = create_super_admin_tenure(body, actor, db)
    new_user = db.query(User).filter_by(email=body.email).one()
    assert scheduled["status"] == "upcoming"
    assert scheduled["ends_at"] is None
    assert scheduled["setup_code"]
    assert new_user.must_set_password is True
    assert verify_password(scheduled["setup_code"], new_user.access_code_hash)
    assert new_user.admin_department == "CSE"
    assert new_user.admin_designation == "Professor"

    overlapping = SuperAdminTenureCreate(
        name="Another Admin",
        email="another.admin@example.com",
        starts_at=starts_at + timedelta(minutes=30),
        ends_at=ends_at + timedelta(hours=1),
    )
    with pytest.raises(HTTPException) as error:
        create_super_admin_tenure(overlapping, actor, db)
    assert error.value.status_code == 409


def test_updating_current_term_end_preserves_the_admin_password(db):
    actor, term, original_password_hash = create_current_super_admin(db)
    new_end = datetime.now(timezone.utc) + timedelta(days=60)

    updated = update_super_admin_tenure_end(
        term.id,
        SuperAdminTenureEndUpdate(ends_at=new_end),
        actor,
        db,
    )

    assert updated["ends_at"]
    assert actor.password_hash == original_password_hash
    assert verify_password("existing-admin-password", actor.password_hash)


def test_scheduling_successor_hands_off_an_open_ended_appointment(db):
    actor, current_term, original_password_hash = create_current_super_admin(db)
    starts_at = datetime.now(timezone.utc) + timedelta(hours=1)
    expected_start = starts_at.astimezone(timezone.utc).replace(tzinfo=None)

    scheduled = create_super_admin_tenure(
        SuperAdminTenureCreate(
            name="Incoming Admin",
            email="incoming.admin@example.com",
            starts_at=starts_at,
        ),
        actor,
        db,
    )
    incoming_user = db.query(User).filter_by(email="incoming.admin@example.com").one()
    incoming_term = db.get(SuperAdminTenure, scheduled["id"])

    assert current_term.ends_at == expected_start
    assert incoming_term.starts_at == expected_start
    assert incoming_term.ends_at is None
    assert actor.is_active is True
    assert actor.password_hash == original_password_hash
    assert sync_super_admin_access(db, actor, expected_start) is False
    assert sync_super_admin_access(db, incoming_user, expected_start) is True


def test_conflicting_successor_does_not_end_the_current_appointment(db):
    actor, current_term, _ = create_current_super_admin(db)
    now = datetime.now(timezone.utc)
    other_admin = User(
        email="other.admin@example.com",
        name="Other Admin",
        role="super_admin",
        password_hash=hash_password("other-admin-password"),
        is_active=True,
    )
    db.add(other_admin)
    db.flush()
    db.add(
        SuperAdminTenure(
            user_id=other_admin.id,
            starts_at=now + timedelta(hours=2),
            ends_at=now + timedelta(hours=3),
        )
    )
    db.commit()

    with pytest.raises(HTTPException) as error:
        create_super_admin_tenure(
            SuperAdminTenureCreate(
                name="Incoming Admin",
                email="incoming.admin@example.com",
                starts_at=now + timedelta(hours=1),
            ),
            actor,
            db,
        )

    assert error.value.status_code == 409
    assert current_term.ends_at is None


def test_ending_an_appointment_in_the_past_disables_the_account(db):
    actor, term, _ = create_current_super_admin(db)
    resignation_end = datetime.now(timezone.utc) - timedelta(minutes=1)

    updated = update_super_admin_tenure_end(
        term.id,
        SuperAdminTenureEndUpdate(ends_at=resignation_end),
        actor,
        db,
    )

    assert updated["status"] == "expired"
    assert actor.is_active is False
    assert sync_super_admin_access(db, actor) is False


def test_super_admin_access_tracks_future_and_expired_terms(db):
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    user = User(
        email="scheduled.admin@example.com",
        name="Scheduled Admin",
        role="super_admin",
        password_hash=hash_password("password"),
        is_active=True,
    )
    db.add(user)
    db.flush()
    db.add(
        SuperAdminTenure(
            user_id=user.id,
            starts_at=now + timedelta(hours=1),
            ends_at=now + timedelta(hours=2),
        )
    )
    db.commit()

    assert sync_super_admin_access(db, user, now) is False
    assert user.is_active is True
    assert sync_super_admin_access(db, user, now + timedelta(hours=1, minutes=1)) is True
    assert sync_super_admin_access(db, user, now + timedelta(hours=3)) is False
    assert user.is_active is False
