
"""Service delivery issues and privacy-preserving summaries."""
import json
import os
from collections import Counter
from datetime import date, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints

from leadership_reporting import safe_normalize_actual_ward_value, split_ward_key
from service_delivery import iso, valid_eskom_municipality
from week_dates import SAST

COLLECTION = "service_delivery_issues"
SUPPLIES = {"water": {"bulk", "reticulation", "unknown"}, "electricity": {"eskom", "municipal", "unknown"}}
Required = Annotated[str, StringConstraints(min_length=1, max_length=160)]
Short = Annotated[str, StringConstraints(max_length=160)]
Description = Annotated[str, StringConstraints(min_length=1, max_length=1200)]
FaultDescription = Annotated[str, StringConstraints(max_length=1200)]
Meter = Annotated[str, StringConstraints(pattern=r"^(?:[A-Za-z0-9][A-Za-z0-9 /-]{0,119})?$")]
Version = Annotated[int, Field(ge=1, strict=True)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class IssueFields(StrictModel):
    service: Literal["water", "electricity"]
    supply: Literal["bulk", "reticulation", "eskom", "municipal", "unknown"]
    area: Short
    description: FaultDescription
    municipality: Short = ""
    ward: Short = ""
    authority: Short = ""
    hazard: bool = False
    supplier_confirmed: bool = False


class ReportFields(StrictModel):
    reported_at: AwareDatetime | None
    channel: Literal["whatsapp", "phone", "email", "in_person", "portal", "other"]
    official: Short = ""
    reference: Short = ""
    no_reference: bool = False
    meter: Meter = ""


class CreateIssue(IssueFields):
    request_id: UUID
    report: ReportFields | None = None


class EditIssue(IssueFields):
    version: Version
    report: ReportFields | None = None


class ConfirmReport(ReportFields):
    reported_at: AwareDatetime
    version: Version


class CompleteEskom(StrictModel):
    version: Version
    reference: Short = ""
    meter: Meter = ""
    area: Short = ""
    ward: Short = ""
    municipality: Short = ""
    description: FaultDescription = ""


ESKOM_DETAILS = ("reference", "meter", "area", "ward", "municipality", "description")


def missing_eskom_details(issue):
    if issue.get("supply") != "eskom" or issue.get("resolved_at"):
        return []
    missing = [key for key in ESKOM_DETAILS if not issue.get(key)]
    if issue.get("municipality") and not valid_eskom_municipality(issue["municipality"]):
        missing.append("municipality")
    if not issue.get("reported_at"):
        missing.insert(0, "reported_at")
    return missing


class EskomCheck(StrictModel):
    version: Version
    response: Literal["restored", "later"]


class VerifyReport(StrictModel):
    version: Version
    source: Description


class FollowUp(StrictModel):
    version: Version
    note: Description
    next_at: AwareDatetime | None = None


class ResolveIssue(StrictModel):
    version: Version
    note: Description


class RequestEscalation(StrictModel):
    meter: Meter = ""
    reference: Short = ""
    ward: Short = ""
    municipality: Short = ""


BUILT_IN_CONTACTS = {
    "Eskom": {"label": "Alfred on WhatsApp · 0860 037 566", "url": "https://wa.me/27860037566", "whatsapp": "+27860037566"},
}


def contacts():
    """Only the WhatsApp channel supplied by the constituency leader."""
    return dict(BUILT_IN_CONTACTS)


def municipality_name(value):
    return {"amahlathi": "Amahlathi", "raymond mhlaba": "Raymond Mhlaba"}.get(value.casefold(), value)


def checked_fields(body, actor):
    if body.supply not in SUPPLIES[body.service]:
        raise ValueError("Choose the relevant supply type.")
    if body.supply != "eskom" and not (body.area and body.description):
        raise ValueError("Enter the affected area and a brief fault description.")
    if body.hazard and body.service != "electricity":
        raise ValueError("The immediate electrical hazard flag applies to electricity issues.")
    if body.service == "electricity" and body.supply in {"eskom", "municipal"} and not body.supplier_confirmed:
        raise ValueError("Check the resident’s electricity bill or prepaid receipt and confirm the supplier.")
    data = body.model_dump(include=set(IssueFields.model_fields))
    municipality = municipality_name(body.municipality or actor.get("municipality", ""))
    ward = body.ward or actor.get("ward", "")
    authority = {
        "bulk": "Amathole District Municipality",
        "reticulation": body.authority,
        "eskom": "Eskom",
    }.get(body.supply, body.authority)
    if body.supply == "municipal" and not authority and municipality in {"Amahlathi", "Raymond Mhlaba"}:
        authority = f"{municipality} Local Municipality"
    return {**data, "authority": authority, "municipality": municipality,
            "ward": safe_normalize_actual_ward_value(ward) or ward}


def checked_report(issue, body, now):
    if body.reported_at is None and issue["supply"] != "eskom":
        raise ValueError("Enter the date and time of the external report.")
    if body.reported_at and body.reported_at > now:
        raise ValueError("The external report time must be in the past.")
    if issue.get("supply") == "unknown" or not issue.get("authority"):
        raise ValueError("Confirm the responsible authority on the draft before recording the external report.")
    if issue["supply"] == "eskom" and not issue["hazard"] and body.channel != "whatsapp":
        raise ValueError("Record the original Eskom WhatsApp report.")
    if not body.reference and not body.no_reference:
        raise ValueError("Enter the reference number or confirm that no reference was provided.")
    if body.reference and body.no_reference:
        raise ValueError("Choose either a reference number or no reference provided.")
    return {
        "reported_at": iso(body.reported_at) if body.reported_at else None, "channel": body.channel, "official": body.official,
        "reference": body.reference, "no_reference": body.no_reference,
        "meter": body.meter if issue["supply"] == "eskom" else "",
    }


def summarize(rows):
    result = Counter()
    for row in rows:
        result["captured"] += 1
        if row.get("reported_at"):
            result["reported"] += 1
            result["verified" if row.get("verified_at") else "councillor_confirmed"] += 1
        else:
            result["drafts"] += 1
        if row.get("resolved_at"):
            result["resolved"] += 1
    return {key: result[key] for key in ("captured", "drafts", "reported", "councillor_confirmed", "verified", "resolved")}


async def report_summary(collection, period, *, municipality=None, ward=None, person_id=None):
    query = {}
    if municipality:
        query["municipality"] = municipality
    if ward:
        ward_municipality, ward_value = split_ward_key(ward)
        if ward_municipality and municipality and ward_municipality != municipality:
            return None
        if ward_municipality:
            query["municipality"] = ward_municipality
        query["ward"] = safe_normalize_actual_ward_value(ward_value) or ward_value
    if person_id:
        query["owner_slug"] = person_id
    start, end = (date.fromisoformat(period[key]) for key in ("start_date", "end_date"))
    lower = iso(datetime.combine(start, datetime.min.time(), SAST))
    upper = iso(datetime.combine(end + timedelta(days=1), datetime.min.time(), SAST))
    records = [row async for row in collection.find(query, dict.fromkeys(
        ("created_at", "reported_at", "verified_at", "resolved_at"), 1,
    ))]
    # Compare the event that each metric actually counts against the selected window.
    # Verification is a current attribute of reports made in that window.
    def in_period(value):
        return bool(value and lower <= value < upper)

    result = {
        "captured": sum(in_period(r.get("created_at")) for r in records),
        "drafts": sum(in_period(r.get("created_at")) and not r.get("reported_at") for r in records),
        "reported": sum(in_period(r.get("reported_at")) for r in records),
        "verified": sum(in_period(r.get("reported_at")) and bool(r.get("verified_at")) for r in records),
        "resolved": sum(in_period(r.get("resolved_at")) for r in records),
    }
    result["councillor_confirmed"] = result["reported"] - result["verified"]
    return result if any(result.values()) else None


def report_rows(summary):
    return [
        ("Issues captured in period", summary["captured"]),
        ("Captured in period and still draft", summary["drafts"]),
        ("Externally reported in period", summary["reported"]),
        ("Councillor-confirmed only", summary["councillor_confirmed"]),
        ("Independently verified", summary["verified"]),
        ("Resolved in period", summary["resolved"]),
    ]
