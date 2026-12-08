from datetime import datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select

from app.database import Base, SessionLocal, engine
from app.main import app, ensure_seed_settings
from app.models import AuditLog, ClassRoutine, Course, StudentProfile, StudentRoster, SuperAdminTenure, TeacherProfile, User
from app.security import create_token, hash_password


def _reset_audit_db():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    ensure_seed_settings()
    with SessionLocal() as db:
        super_admin = User(
            email="super.admin@kuet.ac.bd",
            name="Super Administrator",
            role="super_admin",
            password_hash=hash_password("superadmin123"),
            is_active=True,
        )
        cse_sys = User(
            email="sysadmin@kuet.ac.bd",
            name="CSE System Admin",
            role="system_admin",
            password_hash=hash_password("sysadmin123"),
            is_active=True,
        )
        cse_std_admin = User(
            email="admin@kuet.ac.bd",
            name="CSE Student Admin",
            role="admin",
            password_hash=hash_password("admin123"),
            is_active=True,
        )
        eee_sys = User(
            email="eee.system.admin@kuet.ac.bd",
            name="EEE System Admin",
            role="eee_system_admin",
            password_hash=hash_password("eeesysadmin123"),
            is_active=True,
        )
        teacher = User(
            email="teacher.audit@kuet.ac.bd",
            name="Dr. Audit Teacher",
            role="teacher",
            password_hash=hash_password("teacher123"),
            is_active=True,
        )
        student = User(
            email="2207039@stud.kuet.ac.bd",
            name="Sumaiya Afrin",
            role="student",
            password_hash=hash_password("student123"),
            is_active=True,
        )
        db.add_all([super_admin, cse_sys, cse_std_admin, eee_sys, teacher, student])
        db.flush()
        db.add(
            SuperAdminTenure(
                user_id=super_admin.id,
                starts_at=datetime.now() - timedelta(days=1),
            )
        )

        db.add(
            TeacherProfile(
                user_id=teacher.id,
                name=teacher.name,
                email=teacher.email,
                department="CSE",
                designation="Professor",
                status="Active",
            )
        )
        roster = StudentRoster(
            roll="2207039",
            full_name="Sumaiya Afrin",
            email=student.email,
            department="CSE",
            session="2022-2023",
            is_active=True,
        )
        db.add(roster)
        db.flush()
        db.add(
            StudentProfile(
                user_id=student.id,
                roster_id=roster.id,
                roll="2207039",
                full_name="Sumaiya Afrin",
                department="CSE",
                series="2022",
                session="2022-2023",
                current_semester="3-2",
                device_id="deadbeef12345678",
            )
        )
        db.commit()


def _token_for(email: str) -> str:
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == email))
        return create_token(user)


