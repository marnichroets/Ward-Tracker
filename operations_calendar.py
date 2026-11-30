
"""Calendar views derived directly from constituency records."""
from datetime import date, datetime, timedelta
from typing import Literal
from uuid import UUID

from activity_calendar import resolve_logged_activity_geography
from activity_records import has_trusted_campaign_link, is_reportable_activity
from leadership_reporting import entry_date, safe_normalize_actual_ward_value
from service_issues import Required, Short, StrictModel, Version
from week_dates import SAST

MEETINGS = "constituency_meetings"
PUBLIC_MUNICIPALITIES = {"Amahlathi", "Raymond Mhlaba"}


class MeetingInput(StrictModel):
    title: Required
    day: date
    time: Short = ""
    venue: Short = ""
    municipality: Literal["", "Amahlathi", "Raymond Mhlaba"] = ""
    status: Literal["planned", "completed", "cancelled"] = "planned"


class MeetingChange(MeetingInput):
    version: Version


class MeetingCreate(MeetingInput):
    request_id: UUID


def meeting_fields(body, today):
    if body.time and not valid_time(body.time):
        raise ValueError("Enter a valid meeting time.")
    if body.status == "completed" and body.day > today:
        raise ValueError("A future meeting cannot be marked completed.")
    return body.model_dump(exclude={"version", "request_id"}, mode="json")


def valid_time(value):
    try:
        return len(value) == 5 and datetime.strptime(value, "%H:%M").strftime("%H:%M") == value
    except (ValueError, TypeError):
        return False


def period(start, end):
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    if last < first or (last - first).days > 41:
        raise ValueError("Choose a calendar range of up to 42 days.")
    return first, last


def calendar_fields(event_id, kind, title, day, time="", municipality="", **details):
    return {
        "id": str(event_id), "kind": kind, "title": title, "day": day.isoformat(),
        "time": time if valid_time(time) else "", "municipality": municipality, **details,
    }


def activity_events(entries, campaigns, roster_names, municipality_by_person, actual_wards,
                    start, end, today, current_time=None):
    def signature(campaign_id, day, title, time, venue):
        return (str(campaign_id), day, title.casefold(), time, venue.strip().casefold())

    geography = {c["id"]: (c.get("municipality") or "", c.get("wards") or []) for c in campaigns}
    rows = []
    materialized = set()
    for entry in entries:
        day = entry_date(entry)
        if not day or not start <= day <= end or not is_reportable_activity(entry):
            continue
        title = entry.get("type_display") or entry.get("type") or "Activity"
        time = entry.get("start_time") or ""
        venue = entry.get("venue") or ""
        campaign_id = entry.get("campaign_id") if has_trusted_campaign_link(entry) else None
        if campaign_id:
            materialized.add(signature(campaign_id, day, title, time, venue))
        municipality, ward = resolve_logged_activity_geography(
            entry, municipality_by_person, actual_wards, geography,
        )
        end_time = entry.get("end_time") or time
        planned = day > today or (day == today and current_time and valid_time(end_time) and end_time > current_time)
        rows.append(calendar_fields(
            "activity:" + str(entry["id"]), "activity", title, day, time, municipality,
            status="planned" if planned else "completed", ward=ward, venue=venue,
            councillor=entry.get("name", ""),
        ))
    for campaign in campaigns:
        if campaign.get("submission_status") == "draft":
            continue
        for i, plan in enumerate(campaign.get("planned_activities") or []):
            try:
                day = date.fromisoformat(plan.get("date") or "")
            except ValueError:
                continue
            if not start <= day <= end:
                continue
            title, time, venue = (plan.get(key) or "" for key in ("activity_type", "time", "area"))
            key = signature(campaign["id"], day, title, time, venue)
            if key in materialized:
                continue
            rows.append(calendar_fields(
                f"campaign:{campaign['id']}:{i}", "activity", title or "Campaign activity", day, time,
                campaign.get("municipality") or "", status="planned",
                ward=", ".join(campaign.get("wards") or []), venue=venue,
                councillor=roster_names.get(campaign.get("person_id"), ""),
            ))
    return rows


def service_events(issues, escalations, start, end):
    rows = []

    def add(record, kind, title, stamp, status):
        if not stamp:
            return
        local = datetime.fromisoformat(stamp).astimezone(SAST)
        if not start <= local.date() <= end:
            return
        # Positive allowlist: no description, area, reference, meter,
        # evidence, notes, contact details or user-supplied display labels.
        municipality = record.get("municipality")
        municipality = municipality if municipality in PUBLIC_MUNICIPALITIES else ""
        rows.append(calendar_fields(
            f"{kind}:{record['_id']}", kind, title, local.date(), local.strftime("%H:%M"), municipality,
            status=status, ward=safe_normalize_actual_ward_value(record.get("ward")),
        ))

    for issue in issues:
        if not issue.get("reported_at"):
            continue
        service = "Water" if issue.get("service") == "water" else "Electricity"
        status = "independently verified" if issue.get("verified_at") else "councillor confirmed"
        add(issue, "report", f"{service} issue reported externally", issue["reported_at"], status)
        if not issue.get("resolved_at"):
            add(issue, "followup", f"{service} follow-up", issue.get("followup_at"), "scheduled")
        add(issue, "resolution", f"{service} issue resolved", issue.get("resolved_at"), "resolved")
    for escalation in escalations:
        add(escalation, "escalation", "Eskom escalation submitted", escalation.get("created_at"), escalation["status"])
        add(escalation, "actioned", "Eskom escalation actioned externally", escalation.get("actioned_at"), "actioned")
        if not escalation.get("issue_id"):
            add(escalation, "resolution", "Eskom escalation resolved", escalation.get("resolved_at"), "resolved")
    return rows


def ordered(rows):
    return sorted(rows, key=lambda row: (row["day"], row["time"] or "99:99", row["kind"], row["title"], row["id"]))
