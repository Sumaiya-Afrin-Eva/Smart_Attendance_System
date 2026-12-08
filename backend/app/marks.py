from datetime import timedelta

FULL_MARKS = 10
FULL_AT = 90.0
INCOMPLETE_BELOW = 60.0
LATE_AFTER_MINUTES = 10


def effective_attendance_status(record_status: str | None, start_at=None, marked_at=None) -> str:
    """Classify an attendance record as 'present', 'late' (>10 min after class start), or 'absent'."""
    if not record_status or record_status == "absent":
        return "absent"
    if record_status == "late":
        return "late"
    if start_at is not None and marked_at is not None:
        if marked_at > start_at + timedelta(minutes=LATE_AFTER_MINUTES):
            return "late"
    return "present"


def effective_attended_count(present: int, late: int) -> int:
    """2 lates count as 1 present; a single remaining late also counts as 1 present."""
    return present + (late + 1) // 2


def attendance_percent(attended: int, held: int) -> float | None:
    if held == 0:
        return None
    return round(attended / held * 100, 1)


def attendance_marks(percent: float | None) -> dict:
    if percent is None:
        return {"marks": None, "grade": "no_classes", "label": "No classes yet"}
    if percent >= FULL_AT:
        return {"marks": FULL_MARKS, "grade": "full", "label": "Full marks"}
    if percent < INCOMPLETE_BELOW:
        return {"marks": None, "grade": "incomplete", "label": "Incomplete"}
    marks = (percent - INCOMPLETE_BELOW) / (FULL_AT - INCOMPLETE_BELOW) * FULL_MARKS
    return {"marks": round(marks, 1), "grade": "partial", "label": "Partial marks"}


RULE = {
    "full_marks": FULL_MARKS,
    "full_at": FULL_AT,
    "incomplete_below": INCOMPLETE_BELOW,
}