def test_audit_log_is_super_admin_read_only_and_immutable_via_api():
    _reset_audit_db()
    client = TestClient(app)

    # Unauthenticated rejected
    assert client.get("/api/admin/audit-logs").status_code == 401

    # Non-super-admin roles strictly denied
    for email in (
        "sysadmin@kuet.ac.bd",
        "admin@kuet.ac.bd",
        "eee.system.admin@kuet.ac.bd",
        "teacher.audit@kuet.ac.bd",
        "2207039@stud.kuet.ac.bd",
    ):
        resp = client.get(
            "/api/admin/audit-logs",
            headers={"Authorization": f"Bearer {_token_for(email)}"},
        )
        assert resp.status_code == 403, f"Expected 403 for {email}, got {resp.status_code}"

    # Create a course as CSE system admin so an audit entry exists
    cse_token = _token_for("sysadmin@kuet.ac.bd")
    create_resp = client.post(
        "/api/admin/courses",
        json={
            "code": "CSE 3209",
            "title": "Artificial Intelligence",
            "department": "CSE",
            "semester": "3-2",
            "course_type": "Theory",
            "credit": 3.0,
            "session": "2025-2026",
        },
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert create_resp.status_code == 200

    super_headers = {"Authorization": f"Bearer {_token_for('super.admin@kuet.ac.bd')}"}
    read_resp = client.get("/api/admin/audit-logs", headers=super_headers)
    assert read_resp.status_code == 200
    payload = read_resp.json()
    assert payload["read_only"] is True
    assert payload["total"] >= 1
    entry_id = payload["items"][0]["id"]

    # Mutating HTTP methods must NOT exist (no update/delete/create via API)
    for method, url in [
        ("POST", "/api/admin/audit-logs"),
        ("PUT", f"/api/admin/audit-logs/{entry_id}"),
        ("PATCH", f"/api/admin/audit-logs/{entry_id}"),
        ("DELETE", f"/api/admin/audit-logs/{entry_id}"),
        ("DELETE", "/api/admin/audit-logs"),
    ]:
        mut_resp = client.request(method, url, json={"summary": "tamper"}, headers=super_headers)
        assert mut_resp.status_code in {404, 405}, f"{method} {url} unexpectedly returned {mut_resp.status_code}"

    # Direct DB updates/deletes remain possible if desired by DB operator
    with SessionLocal() as db:
        row = db.get(AuditLog, entry_id)
        assert row is not None
        db.delete(row)
        db.commit()
        assert db.get(AuditLog, entry_id) is None


def test_audit_log_captures_actions_and_supports_single_and_group_filters():
    _reset_audit_db()
    client = TestClient(app)

    # 1. Successful login + explicit logout for teacher
    login_resp = client.post(
        "/api/auth/login",
        json={"email": "teacher.audit@kuet.ac.bd", "password": "teacher123"},
    )
    assert login_resp.status_code == 200
    teacher_token = login_resp.json()["access_token"]

    logout_resp = client.post(
        "/api/auth/logout",
        headers={"Authorization": f"Bearer {teacher_token}"},
    )
    assert logout_resp.status_code == 200

    # 2. Failed login attempt should be recorded without password leakage
    fail_resp = client.post(
        "/api/auth/login",
        json={"email": "teacher.audit@kuet.ac.bd", "password": "wrong-secret-password"},
    )
    assert fail_resp.status_code == 401

    # 3. Course creation, update, archive (CSE & EEE) + Teacher assignment + Routine + Device reset
    cse_token = _token_for("sysadmin@kuet.ac.bd")
    eee_token = _token_for("eee.system.admin@kuet.ac.bd")
    cse_course = client.post(
        "/api/admin/courses",
        json={
            "code": "CSE 3209",
            "title": "Artificial Intelligence",
            "department": "CSE",
            "semester": "3-2",
            "course_type": "Theory",
            "credit": 3.0,
            "session": "2025-2026",
        },
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert cse_course.status_code == 200
    course_id = cse_course.json()["id"]

    upd_course = client.put(
        f"/api/admin/courses/{course_id}",
        json={
            "code": "CSE 3209",
            "title": "Artificial Intelligence Lab & Theory",
            "department": "CSE",
            "semester": "3-2",
            "course_type": "Theory",
            "credit": 3.0,
            "session": "2025-2026",
        },
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert upd_course.status_code == 200

    with SessionLocal() as db:
        teacher_uid = db.scalar(select(User.id).where(User.email == "teacher.audit@kuet.ac.bd"))
        roster_id = db.scalar(select(StudentRoster.id).where(StudentRoster.roll == "2207039"))

    assign_resp = client.patch(
        f"/api/admin/courses/{course_id}/teacher",
        json={"teacher_id": teacher_uid, "section": "A"},
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert assign_resp.status_code == 200

    eee_course = client.post(
        "/api/admin/courses",
        json={
            "code": "EEE 2101",
            "title": "Circuit Theory",
            "department": "EEE",
            "semester": "2-1",
            "course_type": "Theory",
            "credit": 3.0,
            "session": "2024-2025",
        },
        headers={"Authorization": f"Bearer {eee_token}"},
    )
    assert eee_course.status_code == 200

    del_course = client.delete(
        f"/api/admin/courses/{course_id}",
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert del_course.status_code == 200

    reset_resp = client.post(
        f"/api/admin/students/{roster_id}/reset-device",
        headers={"Authorization": f"Bearer {_token_for('admin@kuet.ac.bd')}"},
    )
    assert reset_resp.status_code == 200

    # Backdate one historical entry to test date single & range filtering cleanly
    yesterday = (datetime.now() - timedelta(days=1)).date()
    today = datetime.now().date()
    with SessionLocal() as db:
        oldest = db.scalar(select(AuditLog).order_by(AuditLog.id.asc()))
        oldest.created_at = datetime.combine(yesterday, datetime.min.time().replace(hour=10))
        db.commit()

    super_headers = {"Authorization": f"Bearer {_token_for('super.admin@kuet.ac.bd')}"}

    # Filters endpoint exposes live values
    filters_resp = client.get("/api/admin/audit-logs/filters", headers=super_headers)
    assert filters_resp.status_code == 200
    f_data = filters_resp.json()
    assert "CSE" in f_data["departments"]
    assert "EEE" in f_data["departments"]
    assert any(c["code"] == "CSE 3209" for c in f_data["courses"])
    assert any(t["name"] == "Dr. Audit Teacher" for t in f_data["teachers"])
    assert any(s.get("roll") == "2207039" for s in f_data["students"])

    # Password never leaked in any log detail
    all_logs = client.get("/api/admin/audit-logs?page_size=100", headers=super_headers).json()["items"]
    assert all("wrong-secret-password" not in str(item.get("details") or "") for item in all_logs)
    assert all("teacher123" not in str(item.get("details") or "") for item in all_logs)

    # Single & group action_category filters (login, logout, creation, deletion)
    auth_logs = client.get(
        "/api/admin/audit-logs?action_category=login,logout",
        headers=super_headers,
    ).json()
    assert {item["action"] for item in auth_logs["items"]} >= {"login", "logout"}

    # Failed login filter
    failed_logs = client.get("/api/admin/audit-logs?status=failed", headers=super_headers).json()
    assert failed_logs["total"] == 1
    assert failed_logs["items"][0]["action"] == "login"

    # Single department vs Group department filters
    eee_only = client.get("/api/admin/audit-logs?department=EEE", headers=super_headers).json()
    assert eee_only["total"] == 1
    assert eee_only["items"][0]["course_code"] == "EEE 2101"

    both_depts = client.get(
        "/api/admin/audit-logs?department=CSE&department=EEE&action_category=creation",
        headers=super_headers,
    ).json()
    assert {item["course_code"] for item in both_depts["items"]} >= {"CSE 3209", "EEE 2101"}

    # Course + Session + Term + Teacher combined group filter
    filtered_course = client.get(
        "/api/admin/audit-logs?course=CSE%203209&session=2025-2026&term=3-2&teacher=Dr.%20Audit%20Teacher",
        headers=super_headers,
    ).json()
    assert filtered_course["total"] == 1
    assert filtered_course["items"][0]["action"] == "assign"

    # Student roll filter
    student_logs = client.get("/api/admin/audit-logs?student=2207039", headers=super_headers).json()
    assert student_logs["total"] == 1
    assert student_logs["items"][0]["action"] == "reset_device"

    # Single Date filter (yesterday)
    y_logs = client.get(f"/api/admin/audit-logs?date={yesterday.isoformat()}", headers=super_headers).json()
    assert y_logs["total"] == 1

    # Date range filter (today only excludes yesterday)
    t_logs = client.get(
        f"/api/admin/audit-logs?date_from={today.isoformat()}&date_to={today.isoformat()}",
        headers=super_headers,
    ).json()
    assert t_logs["total"] == len(all_logs) - 1

    # Export CSV endpoint works and reflects filters
    csv_resp = client.get("/api/admin/audit-logs/export?department=EEE", headers=super_headers)
    assert csv_resp.status_code == 200
    assert "text/csv" in csv_resp.headers["content-type"]
    csv_text = csv_resp.text
    assert "EEE 2101" in csv_text
    assert "CSE 3209" not in csv_text


def test_audit_log_records_previous_and_updated_values_for_updates():
    _reset_audit_db()
    client = TestClient(app)

    cse_token = _token_for("sysadmin@kuet.ac.bd")
    std_admin_token = _token_for("admin@kuet.ac.bd")
    super_headers = {"Authorization": f"Bearer {_token_for('super.admin@kuet.ac.bd')}"}

    with SessionLocal() as db:
        teacher_uid = db.scalar(select(User.id).where(User.email == "teacher.audit@kuet.ac.bd"))
        roster_id = db.scalar(select(StudentRoster.id).where(StudentRoster.roll == "2207039"))

    # 1. Update teacher details (designation, phone, researchFields, password)
    upd_teacher = client.patch(
        f"/api/admin/teachers/{teacher_uid}",
        json={
            "name": "Dr. Audit Teacher",
            "email": "teacher.audit@kuet.ac.bd",
            "department": "CSE",
            "designation": "Assistant Professor",
            "phone": "+880-1700-112233",
            "researchFields": "AI, Systems",
            "password": "newsecretpassword123",
        },
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert upd_teacher.status_code == 200

    # 2. Update student roster details
    upd_student = client.put(
        f"/api/admin/students/{roster_id}",
        json={
            "name": "Sumaiya Afrin Eva",
            "roll": "2207039",
            "email": "2207039@stud.kuet.ac.bd",
            "department": "CSE",
            "session": "2022-2023",
            "phone": "+8801800445566",
        },
        headers={"Authorization": f"Bearer {std_admin_token}"},
    )
    assert upd_student.status_code == 200

    # 3. Update system setting
    upd_setting = client.put(
        "/api/admin/settings/emailAlerts",
        json={"enabled": True},
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert upd_setting.status_code == 200

    # 4. Create then update routine slot
    create_routine = client.post(
        "/api/admin/routine",
        json={
            "department": "CSE",
            "semester": "3-2",
            "section": "A",
            "day": "Sunday",
            "start_time": "08:00 AM",
            "end_time": "08:50 AM",
            "course_code": "CSE 3209",
            "course_title": "Artificial Intelligence",
            "teacher_name": "Dr. Audit Teacher",
            "room": "306",
            "session": "2025-2026",
        },
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert create_routine.status_code == 200
    routine_id = create_routine.json()["id"]

    upd_routine = client.patch(
        f"/api/admin/routine/{routine_id}",
        json={"room": "401", "start_time": "08:50 AM", "end_time": "09:40 AM"},
        headers={"Authorization": f"Bearer {cse_token}"},
    )
    assert upd_routine.status_code == 200

    logs = client.get("/api/admin/audit-logs?action=update&page_size=20", headers=super_headers).json()["items"]

    teacher_log = next(item for item in logs if item["entity_type"] == "teacher")
    t_changes = {c["field"]: c for c in teacher_log["details"]["changes"]}
    assert t_changes["designation"]["previous"] == "Professor"
    assert t_changes["designation"]["updated"] == "Assistant Professor"
    assert t_changes["phone"]["previous"] is None
    assert t_changes["phone"]["updated"] == "+880-1700-112233"
    assert t_changes["researchFields"]["updated"] == "AI, Systems"
    assert teacher_log["details"]["login_updated"] is True
    assert "newsecretpassword123" not in str(teacher_log["details"])

    student_log = next(item for item in logs if item["entity_type"] == "student")
    s_changes = {c["field"]: c for c in student_log["details"]["changes"]}
    assert s_changes["name"]["previous"] == "Sumaiya Afrin"
    assert s_changes["name"]["updated"] == "Sumaiya Afrin Eva"
    assert s_changes["phone"]["updated"] == "+8801800445566"

    setting_log = next(item for item in logs if item["entity_type"] == "setting")
    set_changes = {c["field"]: c for c in setting_log["details"]["changes"]}
    assert set_changes["enabled"]["previous"] is False
    assert set_changes["enabled"]["updated"] is True

    routine_log = next(item for item in logs if item["entity_type"] == "routine")
    r_changes = {c["field"]: c for c in routine_log["details"]["changes"]}
    assert r_changes["room"]["previous"] == "306"
    assert r_changes["room"]["updated"] == "401"
    assert r_changes["start_time"]["previous"] == "08:00 AM"
    assert r_changes["start_time"]["updated"] == "08:50 AM"
