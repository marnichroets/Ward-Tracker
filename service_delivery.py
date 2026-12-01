
"""Eligibility and aggregate reporting for the Eskom escalation register."""
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints

from leadership_reporting import safe_normalize_actual_ward_value, split_ward_key
from week_dates import SAST

WAIT = timedelta(hours=72)
COLLECTION = "eskom_escalation_requests"
EscalationStatus = Literal["new", "actioned", "resolved"]
Short = Annotated[str, StringConstraints(min_length=1, max_length=160)]


class EscalationInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    reported_at: AwareDatetime
    reference: Short
    meter: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9][A-Za-z0-9 /-]{0,119}$")]
    area: Short
    ward: Short
    municipality: Short
    description: Annotated[str, StringConstraints(min_length=1, max_length=2400)]
    whatsapp_confirmed: Literal[True]
    unresolved: Literal[True]
    immediate_hazard: Literal[False]


class StatusInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: EscalationStatus
    version: Annotated[int, Field(strict=True, ge=1)]


def enabled() -> bool:
    # Service Delivery follows the roster-name selection model. Leadership
    # actions are separately protected by the existing Constituency Leader PIN.
    return True


def now_utc():
    return datetime.now(timezone.utc)


def iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat(timespec="microseconds")


def eligibility_time(instant: datetime) -> datetime:
    return instant.astimezone(timezone.utc) + WAIT


def request_key(owner_id, reference: str) -> str:
    return f"eskom:{owner_id}:{reference.strip().casefold()}"


def valid_eskom_municipality(value: str) -> bool:
    return bool(value.strip()) and value.strip().casefold() not in {
        "unknown", "unconfirmed", "other", "other / unconfirmed", "n/a",
    }


def escalation_fields(body: EscalationInput, now: datetime) -> dict:
    if body.reported_at > now:
        raise ValueError("Enter the original Eskom report date and time in the past.")
    eligible = eligibility_time(body.reported_at)
    if now < eligible:
        local = eligible.astimezone(SAST).strftime("%d %b %Y at %H:%M:%S SAST")
        raise ValueError(f"This escalation becomes eligible on {local}.")
    if not valid_eskom_municipality(body.municipality):
        raise ValueError("Enter the name of the affected municipality.")
    municipality = {"amahlathi": "Amahlathi", "raymond mhlaba": "Raymond Mhlaba"}.get(
        body.municipality.casefold(), body.municipality,
    )
    return {
        "reported_at": iso(body.reported_at),
        "eligible_at": iso(eligible),
        "reference": body.reference,
        "meter": body.meter,
        "area": body.area,
        "ward": safe_normalize_actual_ward_value(body.ward) or body.ward,
        "municipality": municipality,
        "description": body.description,
    }


def summarize(escals) -> dict:
    counts = Counter(item["status"] for item in escals)
    return {
        "total": sum(counts.values()), "new": counts["new"], "actioned": counts["actioned"],
        "outstanding": counts["new"] + counts["actioned"], "resolved": counts["resolved"],
    }


async def report_summary(collection, period, *, municipality=None, ward=None, person_id=None):
    """Count submitted Eskom escalation requests, grouped by current status."""
    query = {}
    if municipality:
        query["municipality"] = municipality
    if ward:
        ward_municipality, ward_part = split_ward_key(ward)
        query["ward"] = safe_normalize_actual_ward_value(ward_part) or ward_part
        if ward_municipality:
            if municipality and municipality != ward_municipality:
                return None
            query["municipality"] = ward_municipality
    if person_id:
        query["owner_slug"] = person_id
    start, end = (date.fromisoformat(period[key]) for key in ("start_date", "end_date"))
    midnight = datetime.min.time()
    query["created_at"] = {
        "$gte": iso(datetime.combine(start, midnight, tzinfo=SAST)),
        "$lt": iso(datetime.combine(end + timedelta(days=1), midnight, tzinfo=SAST)),
    }
    summary = summarize([row async for row in collection.find(query, {"status": 1})])
    return summary if summary["total"] else None


def report_rows(summary):
    return [
        ("Eskom escalation requests", summary["total"]),
        ("New", summary["new"]), ("Actioned", summary["actioned"]),
        ("Outstanding", summary["outstanding"]), ("Resolved", summary["resolved"]),
    ]
