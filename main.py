import json
# trigger redeploy
import os
import re
import io
import csv
import hashlib
import hmac
import secrets
import asyncio
import time
from datetime import date, datetime, timedelta, timezone
from typing import Optional, List, Literal

from fastapi import FastAPI, HTTPException, Depends, Header, UploadFile, File, Form, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import StreamingResponse, Response
from pydantic import BaseModel, Field
from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorGridFSBucket
from bson import ObjectId
from bson.errors import InvalidId
from pymongo.errors import DuplicateKeyError
from jose import jwt, JWTError
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.chart import BarChart, LineChart, Reference
from openpyxl.drawing.image import Image as XLImage
from PIL import Image, UnidentifiedImageError
import certifi
import ssl

from week_dates import (
    SAST,
    DAY_LABELS,
    DAY_OFFSET,
    DAY_ORDER,
    MONTHS,
    activity_date_for_day,
    activity_date_for_day_date,
    current_month_key,
    current_week_key,
    format_week_label,
    month_bounds,
    month_label,
    next_month_key,
    normalise_new_activity_date,
    previous_month_key,
    reporting_week_end,
    reporting_week_start,
    sast_today,
    validate_campaign_activity_date,
    validate_campaign_date_range,
    recommended_campaign_activities,
    validate_candidate_week_key,
    validate_month_key,
    week_key_and_day_for_date,
)
from smartsheet_reporting import (
    CANVASSING,
    DEFAULT_CONSTITUENCY,
    PRESENCE,
    PUBLIC_STREET_MEETING,
    REVIEWABLE_CATEGORIES,
    is_new_other_submission,
    review_entries,
    reporting_metadata_for_submission,
    smartsheet_csv_bytes,
    smartsheet_workbook_all_categories_bytes,
    smartsheet_xlsx_bytes,
    summarize_smartsheet_entries,
    validate_time_range,
    normalise_venue,
)
from activity_validation import location_is_ward_only
from activity_config import OFFICIAL_ACTIVITY_TYPES, activity_config_response, campaign_themes
from activity_records import (
    CONFIRMED_DUPLICATE,
    DUPLICATE_REVIEW_STATUSES,
    NOT_DUPLICATE,
    NOT_REVIEWED,
    POSSIBLE_DUPLICATE,
    activity_duplicate_kind,
    campaign_duplicate_likely,
    duplicate_review_status,
    is_reportable_activity,
    planned_activity_duplicate,
    CAMPAIGN_FLOW, EXPLICIT_SELECTOR, COORDINATOR_CONFIRMED,
    LEGACY_UNVERIFIED, campaign_link_source, has_trusted_campaign_link,
)
import official_capture
import leadership_reporting
import meeting_pack
import meeting_attachments
import pdf_page_preview
import people_directory
import pdf_reports
import oversight_reporting
import activity_calendar
import service_delivery
import service_issues
import operations_calendar
import staff_accounts
from service_delivery_api import router_for as service_delivery_router


# Atlas on this host rejects TLS 1.3 (TLSV1_ALERT_INTERNAL_ERROR); cap at TLS 1.2.
_original_create_default_context = ssl.create_default_context


def _create_default_context_tls12(*args, **kwargs):
    context = _original_create_default_context(*args, **kwargs)
    context.maximum_version = ssl.TLSVersion.TLSv1_2
    return context


ssl.create_default_context = _create_default_context_tls12

# ---------- Config ----------
MONGO_URI = os.environ["MONGO_URI"]                     # required - set in Railway
DB_NAME = os.environ.get("DB_NAME", "ward_tracker")
ADMIN_PIN = os.environ["ADMIN_PIN"]                      # required - your coordinator PIN
JWT_SECRET = os.environ["JWT_SECRET"]                    # required - long random string
JWT_ALGO = "HS256"
JWT_EXPIRE_DAYS = 30
# No production fallback to a shared/demo leader PIN. Without a configured
# leader credential, the login endpoint must reject every attempt.
DEFAULT_LEADER_PIN_HASH = "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4"  # test compatibility only, not a runtime default
LEADER_PIN_HASH = (
    os.environ.get("COORDINATOR_LEADER_PIN_HASH")
    or os.environ.get("LEADER_PIN_HASH")
    or ""
)
LEADER_PIN = os.environ.get("COORDINATOR_LEADER_PIN") or os.environ.get("LEADER_PIN")
FRONTEND_ORIGIN = os.environ.get("FRONTEND_ORIGIN", "*")  # set to your Vercel URL once deployed
LOGO_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "logo.png")
CONSTITUENCY = os.environ.get("CONSTITUENCY", DEFAULT_CONSTITUENCY)
PHO_LOGIN_FAILURES: dict[str, list[float]] = {}
PHO_LOGIN_MAX_ATTEMPTS = 5
PHO_LOGIN_WINDOW_SECONDS = 15 * 60
PHO_DUMMY_PASSWORD_RECORD = staff_accounts.hash_password("ward-tracker-dummy-password-for-timing")

app = FastAPI(title="Ntsikana Ward Tracker API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_ORIGIN] if FRONTEND_ORIGIN != "*" else ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Meeting-Pages"],
)
# Leadership dashboard JSON is ~300 KB for a 12-week view and compresses
# ~17x; only applied when the browser sends Accept-Encoding: gzip.
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)

# Motor currently asks for the policy loop while constructing GridFS. Python
# 3.14 no longer creates one implicitly, so establish it once when absent.
try:
    asyncio.get_event_loop()
except RuntimeError:
    asyncio.set_event_loop(asyncio.new_event_loop())
client = AsyncIOMotorClient(MONGO_URI, tlsCAFile=certifi.where())
db = client[DB_NAME]
entries_col = db["entries"]
roster_col = db["roster"]
people_col = db["people_directory"]
campaigns_col = db["campaigns"]
activity_audit_col = db["activity_audit"]
evidence_bucket = AsyncIOMotorGridFSBucket(db, bucket_name="evidence_photos")
MAX_EVIDENCE_PHOTO_BYTES = 6 * 1024 * 1024
MAX_EVIDENCE_IMAGE_SIDE = 1800
MAX_EVIDENCE_IMAGE_PIXELS = 24_000_000
SUPPORTED_EVIDENCE_FORMATS = {"JPEG": "image/jpeg", "PNG": "image/png", "WEBP": "image/webp"}


@app.on_event("startup")
async def ensure_indexes():
    await entries_col.create_index([("person_id", 1), ("week_key", 1)])
    await entries_col.create_index([("person_id", 1), ("activity_date", 1), ("type", 1)])
    await entries_col.create_index("duplicate_review_status")
    await roster_col.create_index("name_slug", unique=True)
    await people_col.create_index("directory_key", unique=True)
    # Additive only: existing entries documents have no campaign_id field at
    # all, which Mongo indexes identically to campaign_id: null — no backfill
    # needed for this index to be useful once campaign-linked activities exist.
    await entries_col.create_index("campaign_id")
    await entries_col.create_index([("campaign_id", 1), ("activity_date", 1)])
    await entries_col.create_index("activity_date")
    await entries_col.create_index([("week_key", 1), ("person_id", 1)])
    # Partial: only applies to documents that actually have a recurrence_id
    # (i.e. generated by the repeat-activity endpoint), so every existing and
    # future non-recurring activity is completely untouched by this
    # constraint. Enforces "a retry of the same repeat request can't
    # duplicate an occurrence" at the database level, on top of the
    # application-level pre-check in create_campaign_activity_repeat.
    await entries_col.create_index(
        [("recurrence_id", 1), ("activity_date", 1)],
        unique=True,
        partialFilterExpression={"recurrence_id": {"$exists": True}},
    )
    await campaigns_col.create_index([("person_id", 1), ("start_date", -1)])
    await campaigns_col.create_index([("start_date", 1), ("end_date", 1)])
    await campaigns_col.create_index([("submission_status", 1), ("campaign_manager_capture_status", 1)])
    await campaigns_col.create_index("official_review_required")


# ---------- Helpers ----------

# Phase 5.1 (wording updated in the 5.1.1 municipality-label correction): a
# new activity's location must be an actual place, not the candidate's
# roster ward/municipality restated (the coordinator needs a real place to
# transcribe into the official Campaign Manager). Shared by ordinary and
# campaign activity creation so the message/rule never drifts between the
# two paths. The underlying `ward` field/column is unchanged — this is a
# candidate-facing wording choice only ("Municipality" in the UI).
LOCATION_REQUIRED_MESSAGE = "Please enter the specific location or venue within your municipality."


def slugify(s: str) -> str:
    s = s.strip().lower()
    s = re.sub(r"[^a-z0-9]+", "-", s)
    return s.strip("-")


def oid_str(doc: dict) -> dict:
    doc = dict(doc)
    doc["id"] = str(doc.pop("_id"))
    return doc


def enrich_entry(doc: dict) -> dict:
    doc = dict(doc)
    week_key = doc.get("week_key")
    day = doc.get("day")
    if week_key:
        doc["week_label"] = format_week_label(week_key)
    if week_key and day in DAY_OFFSET and not doc.get("activity_date"):
        doc["activity_date"] = activity_date_for_day(week_key, day)
    # Additive, read-time-only defaults (Phase 4): a historical document with
    # no capture_status/official_activity_type is never rewritten — this
    # dict mutation is never persisted back to Mongo. CandidateEntryOut
    # doesn't declare these fields, so FastAPI's response_model filtering
    # already keeps them out of every candidate-facing response regardless.
    doc["capture_status"] = official_capture.resolve_capture_status(doc)
    doc["official_activity_type"] = official_capture.resolve_official_activity_type(doc)
    return doc


def entry_for_response(doc: dict) -> dict:
    return enrich_entry(oid_str(doc))


async def hydrate_entry_participants(doc: dict) -> dict:
    doc = dict(doc)
    ids = normalize_participant_ids(doc.get("participant_ids"))
    doc["participant_ids"] = ids
    doc["other_participants"] = normalize_other_participants(doc.get("other_participants"))
    doc["evidence_photos"] = normalize_evidence_refs(doc.get("evidence_photos"))
    participants = []
    if ids:
        roster_docs = [oid_str(r) async for r in roster_col.find({"name_slug": {"$in": ids}})]
        by_slug = {r.get("name_slug"): r for r in roster_docs}
        for pid in ids:
            person = by_slug.get(pid)
            if person:
                participants.append({
                    "id": pid,
                    "name": person.get("name") or pid,
                    "ward": person.get("actual_ward") or person.get("ward") or "",
                    "municipality": person.get("municipality") or "",
                })
    doc["roster_participants"] = participants
    return doc


async def entry_for_response_hydrated(doc: dict) -> dict:
    return await hydrate_entry_participants(entry_for_response(doc))


async def validate_evidence_refs_for_person(refs: list[dict], person_id: str) -> None:
    """Photo evidence is optional — an empty/missing list is always valid
    and needs no further checking. Any refs that ARE present must still
    belong to this candidate and carry a valid access token."""
    for ref in refs:
        try:
            oid = ObjectId(ref["id"])
            stream = await evidence_bucket.open_download_stream(oid)
        except Exception:
            raise HTTPException(400, "Photo evidence could not be found. Please upload it again.")
        metadata = getattr(stream, "metadata", {}) or {}
        if metadata.get("owner_person_id") != person_id:
            raise HTTPException(400, "Photo evidence does not match this councillor.")
        if not hmac.compare_digest(str(ref.get("access_token") or ""), str(metadata.get("access_token") or "")):
            raise HTTPException(400, "Photo evidence could not be verified. Please upload it again.")


async def mark_evidence_attached(refs: list[dict], person_id: str, activity_id: str) -> None:
    ids = []
    for ref in refs or []:
        try:
            ids.append(ObjectId(ref["id"]))
        except Exception:
            continue
    if not ids:
        return
    try:
        await db["evidence_photos.files"].update_many(
            {"_id": {"$in": ids}, "metadata.owner_person_id": person_id},
            {"$set": {
                "metadata.attached": True,
                "metadata.activity_id": activity_id,
                "metadata.attached_at": datetime.now(timezone.utc).isoformat(),
            }},
        )
    except Exception:
        # The activity already stores verified photo refs. If a metadata marker
        # update fails, do not roll back or rewrite the submitted activity.
        pass


async def validate_participant_ids(ids: list[str], previously_attached_ids: list[str] | None = None) -> None:
    if not ids:
        return
    found = {
        doc.get("name_slug")
        async for doc in roster_col.find({"name_slug": {"$in": ids}}, {"name_slug": 1, "active": 1})
        if doc.get("active") is not False
    }
    # Preserve participants already recorded on this same historical activity,
    # even if they have since been deactivated. New additions must be active.
    previously_attached = set(previously_attached_ids or [])
    if any(pid not in found and pid not in previously_attached for pid in ids):
        raise HTTPException(400, "One or more selected roster participants could not be found.")


def normalize_name_words(name: str) -> set:
    # Strips titles like "(CLLR)" so a name typed without middle names/suffixes
    # still matches its fuller roster form.
    name = re.sub(r"\([^)]*\)", "", name)
    name = re.sub(r"[^a-z0-9\s]", "", name.lower())
    return set(w for w in name.split() if w)


def names_match(a: str, b: str) -> bool:
    words_a, words_b = normalize_name_words(a), normalize_name_words(b)
    if not words_a or not words_b:
        return False
    return words_a <= words_b or words_b <= words_a


def roster_confirmed_wards(roster_person: dict) -> list[str]:
    wards = [
        w for value in (roster_person.get("actual_wards") or [])
        if (w := leadership_reporting.safe_normalize_actual_ward_value(value))
    ]
    if wards:
        return sorted(dict.fromkeys(wards), key=leadership_reporting.natural_ward_key)
    single = leadership_reporting.safe_normalize_actual_ward_value(roster_person.get("actual_ward")) if roster_person.get("actual_ward") else ""
    return [single] if single else []


def resolve_ward_for_roster_person(roster_person: dict, client_ward: Optional[str]) -> str:
    """A candidate confirmed to exactly one ward always logs against that
    ward. A candidate confirmed to several must say which one on every
    activity — one activity must never be silently counted against every
    ward they hold — so the client-selected ward is required and validated
    against their own confirmed list; anything else (including a candidate
    with no confirmed ward at all yet) keeps the pre-existing behavior of
    storing the roster's own ward/municipality text as-is."""
    confirmed = roster_confirmed_wards(roster_person)
    if len(confirmed) == 1:
        return confirmed[0]
    if len(confirmed) > 1:
        selected = leadership_reporting.safe_normalize_actual_ward_value(client_ward) if client_ward else ""
        if selected not in confirmed:
            raise HTTPException(400, "Please select which of your confirmed wards this activity is for.")
        return selected
    return roster_person.get("ward", "")


async def resolve_and_canonicalize_person(body: "EntryIn") -> None:
    """Validate the submitted candidate against the official roster and replace
    whatever name/ward/person_id the client sent with the roster's canonical
    values. This is the backend enforcement point: it runs for every entry
    create/update regardless of whether the request came through the UI, so a
    direct API call cannot invent a new person or attach itself to the wrong
    roster identity by spelling/case/abbreviation variation. A multi-ward
    candidate's own selected ward (already in body.ward from the client) is
    validated, not blindly trusted — see resolve_ward_for_roster_person."""
    roster_person = await roster_col.find_one({"name_slug": slugify(body.name)})
    if not roster_person or roster_person.get("active") is False:
        raise HTTPException(400, "Please select an active name from the roster.")
    body.name = roster_person["name"]
    # The roster ward remains the owner/assignment ward for all activities.
    # Oversight location is stored separately and never grants ward access.
    confirmed = roster_confirmed_wards(roster_person)
    # Other-work locations never alter the official roster assignment.
    # Multi-ward councillors using this option are left unattributed to a
    # particular home ward instead of silently selecting one.
    other_location = bool(body.work_municipality or body.work_ward)
    if other_location and str(roster_person.get("municipality") or leadership_reporting.municipality_from_text(roster_person.get("ward")) or "").strip().casefold() != "raymond mhlaba":
        raise HTTPException(400, "Other work locations are currently available only to Raymond Mhlaba councillors.")
    if other_location and oversight_reporting.is_oversight({"type_display": body.type_display, "type": body.type}):
        raise HTTPException(400, "Use the oversight visit location fields for oversight.")
    if other_location and len(confirmed) > 1 and not body.ward:
        body.ward = roster_person.get("ward", "")
    elif oversight_reporting.is_oversight({"type_display": body.type_display, "type": body.type}) and len(confirmed) > 1 and not body.ward:
        # This value identifies the councillor's roster assignment, not the
        # oversight destination. A visit outside their wards is allowed.
        body.ward = confirmed[0]
    else:
        body.ward = resolve_ward_for_roster_person(roster_person, body.ward)
    body.person_id = roster_person["name_slug"]


async def resolve_campaign_person_id(person_id: str) -> str:
    """Same roster-only identity enforcement as entries: a campaign may only
    belong to an actual roster person. `person_id` here is whatever identity
    string the client is currently using (today's frontend always sends the
    slug of the selected roster person's canonical name, which already
    equals that roster entry's name_slug) — re-slugifying it is a no-op for
    an already-canonical slug and correctly resolves a raw name too. The
    client-sent value is never trusted directly; only the roster's own
    name_slug is stored, exactly as resolve_and_canonicalize_person does for
    entries."""
    roster_person = await roster_col.find_one({"name_slug": slugify(person_id)})
    if not roster_person or roster_person.get("active") is False:
        raise HTTPException(400, "Please select an active name from the roster.")
    return roster_person["name_slug"]


CAMPAIGN_PURPOSES = ("tackling_problem", "delivery_success")
CAMPAIGN_CAPTURE_STATUSES = (official_capture.AWAITING_CAPTURE, official_capture.CAPTURED)
MATERIAL_CAMPAIGN_FIELDS = (
    "objective", "problem_description", "solution", "municipality", "wards", "area",
    "start_date", "end_date", "campaign_theme", "purpose", "includes_criticism",
    "campaign_message", "planned_activity_types", "planned_activities",
)


def _clean_names(values: Optional[list]) -> list[str]:
    return normalize_other_participants(values)


def _normalise_planned_activities(values: Optional[list]) -> list[dict]:
    out = []
    for index, value in enumerate(values or []):
        item = value.model_dump() if hasattr(value, "model_dump") else dict(value or {})
        out.append({
            "id": str(item.get("id") or f"plan-{index + 1}"),
            "date": str(item.get("date") or "").strip(),
            "time": str(item.get("time") or "").strip(),
            "activity_type": str(item.get("activity_type") or "").strip(),
            "area": re.sub(r"\s+", " ", str(item.get("area") or "").strip()),
            "duplicate_override": bool(item.get("duplicate_override")),
        })
    out.sort(key=lambda item: (item["date"], item["time"], item["activity_type"], item["id"]))
    return out


def _blank_campaign_value(value) -> bool:
    """Treat whitespace and empty collections as missing campaign data."""
    if value is None:
        return True
    if isinstance(value, str):
        return not value.strip()
    if isinstance(value, (list, tuple, set, dict)):
        return not value
    return False


def _planned_activity_required_gaps(item: dict, start: Optional[date], end: Optional[date]) -> list[str]:
    """Return only required official-calendar fields that are absent/invalid.

    Area/venue is deliberately excluded: it remains optional. A placeholder or
    unknown activity type cannot make an otherwise empty row look complete.
    """
    item = item.model_dump() if hasattr(item, "model_dump") else dict(item or {})
    gaps = []
    raw_date = str(item.get("date") or "").strip()
    try:
        planned_date = date.fromisoformat(raw_date)
        if start and end and not (start <= planned_date <= end):
            raise ValueError
    except (TypeError, ValueError):
        gaps.append("Date")
    planned_time = str(item.get("time") or "").strip()
    if not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", planned_time):
        gaps.append("Time")
    activity_type = str(item.get("activity_type") or "").strip()
    if activity_type not in OFFICIAL_ACTIVITY_TYPES:
        gaps.append("Activity Type")
    return gaps


def _campaign_missing_fields(doc: dict) -> list[str]:
    missing = []
    def require_value(field: str, label: str) -> None:
        if _blank_campaign_value(doc.get(field)):
            missing.append(label)

    for field, label in (
        ("name", "Campaign name"), ("objective", "Objective"),
        ("problem_description", "Problem / issue"), ("solution", "Solution"),
        ("municipality", "Municipality"),
    ):
        require_value(field, label)

    ward_values = list(doc.get("wards") or [])
    if not ward_values and doc.get("ward_keys"):
        ward_values = [leadership_reporting.split_ward_key(key)[1] for key in doc.get("ward_keys") or []]
    if not ward_values and doc.get("ward"):
        ward_values = [doc.get("ward")]
    valid_wards = [leadership_reporting.safe_normalize_actual_ward_value(value) for value in ward_values]
    if not any(valid_wards):
        missing.append("Ward / wards")

    require_value("start_date", "Start date")
    require_value("end_date", "End date")
    themes = campaign_themes()
    if not themes or str(doc.get("campaign_theme") or "").strip() not in themes:
        missing.append("Campaign theme")
    if doc.get("purpose") not in CAMPAIGN_PURPOSES:
        missing.append("Campaign type")
    if not isinstance(doc.get("includes_criticism"), bool):
        missing.append("Criticism: Yes or No")
    require_value("campaign_message", "Campaign message")

    start = end = None
    try:
        start = date.fromisoformat(str(doc.get("start_date") or ""))
        end = date.fromisoformat(str(doc.get("end_date") or ""))
    except (TypeError, ValueError):
        pass
    planned_rows = list(doc.get("planned_activities") or [])
    complete_count = 0
    for index, item in enumerate(planned_rows):
        gaps = _planned_activity_required_gaps(item, start, end)
        if gaps:
            missing.append(f"planned activity {index + 1}: {', '.join(gaps)}")
        else:
            complete_count += 1
    minimum = None
    try:
        minimum = recommended_campaign_activities(str(doc.get("start_date") or ""), str(doc.get("end_date") or ""))
    except (TypeError, ValueError):
        pass
    if minimum is None:
        if complete_count == 0:
            missing.append("planned activities")
    elif complete_count < minimum:
        missing.append(f"planned activities ({complete_count} of {minimum})")
    return missing


def _validate_submitted_campaign(doc: dict) -> None:
    missing = _campaign_missing_fields(doc)
    if missing:
        raise HTTPException(400, {"message": f"{len(missing)} items still required", "missing_fields": missing})
    try:
        start, end = validate_campaign_date_range(doc["start_date"], doc["end_date"])
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if doc.get("purpose") not in CAMPAIGN_PURPOSES:
        raise HTTPException(400, "Please choose what type of campaign this is.")
    themes = campaign_themes()
    if doc.get("campaign_theme") not in themes:
        raise HTTPException(400, "Please choose a campaign theme from the available list.")
    minimum = recommended_campaign_activities(doc["start_date"], doc["end_date"])
    if len(doc.get("planned_activities") or []) < minimum:
        raise HTTPException(400, f"Please add at least {minimum} planned activities.")
    seen = []
    for item in doc.get("planned_activities") or []:
        if not item.get("date") or not item.get("time") or not item.get("activity_type"):
            raise HTTPException(400, "Each planned activity needs a date, time and activity type.")
        try:
            planned_date = date.fromisoformat(item["date"])
        except ValueError:
            raise HTTPException(400, "Please enter a valid planned activity date.")
        if planned_date < start or planned_date > end:
            raise HTTPException(400, "Planned activity dates must fall within the campaign dates.")
        if item["activity_type"] not in OFFICIAL_ACTIVITY_TYPES:
            raise HTTPException(400, "Please choose planned activities from the available list.")
        duplicate = next((prior for prior in seen if planned_activity_duplicate(prior, item)), None)
        if duplicate and not item.get("duplicate_override"):
            raise HTTPException(409, {
                "message": "This planned activity appears to have already been added.",
                "duplicate_kind": "planned_activity", "existing_id": duplicate.get("id"),
            })
        seen.append(item)


async def campaign_doc_from_body(
    body: "CampaignIn", roster_person: dict, *, draft: bool, allow_incomplete_submitted: bool = False
) -> dict:
    """Build campaign content while deriving geography from the roster."""
    name = (body.name or "").strip()
    confirmed_wards = roster_confirmed_wards(roster_person)
    selected_wards = []
    for raw in body.wards or []:
        ward = leadership_reporting.safe_normalize_actual_ward_value(raw)
        if ward and ward not in selected_wards:
            selected_wards.append(ward)
    if confirmed_wards:
        if len(confirmed_wards) == 1 and not selected_wards:
            selected_wards = confirmed_wards[:]
        if any(ward not in confirmed_wards for ward in selected_wards):
            raise HTTPException(400, "Please select only your confirmed campaign ward or wards.")
        if not draft and not selected_wards:
            raise HTTPException(400, "Please select the confirmed ward or wards for this campaign.")
    elif selected_wards:
        raise HTTPException(400, "This ward assignment has not been confirmed on the roster.")

    municipality = str(roster_person.get("municipality") or "").strip()
    if not municipality:
        municipality = leadership_reporting.municipality_from_text(roster_person.get("ward"))
    planned_rows = _normalise_planned_activities(body.planned_activities)
    derived_types = list(dict.fromkeys(item["activity_type"] for item in planned_rows if item["activity_type"]))
    planned_types = derived_types or list(dict.fromkeys(str(v or "").strip() for v in (body.planned_activity_types or []) if str(v or "").strip()))
    doc = {
        "name": name,
        "objective": str(body.objective or "").strip(),
        "problem_description": str(body.problem_description or "").strip(),
        "solution": str(body.solution or "").strip(),
        "municipality": municipality,
        "wards": selected_wards,
        "ward_keys": [leadership_reporting.ward_key(municipality, ward) for ward in selected_wards],
        "area": re.sub(r"\s+", " ", str(body.area or "").strip()),
        "start_date": str(body.start_date or "").strip(),
        "end_date": str(body.end_date or "").strip(),
        "campaign_theme": str(body.campaign_theme or "").strip(),
        "purpose": str(body.purpose or "").strip(),
        "includes_criticism": body.includes_criticism,
        "support_people": _clean_names(body.support_people),
        "campaign_message": str(body.campaign_message or "").strip(),
        "planned_activity_types": planned_types,
        "planned_activities": planned_rows,
        "submission_status": "draft" if draft else "submitted",
    }
    if draft:
        # Drafts may be incomplete, but parse/validate a date pair once both
        # exist so obviously broken ranges are not quietly retained.
        if doc["start_date"] and doc["end_date"]:
            try:
                validate_campaign_date_range(doc["start_date"], doc["end_date"])
            except ValueError as exc:
                raise HTTPException(400, str(exc))
    elif allow_incomplete_submitted and _campaign_missing_fields(doc):
        # Legacy submitted campaigns may be completed over several edits.
        # Validate supplied controlled values, but do not require every new
        # field in a single save or change the campaign's submitted status.
        if doc["start_date"] and doc["end_date"]:
            try:
                validate_campaign_date_range(doc["start_date"], doc["end_date"])
            except ValueError as exc:
                raise HTTPException(400, str(exc))
        if doc.get("campaign_theme") and doc["campaign_theme"] not in campaign_themes():
            raise HTTPException(400, "Please choose a campaign theme from the available list.")
        if doc.get("purpose") and doc["purpose"] not in CAMPAIGN_PURPOSES:
            raise HTTPException(400, "Please choose what type of campaign this is.")
        doc["submission_status"] = "submitted"
    else:
        _validate_submitted_campaign(doc)
    return doc


def derive_campaign_status(doc: dict, now: Optional[datetime] = None) -> str:
    """Planned/active/completed are pure functions of today vs the stored
    dates and are deliberately NOT persisted, so they can never drift out of
    sync with the calendar. archived_at is the only stored, manual state."""
    if doc.get("archived_at"):
        return "archived"
    if doc.get("submission_status") == "draft":
        return "draft"
    if not doc.get("start_date") or not doc.get("end_date"):
        return "unknown"
    today = sast_today(now)
    start = date.fromisoformat(doc["start_date"])
    end = date.fromisoformat(doc["end_date"])
    if today < start:
        return "planned"
    if today > end:
        return "completed"
    return "active"


def canonical_campaign_wards(doc: dict) -> list[str]:
    """Read canonical campaign ward fields without relying on rendered text."""
    values = list(doc.get("wards") or [])
    if not values:
        values = [leadership_reporting.split_ward_key(key)[1] for key in (doc.get("ward_keys") or [])]
    if not values and doc.get("ward"):
        values = [doc.get("ward")]
    wards = [leadership_reporting.safe_normalize_actual_ward_value(value) for value in values]
    return list(dict.fromkeys(ward for ward in wards if ward))


def campaign_for_response(doc: dict) -> dict:
    doc = oid_str(doc)
    # Legacy campaigns used `purpose` as free-text objective. Preserve that
    # content without pretending it was one of the new stable purpose enums.
    if doc.get("purpose") not in CAMPAIGN_PURPOSES:
        if not doc.get("objective") and doc.get("purpose"):
            doc["objective"] = doc["purpose"]
        doc["purpose"] = None
    doc.setdefault("submission_status", "submitted")
    doc.setdefault("problem_description", None)
    doc.setdefault("solution", None)
    doc.setdefault("municipality", None)
    doc["wards"] = canonical_campaign_wards(doc)
    if doc["wards"] and not doc.get("ward_keys"):
        doc["ward_keys"] = [leadership_reporting.ward_key(doc.get("municipality"), ward) for ward in doc["wards"]]
    doc.setdefault("area", None)
    doc.setdefault("campaign_theme", None)
    doc.setdefault("includes_criticism", None)
    doc.setdefault("support_people", [])
    doc.setdefault("campaign_message", None)
    doc.setdefault("planned_activity_types", [])
    doc.setdefault("planned_activities", [])
    doc.setdefault("campaign_manager_capture_status", official_capture.AWAITING_CAPTURE)
    doc.setdefault("constituency_calendar_capture_status", official_capture.AWAITING_CAPTURE)
    doc.setdefault("official_review_required", False)
    doc.setdefault("change_history", [])
    if doc.get("start_date") and doc.get("end_date"):
        doc["duration_days"] = (date.fromisoformat(doc["end_date"]) - date.fromisoformat(doc["start_date"])).days + 1
        doc["recommended_activity_minimum"] = recommended_campaign_activities(doc["start_date"], doc["end_date"])
    else:
        doc["duration_days"] = 0
        doc["recommended_activity_minimum"] = 0
    doc["completeness"] = {
        "ready": not _campaign_missing_fields(doc),
        "missing_fields": _campaign_missing_fields(doc),
    }
    doc["status"] = derive_campaign_status(doc)
    return doc


async def require_campaign_owner(campaign_id: str, person_id: str) -> tuple[dict, str]:
    """Resolve the caller's claimed identity against the roster (rejecting an
    unknown identity exactly like create_campaign does), then load the
    campaign only if it belongs to that resolved identity. A campaign that
    exists but belongs to someone else is deliberately indistinguishable
    from one that doesn't exist (404) — the same convention update_entry/
    delete_entry already use for person-scoped entries, so a wrong guess at
    someone else's campaign_id never confirms it exists or reveals its
    owner. There is no admin bypass here; this is candidate-facing only."""
    owner_person_id = await resolve_campaign_person_id(person_id)
    doc = await campaigns_col.find_one({"_id": ObjectId(campaign_id), "person_id": owner_person_id})
    if not doc:
        raise HTTPException(404, "Campaign not found")
    return doc, owner_person_id


async def require_roster_person(person_id: str) -> dict:
    """Fetch the full roster document for an already-resolved name_slug.
    Used right after require_campaign_owner, which only returns the slug —
    kept as a separate small lookup rather than changing that function's
    signature, so Phase 1's already-verified ownership checks stay untouched."""
    roster_person = await roster_col.find_one({"name_slug": person_id})
    if not roster_person or roster_person.get("active") is False:
        raise HTTPException(400, "Please select an active name from the roster.")
    return roster_person


def reject_if_archived(
    campaign: dict, message: str = "Archived campaigns cannot accept new activities."
) -> None:
    """Archiving is the normal terminal action for a campaign — it must
    read as closed. This never deletes or modifies any existing activity;
    reads (GET .../activities) are always untouched. Phase 5 reuses this same
    guard (with a context-appropriate message) to also block editing the
    campaign itself and editing an activity that belongs to it — "archived"
    means frozen from every candidate mutation, not just new activities."""
    if campaign.get("archived_at"):
        raise HTTPException(409, message)


def campaign_activity_base_doc(
    roster_person: dict,
    campaign_id: str,
    activity_date: date,
    type_: str,
    type_display: str,
    notes: Optional[str],
    start_time: Optional[str],
    end_time: Optional[str],
    venue: Optional[str],
    ward: Optional[str] = None,
) -> dict:
    """Shared field-building for both single and repeat campaign-activity
    creation: derives week_key/day from the absolute date (campaign
    activities are dated directly, not picked via week_key+day), then
    reuses the exact same time/venue/Other/SmartSheet-classification logic
    every other activity goes through, so a campaign activity is
    indistinguishable in shape from a plain one anywhere it's displayed."""
    week_key, day = week_key_and_day_for_date(activity_date)
    doc = {
        "person_id": roster_person["name_slug"],
        "name": roster_person["name"],
        "ward": resolve_ward_for_roster_person(roster_person, ward),
        "campaign_id": campaign_id,
        "campaign_link_source": CAMPAIGN_FLOW,
        "day": day,
        "type": type_,
        "type_display": type_display,
        "notes": notes,
        "week_key": week_key,
        "week_label": format_week_label(week_key),
        "activity_date": activity_date.isoformat(),
    }
    try:
        doc["start_time"], doc["end_time"] = validate_time_range(start_time, end_time)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    doc["venue"] = normalise_venue(venue)
    # Always a creation path (single or repeat campaign activity) — location
    # is required and must not just restate the ward, same rule
    # entry_doc_from_body applies on its create branch.
    if not doc["venue"] or location_is_ward_only(doc["venue"], doc.get("ward")):
        raise HTTPException(400, LOCATION_REQUIRED_MESSAGE)
    if is_new_other_submission(doc):
        other_text = (doc.get("type_display") or "").strip()
        if not other_text:
            raise HTTPException(400, "Other activity text is required")
        doc["type_display"] = other_text
    doc.update(reporting_metadata_for_submission(doc))
    # Always a creation path (single or repeat campaign activity) — explicit
    # per CAMPAIGNS.md §4, same as entry_doc_from_body's create branch.
    doc["capture_status"] = official_capture.AWAITING_CAPTURE
    return doc


def compute_recurrence_id(campaign_id: str, body: "CampaignActivityRepeatIn") -> str:
    """Deterministic id for this repeat request's meaningful content. A
    byte-for-byte identical retry (same campaign/weekday/dates/type/time/
    venue) recomputes the same id, so the (recurrence_id, activity_date)
    check/index catches it as a duplicate. Any real difference — a
    different time, venue, or a separate recurring series — produces a
    different id, so two independently-created activities that merely
    share a type and date are never mistaken for the same occurrence."""
    raw = "|".join([
        campaign_id,
        body.weekday,
        body.first_occurrence_date,
        body.until,
        body.type,
        body.type_display,
        body.start_time or "",
        body.end_time or "",
        (body.venue or "").strip(),
    ])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def _effective_activity_date(doc: dict) -> Optional[str]:
    """Same activity_date fallback enrich_entry uses for display, applied
    here purely for before/after comparison — never persisted."""
    if doc.get("activity_date"):
        return doc["activity_date"]
    if doc.get("week_key") and doc.get("day") in DAY_OFFSET:
        return activity_date_for_day(doc["week_key"], doc["day"])
    return None


def _apply_post_capture_edit_reset(existing_doc: dict, doc: dict) -> None:
    """Phase 5: a candidate edit to an activity the coordinator has already
    marked Captured may invalidate what was transcribed into the official
    Campaign Manager, so it must reopen for re-capture. Only a MEANINGFUL
    change — date, start/end time, venue, or the Ward Tracker activity type
    itself — does this; a notes-only edit or a PUT that resubmits identical
    values must never disturb an already-captured activity. Mutates `doc`
    in place by adding capture_status/captured_at/official_activity_type
    keys ONLY when a reset is actually warranted — otherwise `doc` gains no
    such keys, exactly like every other (non-captured) edit already worked
    before this phase, leaving update_entry_capture as the only other writer
    of these fields."""
    if official_capture.resolve_capture_status(existing_doc) != official_capture.CAPTURED:
        return
    schedule_or_location_changed = (
        _effective_activity_date(existing_doc) != doc.get("activity_date")
        or existing_doc.get("start_time") != doc.get("start_time")
        or existing_doc.get("end_time") != doc.get("end_time")
        or existing_doc.get("venue") != doc.get("venue")
    )
    type_changed = (
        existing_doc.get("type") != doc.get("type")
        or existing_doc.get("type_display") != doc.get("type_display")
    )
    if not (schedule_or_location_changed or type_changed):
        return
    doc["capture_status"] = official_capture.AWAITING_CAPTURE
    doc["captured_at"] = None
    if type_changed:
        # The source activity itself changed — the coordinator must
        # reconfirm the official type rather than keep a stale override.
        doc["official_activity_type"] = None


def _duplicate_activity_summary(doc: dict) -> dict:
    return {
        "id": str(doc.get("id") or doc.get("_id") or ""),
        "activity_date": _effective_activity_date(doc) or "",
        "activity": doc.get("type_display") or doc.get("type") or "",
        "municipality": doc.get("municipality") or "",
        "ward": doc.get("ward") or "",
        "venue": doc.get("venue") or "",
        "start_time": doc.get("start_time"),
        "end_time": doc.get("end_time"),
        "campaign_id": doc.get("campaign_id"),
    }


async def find_activity_duplicate(doc: dict, exclude_id: Optional[str] = None) -> Optional[tuple[str, dict]]:
    """Use the candidate/date index first, then compare only that small set."""
    query = {"person_id": doc.get("person_id"), "activity_date": doc.get("activity_date")}
    possible = None
    async for existing in entries_col.find(query):
        if exclude_id and str(existing.get("_id")) == exclude_id:
            continue
        kind = activity_duplicate_kind(doc, existing)
        if kind == "exact":
            return kind, existing
        if kind == "possible" and possible is None:
            possible = (kind, existing)
    return possible


def raise_activity_duplicate(kind: str, existing: dict) -> None:
    message = (
        "This activity appears to have already been logged."
        if kind == "exact" else "Possible duplicate found"
    )
    raise HTTPException(409, {
        "message": message,
        "description": (
            "A similar activity has already been logged. Please check it before submitting another one."
            if kind == "possible" else message
        ),
        "duplicate_kind": kind,
        "existing": _duplicate_activity_summary(existing),
    })


def _duplicate_campaign_summary(doc: dict) -> dict:
    return {
        "id": str(doc.get("id") or doc.get("_id") or ""),
        "name": doc.get("name") or "",
        "objective": doc.get("objective") or "",
        "municipality": doc.get("municipality") or "",
        "wards": doc.get("wards") or [],
        "start_date": doc.get("start_date") or "",
        "end_date": doc.get("end_date") or "",
    }


async def _find_campaign_duplicate(doc: dict, exclude_id: Optional[str] = None) -> Optional[dict]:
    # Person is indexed; date/name comparisons stay in this small owner set.
    async for existing in campaigns_col.find({"person_id": doc.get("person_id")}):
        if exclude_id and str(existing.get("_id")) == exclude_id:
            continue
        if campaign_duplicate_likely(doc, existing):
            return existing
    return None


def raise_campaign_duplicate(existing: dict) -> None:
    raise HTTPException(409, {
        "message": "A similar campaign already exists. Please check it before creating another one.",
        "duplicate_kind": "campaign", "existing": _duplicate_campaign_summary(existing),
    })


def entry_doc_from_body(
    body: "EntryIn", existing_doc: Optional[dict] = None, campaign: Optional[dict] = None
) -> dict:
    """`campaign` is only ever passed by update_entry, and only when the
    entry being edited already has a campaign_id — it's how an existing
    campaign-linked occurrence gets re-validated against its own campaign's
    date range on edit instead of the candidate current/next-week rule.
    Plain entries (campaign=None, the only case for create_entry) are
    completely unaffected — this is a separate branch, not a relaxation of
    validate_candidate_week_key."""
    doc = body.model_dump()
    doc.pop("duplicate_override", None)
    if not doc.get("campaign_id"):
        # Keep standalone historical shape additive: no null link field is
        # written unless the user explicitly selected a campaign.
        doc.pop("campaign_id", None)
    doc["participant_ids"] = normalize_participant_ids(doc.get("participant_ids"))
    doc["other_participants"] = normalize_other_participants(doc.get("other_participants"))
    doc["evidence_photos"] = normalize_evidence_refs(doc.get("evidence_photos"))
    try:
        if campaign:
            activity_date = validate_campaign_activity_date(
                campaign["start_date"], campaign["end_date"], doc.get("activity_date") or ""
            )
            week_key, day = week_key_and_day_for_date(activity_date)
            doc["week_key"] = week_key
            doc["day"] = day
            doc["week_label"] = format_week_label(week_key)
            doc["activity_date"] = activity_date.isoformat()
        else:
            validate_candidate_week_key(doc["week_key"])
            doc["week_label"] = format_week_label(doc["week_key"])
            doc["activity_date"] = normalise_new_activity_date(
                doc["week_key"], doc["day"], doc.get("activity_date")
            )
        doc["start_time"], doc["end_time"] = validate_time_range(
            doc.get("start_time"), doc.get("end_time")
        )
        doc["venue"] = normalise_venue(doc.get("venue"))
        if existing_doc is None:
            # New activity only — an edit to a historical record (including
            # one with a legacy blank location) is never newly blocked by
            # this rule, matching the frontend's isNewEntry-only check.
            if not doc["venue"] or location_is_ward_only(doc["venue"], doc.get("ward")):
                raise ValueError(LOCATION_REQUIRED_MESSAGE)
            # Photo evidence is optional on every new activity — see
            # candidate feedback in the accompanying commit. An edit that
            # already carries historical evidence still may not strip it
            # down to zero (the elif below), but a brand-new submission
            # with no photo at all is always allowed.
        elif existing_doc.get("evidence_photos") and not doc["evidence_photos"]:
            raise ValueError("Activities with photo evidence must keep at least one photo.")
        if existing_doc and oversight_reporting.is_oversight(doc) and existing_doc.get('oversight_status') and 'oversight_status' not in body.model_fields_set:
            # Preserve explicit oversight data when an older client edits an activity.
            doc['oversight_status'] = existing_doc['oversight_status']
            doc['oversight_findings'] = existing_doc.get('oversight_findings')
            if doc.get('notes') is None:
                doc['notes'] = existing_doc.get('notes')
        if existing_doc and oversight_reporting.is_oversight(doc):
            # Older clients can edit existing oversight records without deleting
            # the explicitly captured visit location.
            for key in ('oversight_municipality', 'oversight_ward'):
                if key not in body.model_fields_set:
                    doc[key] = existing_doc.get(key)
        # Preserve an existing external activity location when an older
        # client edits other fields without submitting these new properties.
        if existing_doc:
            for key in ("work_municipality", "work_ward"):
                if key not in body.model_fields_set:
                    doc[key] = existing_doc.get(key)
        if doc.get("work_municipality") or doc.get("work_ward"):
            if oversight_reporting.is_oversight(doc) or doc.get("campaign_id"):
                raise ValueError("Use the normal or oversight location flow for this activity.")
            municipality = str(doc.get("work_municipality") or "").strip()
            ward = str(doc.get("work_ward") or "").strip()
            if not municipality or not ward:
                raise ValueError("Enter both municipality and ward for the other work location.")
            if not re.fullmatch(r"[A-Za-z][A-Za-z .()/-]{0,119}", municipality):
                raise ValueError("Enter a valid municipality for the other work location.")
            match = re.fullmatch(r"(?:Ward\s*)?0*([1-9][0-9]{0,2})", ward, re.IGNORECASE)
            if not match:
                raise ValueError("Enter a valid ward number for the other work location.")
            doc["work_municipality"] = municipality
            doc["work_ward"] = f"Ward {int(match.group(1))}"
            if existing_doc is None and location_is_ward_only(doc.get("venue"), doc["work_ward"]):
                raise ValueError(LOCATION_REQUIRED_MESSAGE)
        else:
            doc["work_municipality"] = None
            doc["work_ward"] = None
        if doc.get('oversight_municipality') or doc.get('oversight_ward'):
            if not oversight_reporting.is_oversight(doc):
                raise ValueError('Oversight location applies only to oversight visits.')
            municipality = str(doc.get('oversight_municipality') or '').strip()
            ward = str(doc.get('oversight_ward') or '').strip()
            if not municipality or not ward:
                raise ValueError('Choose both a municipality and ward for the oversight visit.')
            if len(municipality) > 120 or not re.fullmatch(r'[A-Za-z][A-Za-z .()/-]*', municipality):
                raise ValueError('Enter a valid oversight municipality.')
            match = re.fullmatch(r'(?:Ward\s*)?0*([1-9][0-9]{0,2})', ward, re.IGNORECASE)
            if not match:
                raise ValueError('Enter a valid oversight ward number (1–999).')
            doc['oversight_municipality'] = municipality
            doc['oversight_ward'] = f'Ward {int(match.group(1))}'
        if doc.get('oversight_status'):
            if not oversight_reporting.is_oversight(doc):
                raise ValueError('Oversight details apply only to oversight visits.')
            reason = (doc.get('notes') or '').strip()
            if not reason or len(reason) > 1500:
                raise ValueError('Enter a reason for the oversight visit (up to 1500 characters).')
            if not doc.get('start_time') or not doc.get('venue'):
                raise ValueError('Enter the visit time and venue.')
            if doc['oversight_status'] == 'completed' and date.fromisoformat(doc['activity_date']) > sast_today():
                raise ValueError('A future visit cannot be marked completed.')
            doc['notes'] = reason
            doc['oversight_findings'] = ((doc.get('oversight_findings') or '').strip() or None) if doc['oversight_status'] == 'completed' else None
        else:
            doc['oversight_status'] = None
            doc['oversight_findings'] = None
        if not oversight_reporting.is_oversight(doc):
            doc['oversight_municipality'] = None
            doc['oversight_ward'] = None
        if is_new_other_submission(doc):
            other_text = (doc.get("type_display") or "").strip()
            if not other_text:
                raise ValueError("Other activity text is required")
            doc["type_display"] = other_text
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if existing_doc and doc.get("notes") is None and existing_doc.get("notes"):
        doc["notes"] = existing_doc["notes"]
    doc.update(reporting_metadata_for_submission(doc, existing_doc))
    if doc.get("campaign_id") and not (existing_doc and existing_doc.get("campaign_link_source")):
        doc["campaign_link_source"] = EXPLICIT_SELECTOR
    if existing_doc is None:
        # Explicit at creation (CAMPAIGNS.md §4) — not left to enrich_entry's
        # read-time default.
        doc["capture_status"] = official_capture.AWAITING_CAPTURE
    else:
        # An update's $set only ever includes capture_status/captured_at/
        # official_activity_type when a Captured activity was just
        # meaningfully edited (Phase 5) — otherwise none of those keys are
        # added here, so an awaiting/historical activity's capture state is
        # left completely untouched by editing it, exactly as before.
        _apply_post_capture_edit_reset(existing_doc, doc)
    return doc


def normalize_participant_ids(values: Optional[list]) -> list[str]:
    out = []
    seen = set()
    for value in values or []:
        text = str(value or "").strip()
        if text and text not in seen:
            out.append(text)
            seen.add(text)
    return out


def normalize_other_participants(values: Optional[list]) -> list[str]:
    out = []
    seen = set()
    for value in values or []:
        text = re.sub(r"\s+", " ", str(value or "").strip())
        key = text.casefold()
        if text and key not in seen:
            out.append(text)
            seen.add(key)
    return out


def evidence_url(photo_id: str) -> str:
    return f"/api/evidence/photos/{photo_id}"


def normalize_evidence_refs(values: Optional[list]) -> list[dict]:
    out = []
    seen = set()
    for value in values or []:
        ref = value.model_dump() if hasattr(value, "model_dump") else dict(value or {})
        photo_id = str(ref.get("id") or "").strip()
        if not photo_id or photo_id in seen:
            continue
        try:
            ObjectId(photo_id)
        except Exception:
            continue
        seen.add(photo_id)
        out.append({
            "id": photo_id,
            "filename": sanitize_filename(ref.get("filename") or "photo.jpg"),
            "content_type": str(ref.get("content_type") or "image/jpeg"),
            "size": int(ref.get("size") or 0),
            "url": evidence_url(photo_id),
            "access_token": str(ref.get("access_token") or ""),
        })
    return out


def sanitize_filename(filename: object) -> str:
    base = os.path.basename(str(filename or "photo.jpg")).strip()
    base = re.sub(r"[^A-Za-z0-9._-]+", "-", base).strip(".-")
    return base or "photo.jpg"


def prepare_evidence_image(raw: bytes, original_filename: str) -> tuple[bytes, str, str, int, tuple[int, int]]:
    if not raw:
        raise HTTPException(400, "Photo file is empty.")
    if len(raw) > MAX_EVIDENCE_PHOTO_BYTES:
        raise HTTPException(400, "Photo is too large. Please choose a smaller image.")
    try:
        img = Image.open(io.BytesIO(raw))
        img.verify()
        img = Image.open(io.BytesIO(raw))
    except (UnidentifiedImageError, OSError):
        raise HTTPException(400, "Please upload a valid image file.")
    fmt = (img.format or "").upper()
    if fmt not in SUPPORTED_EVIDENCE_FORMATS:
        raise HTTPException(400, "Supported photo formats are JPEG, PNG and WEBP.")
    if img.width * img.height > MAX_EVIDENCE_IMAGE_PIXELS:
        raise HTTPException(400, "Photo dimensions are too large. Please choose a smaller image.")
    img = Image.open(io.BytesIO(raw))
    img.load()
    if max(img.size) > MAX_EVIDENCE_IMAGE_SIDE:
        img.thumbnail((MAX_EVIDENCE_IMAGE_SIDE, MAX_EVIDENCE_IMAGE_SIDE))
    if fmt == "PNG" and img.mode in {"RGBA", "LA"}:
        out = io.BytesIO()
        img.save(out, format="PNG", optimize=True)
        payload = out.getvalue()
        content_type = "image/png"
        ext = "png"
    else:
        if img.mode not in {"RGB", "L"}:
            img = img.convert("RGB")
        out = io.BytesIO()
        img.save(out, format="JPEG", quality=82, optimize=True)
        payload = out.getvalue()
        content_type = "image/jpeg"
        ext = "jpg"
    if len(payload) > MAX_EVIDENCE_PHOTO_BYTES:
        raise HTTPException(400, "Photo is too large after processing. Please choose a smaller image.")
    safe_name = sanitize_filename(original_filename)
    stem = os.path.splitext(safe_name)[0] or "photo"
    return payload, content_type, f"{stem}.{ext}", len(payload), img.size


def make_role_token(role: str, **extra_claims) -> str:
    payload = {
        "role": role,
        "exp": datetime.now(timezone.utc) + timedelta(days=JWT_EXPIRE_DAYS),
    }
    payload.update(extra_claims)
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGO)


def make_admin_token() -> str:
    return make_role_token("admin")


def make_leader_token() -> str:
    return make_role_token("coordinator_leader", name="Kevin")


def leader_pin_matches(pin: str) -> bool:
    entered = str(pin or "")
    if LEADER_PIN:
        return hmac.compare_digest(entered, LEADER_PIN)
    expected_hash = str(LEADER_PIN_HASH or "").strip().lower()
    entered_hash = hashlib.sha256(entered.encode("utf-8")).hexdigest()
    return bool(expected_hash) and hmac.compare_digest(entered_hash, expected_hash)


def decode_bearer_token(authorization: Optional[str], missing_message: str) -> dict:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(401, missing_message)
    token = authorization.split(" ", 1)[1]
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
    except JWTError:
        raise HTTPException(401, "Invalid or expired token")


async def require_admin(authorization: Optional[str] = Header(None)):
    payload = decode_bearer_token(authorization, "Missing admin token")
    if payload.get("role") != "admin":
        raise HTTPException(401, "Invalid admin token")
    return True


async def require_leader(authorization: Optional[str] = Header(None)):
    payload = decode_bearer_token(authorization, "Missing leader token")
    if payload.get("role") != "coordinator_leader":
        raise HTTPException(401, "Invalid leader token")
    return True


async def require_pho(authorization: Optional[str] = Header(None)):
    payload = decode_bearer_token(authorization, "Missing PHO session")
    if payload.get("role") != "pho_viewer" or not payload.get("sub"):
        raise HTTPException(401, "Invalid PHO session")
    try:
        username = staff_accounts.normalize_username(payload["sub"])
    except ValueError:
        raise HTTPException(401, "Invalid PHO session")
    account = await db["staff_accounts"].find_one({"username": username})
    if (
        not account
        or account.get("role") != "pho_viewer"
        or account.get("disabled") is True
        or payload.get("token_version") != int(account.get("token_version", 1))
    ):
        raise HTTPException(401, "Your PHO session has ended. Sign in again.")
    return {"username": username, "display_name": account.get("display_name") or username}


async def require_admin_or_leader(authorization: Optional[str] = Header(None)):
    payload = decode_bearer_token(authorization, "Missing token")
    if payload.get("role") not in {"admin", "coordinator_leader"}:
        raise HTTPException(401, "Invalid token")
    return True


app.include_router(service_delivery_router(
    database=lambda: db, roster=lambda: roster_col, require_admin=require_admin,
    decode=decode_bearer_token, issue=make_role_token,
    calendar_events=lambda start, end: operational_calendar_data(start, end),
))


async def add_service_report(report: dict, **filters) -> None:
    if service_delivery.enabled():
        summary, issues = await asyncio.gather(
            service_delivery.report_summary(db[service_delivery.COLLECTION], report["period"], **filters),
            service_issues.report_summary(db[service_issues.COLLECTION], report["period"], **filters),
        )
        if summary:
            report["service_delivery"] = summary
        if issues:
            report["service_issues"] = issues


# ---------- Schemas ----------
class LoginRequest(BaseModel):
    pin: str


class PhoLoginRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=14, max_length=256)


class EvidencePhotoRef(BaseModel):
    id: str
    filename: Optional[str] = None
    content_type: Optional[str] = None
    size: Optional[int] = None
    url: Optional[str] = None
    access_token: Optional[str] = None


class ParticipantRef(BaseModel):
    id: str
    name: str
    ward: Optional[str] = None
    municipality: Optional[str] = None


class EntryIn(BaseModel):
    person_id: str
    name: str
    ward: str
    day: str  # mon..sun
    type: str
    type_display: str
    notes: Optional[str] = None
    oversight_status: Optional[Literal['planned', 'completed']] = None
    oversight_findings: Optional[str] = Field(default=None, max_length=1500)
    oversight_municipality: Optional[str] = Field(default=None, max_length=120)
    oversight_ward: Optional[str] = Field(default=None, max_length=24)
    work_municipality: Optional[str] = Field(default=None, max_length=120)
    work_ward: Optional[str] = Field(default=None, max_length=24)
    week_key: str
    week_label: str
    activity_date: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    venue: Optional[str] = None
    participant_ids: Optional[List[str]] = None
    other_participants: Optional[List[str]] = None
    evidence_photos: Optional[List[EvidencePhotoRef]] = None
    # Optional explicit campaign link; absent means standalone activity.
    campaign_id: Optional[str] = None
    # Write-control only. Removed before persistence; a second intentional
    # submission is recorded as possible_duplicate metadata instead.
    duplicate_override: bool = False


class EntryOut(EntryIn):
    id: str
    submitted_at: str
    canonical_activity: Optional[str] = None
    smartsheet_category: Optional[str] = None
    category_source: Optional[str] = None
    category_reviewed: Optional[bool] = None
    category_reviewed_at: Optional[str] = None
    is_custom_activity: Optional[bool] = None
    # Forward-compatible only: no endpoint sets this yet (that's a later
    # campaign-activity-linking phase). Declaring it now on the admin-facing
    # model means that phase won't need a second response-model change.
    # Absent on every existing historical document; defaults to None.
    campaign_id: Optional[str] = None
    # Phase 4 (Official Capture Workspace) — additive only, exactly like
    # campaign_id above. official_activity_type is None until a coordinator
    # explicitly confirms/overrides it; capture_status/captured_at are
    # resolved safely for historical documents by enrich_entry at read time,
    # never backfilled in the database.
    official_activity_type: Optional[str] = None
    capture_status: Optional[str] = None
    captured_at: Optional[str] = None
    duplicate_review_status: Optional[str] = None
    duplicate_candidate_ids: Optional[List[str]] = None
    roster_participants: Optional[List[ParticipantRef]] = None


# Response shape for the candidate-facing entry endpoints. Deliberately excludes
# SmartSheet/admin-only fields (smartsheet_category, canonical_activity,
# category_source, category_reviewed*) — candidates must never receive that
# terminology, even in a raw network response the UI doesn't render. FastAPI's
# response_model filtering drops any extra fields the handler returns, so this
# is enforced without changing what the handlers themselves compute or store.
class CandidateEntryOut(BaseModel):
    id: str
    day: str
    type: str
    type_display: str
    notes: Optional[str] = None
    oversight_status: Optional[Literal['planned', 'completed']] = None
    oversight_findings: Optional[str] = None
    oversight_municipality: Optional[str] = None
    oversight_ward: Optional[str] = None
    work_municipality: Optional[str] = None
    work_ward: Optional[str] = None
    week_key: str
    activity_date: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    venue: Optional[str] = None
    participant_ids: Optional[List[str]] = None
    other_participants: Optional[List[str]] = None
    evidence_photos: Optional[List[EvidencePhotoRef]] = None
    roster_participants: Optional[List[ParticipantRef]] = None


class RosterIn(BaseModel):
    name: str
    ward: str
    municipality: Optional[str] = None
    actual_ward: Optional[str] = None


# Admin data-quality correction: changes ONLY the roster's ward/municipality
# text for an existing candidate — never name/name_slug (identity), and
# there is deliberately no way to touch either through this endpoint.
class RosterWardUpdateIn(BaseModel):
    ward: str


class RosterActiveUpdateIn(BaseModel):
    active: bool


class RosterAssignmentUpdateIn(BaseModel):
    municipality: Optional[str] = None
    actual_ward: Optional[str] = None
    # A candidate confirmed to more than one ward (e.g. a PR candidate
    # covering several wards) sets this instead of actual_ward. When
    # actual_wards is provided, it is authoritative and actual_ward is
    # derived from it (kept in sync for older readers) rather than taken
    # from the request body directly.
    actual_wards: Optional[List[str]] = None


class ReassignPersonIn(BaseModel):
    name: str  # must be the exact canonical name of an existing roster entry


class CategoryReviewIn(BaseModel):
    smartsheet_category: str


# Official Capture Workspace (Phase 4). Both fields optional so the PATCH can
# confirm/change the official type, change capture status, or both in one
# call — but at least one must be present (enforced in the handler).
class CaptureUpdateIn(BaseModel):
    official_activity_type: Optional[str] = None
    capture_status: Optional[str] = None


# A campaign is deliberately minimal: identity + name + a date range. No
# focus type, area, description, target, budget, photo, or documents — those
# are explicitly out of scope for this phase and should not be added back in
# without a fresh decision, not as an incidental side effect of other work.
class PlannedCampaignActivityIn(BaseModel):
    id: Optional[str] = None
    date: Optional[str] = None
    time: Optional[str] = None
    activity_type: Optional[str] = None
    area: Optional[str] = None
    duplicate_override: bool = False


class CampaignIn(BaseModel):
    person_id: str
    name: Optional[str] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    objective: Optional[str] = None
    problem_description: Optional[str] = None
    solution: Optional[str] = None
    wards: Optional[List[str]] = None
    area: Optional[str] = None
    campaign_theme: Optional[str] = None
    purpose: Optional[str] = None
    includes_criticism: Optional[bool] = None
    support_people: Optional[List[str]] = None
    campaign_message: Optional[str] = None
    planned_activity_types: Optional[List[str]] = None
    planned_activities: Optional[List[PlannedCampaignActivityIn]] = None
    submission_status: Optional[str] = None
    create_anyway: bool = False


class CampaignOut(BaseModel):
    id: str
    person_id: str
    name: str
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    objective: Optional[str] = None
    problem_description: Optional[str] = None
    solution: Optional[str] = None
    municipality: Optional[str] = None
    wards: List[str] = Field(default_factory=list)
    ward_keys: List[str] = Field(default_factory=list)
    area: Optional[str] = None
    campaign_theme: Optional[str] = None
    purpose: Optional[str] = None
    includes_criticism: Optional[bool] = None
    support_people: List[str] = Field(default_factory=list)
    campaign_message: Optional[str] = None
    planned_activity_types: List[str] = Field(default_factory=list)
    planned_activities: List[dict] = Field(default_factory=list)
    submission_status: str = "submitted"
    status: str
    created_at: str
    archived_at: Optional[str] = None
    campaign_manager_capture_status: str = official_capture.AWAITING_CAPTURE
    constituency_calendar_capture_status: str = official_capture.AWAITING_CAPTURE
    official_review_required: bool = False
    change_history: List[dict] = Field(default_factory=list)
    duration_days: int = 0
    recommended_activity_minimum: int = 0
    completeness: dict = Field(default_factory=dict)
    duplicate_review_status: Optional[str] = None


class CandidateCampaignOut(BaseModel):
    id: str
    person_id: str
    name: str
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    objective: Optional[str] = None
    problem_description: Optional[str] = None
    solution: Optional[str] = None
    municipality: Optional[str] = None
    wards: List[str] = Field(default_factory=list)
    area: Optional[str] = None
    campaign_theme: Optional[str] = None
    purpose: Optional[str] = None
    includes_criticism: Optional[bool] = None
    support_people: List[str] = Field(default_factory=list)
    campaign_message: Optional[str] = None
    planned_activity_types: List[str] = Field(default_factory=list)
    planned_activities: List[dict] = Field(default_factory=list)
    submission_status: str = "submitted"
    status: str
    created_at: str
    archived_at: Optional[str] = None
    duration_days: int = 0
    recommended_activity_minimum: int = 0
    completeness: dict = Field(default_factory=dict)


class CampaignSubmitIn(BaseModel):
    person_id: str
    create_anyway: bool = False


class CampaignCaptureUpdateIn(BaseModel):
    campaign_manager_capture_status: Optional[str] = None
    constituency_calendar_capture_status: Optional[str] = None


class DuplicateReviewIn(BaseModel):
    status: str


# person_id here is only ever used to prove which roster identity is making
# the request (checked against the campaign's owner) — never trusted for
# name/ward, which are always resolved fresh from the roster. Deliberately
# has no week_key/week_label: campaign activities are dated directly and
# validated against the campaign's own range, not the candidate write window.
class CampaignActivityIn(BaseModel):
    person_id: str
    activity_date: str
    type: str
    type_display: str
    notes: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    venue: Optional[str] = None
    # Only meaningful (and required) for a candidate confirmed to more than
    # one ward — see resolve_ward_for_roster_person. Ignored otherwise.
    ward: Optional[str] = None
    duplicate_override: bool = False


class CampaignActivityRepeatIn(BaseModel):
    person_id: str
    weekday: str  # mon..sun
    first_occurrence_date: str  # ISO date; must be within the campaign range and land on `weekday`
    until: str  # ISO date, inclusive; clamped server-side to the campaign's end_date
    type: str
    type_display: str
    notes: Optional[str] = None
    start_time: Optional[str] = None
    end_time: Optional[str] = None
    venue: Optional[str] = None
    ward: Optional[str] = None
    duplicate_override: bool = False


# ---------- Auth ----------
@app.get("/api/config/activity-types")
async def get_activity_type_config():
    return activity_config_response()


@app.post("/api/admin/login")
async def admin_login(body: LoginRequest):
    if body.pin != ADMIN_PIN:
        raise HTTPException(401, "Incorrect PIN")
    return {"token": make_admin_token()}


@app.post("/api/leader/login")
async def leader_login(body: LoginRequest):
    if not leader_pin_matches(body.pin):
        raise HTTPException(401, "Incorrect PIN")
    return {"token": make_leader_token(), "user": {"name": "Kevin", "role": "coordinator_leader"}}


def _pho_login_key(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _check_pho_login_rate(key: str) -> None:
    now = time.monotonic()
    recent = [stamp for stamp in PHO_LOGIN_FAILURES.get(key, []) if now - stamp < PHO_LOGIN_WINDOW_SECONDS]
    PHO_LOGIN_FAILURES[key] = recent
    if len(recent) >= PHO_LOGIN_MAX_ATTEMPTS:
        raise HTTPException(429, "Too many sign-in attempts. Try again in 15 minutes.")


def _record_pho_login_failure(key: str) -> None:
    PHO_LOGIN_FAILURES.setdefault(key, []).append(time.monotonic())


@app.post("/api/pho/login")
async def pho_login(body: PhoLoginRequest, request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    key = _pho_login_key(request)
    _check_pho_login_rate(key)
    try:
        username = staff_accounts.normalize_username(body.username)
    except ValueError:
        username = ""
    account = await db["staff_accounts"].find_one({"username": username}) if username else None
    password_ok = staff_accounts.verify_password(
        body.password, account if account else PHO_DUMMY_PASSWORD_RECORD
    )
    if (
        not account
        or account.get("role") != "pho_viewer"
        or account.get("disabled") is True
        or not password_ok
    ):
        _record_pho_login_failure(key)
        raise HTTPException(401, "Username or password is incorrect.")
    PHO_LOGIN_FAILURES.pop(key, None)
    display_name = account.get("display_name") or username
    token = make_role_token(
        "pho_viewer",
        sub=username,
        name=display_name,
        token_version=int(account.get("token_version", 1)),
        exp=datetime.now(timezone.utc) + timedelta(hours=8),
    )
    return {
        "token": token,
        "user": {"name": display_name, "role": "pho_viewer"},
        "scope": {"constituency": CONSTITUENCY},
    }


@app.get("/api/pho/dashboard")
async def pho_dashboard(response: Response, preset: str = "last_4_weeks", _: dict = Depends(require_pho)):
    response.headers["Cache-Control"] = "no-store"
    allowed_presets = {"this_week", "last_week", "last_4_weeks", "last_6_weeks", "all"}
    if preset not in allowed_presets:
        raise HTTPException(400, "Invalid reporting period.")
    entries, roster, campaigns = await leadership_dataset()
    try:
        dashboard = leadership_reporting.build_dashboard(entries, roster, campaigns, preset=preset)
    except ValueError as exc:
        raise HTTPException(400, str(exc))

    # PHO receives constituency-level aggregates only. Never return the
    # candidate activity list, individual service cases, resident details,
    # meter numbers, Eskom references, or evidence.
    issue_rows = [row async for row in db[service_issues.COLLECTION].find(
        {"removed_at": None}, {"reported_at": 1, "verified_at": 1, "resolved_at": 1},
    )]
    issue_summary = service_issues.summarize(issue_rows)
    issue_summary["outstanding"] = sum(
        1 for row in issue_rows if row.get("reported_at") and not row.get("resolved_at")
    )
    escalation_rows = [row async for row in db[service_delivery.COLLECTION].find({}, {"status": 1})]
    statuses = [row.get("status") for row in escalation_rows]
    eskom_summary = {
        "total": sum(1 for status in statuses if status in {"new", "actioned", "resolved"}),
        "new": statuses.count("new"),
        "actioned": statuses.count("actioned"),
        "outstanding": statuses.count("new") + statuses.count("actioned"),
        "resolved": statuses.count("resolved"),
    }
    participation = dashboard["kpis"]["candidate_participation"]
    active_wards = dashboard["kpis"]["wards_active"]
    return {
        "scope": {
            "constituency": CONSTITUENCY,
            "service_totals": "lifetime",
            "notice": f"Live {CONSTITUENCY} Constituency records only. These are not provincial totals.",
        },
        "period": dashboard["period"],
        "kpis": {
            "total_activities": dashboard["kpis"]["total_activities"],
            "total_canvassing": dashboard["kpis"]["total_canvassing"],
            "active_campaigns": dashboard["kpis"]["active_campaigns"],
            "councillors_reporting": participation["submitted"],
            "councillors_expected": participation["expected"],
            "wards_active": active_wards["active"],
            "wards_total": active_wards["total"],
        },
        "capture_summary": dashboard["capture_summary"],
        "operational_trend": [
            {
                "week_key": row["week_key"],
                "label": row["label"],
                "total_activities": row["total_activities"],
                "total_canvassing": row["total_canvassing"],
                "candidates_reporting": row["candidates_reporting"],
                "candidates_expected": row["candidates_expected"],
            }
            for row in dashboard["operational_trend"]
        ],
        "activity_mix": dashboard["activity_mix"],
        "municipality_summary": [
            {
                "municipality": row["municipality"],
                "activities": row["activities"],
                "canvassing": row["canvassing"],
                "wards_active": row["wards_active"],
                "wards_total": row["wards_total"],
                "councillors_reporting": row["candidates_reporting"],
                "councillors_expected": row["candidates_expected"],
            }
            for row in dashboard["municipality_summary"]
        ],
        "service_issues": issue_summary,
        "eskom_escalations": eskom_summary,
    }


# ---------- Evidence photos ----------
@app.post("/api/evidence/photos")
async def upload_evidence_photo():
    """New photo uploads are retired; historical photos remain readable."""
    raise HTTPException(410, "Photo uploads are no longer supported.")


@app.get("/api/evidence/photos/{photo_id}")
async def get_evidence_photo(
    photo_id: str,
    person_id: Optional[str] = None,
    token: Optional[str] = None,
    authorization: Optional[str] = Header(None),
):
    try:
        oid = ObjectId(photo_id)
    except Exception:
        raise HTTPException(404, "Photo not found")
    try:
        stream = await evidence_bucket.open_download_stream(oid)
        data = await stream.read()
    except Exception:
        raise HTTPException(404, "Photo not found")
    metadata = getattr(stream, "metadata", {}) or {}
    if authorization:
        await require_admin_or_leader(authorization)
    else:
        owner_ok = person_id and str(person_id) == str(metadata.get("owner_person_id") or "")
        token_ok = token and hmac.compare_digest(str(token), str(metadata.get("access_token") or ""))
        if not owner_ok or not token_ok:
            raise HTTPException(401, "Photo access requires permission")
    return Response(content=data, media_type=metadata.get("content_type") or "image/jpeg")


# ---------- Member: entries ----------
@app.get("/api/entries", response_model=List[CandidateEntryOut])
async def list_my_entries(person_id: str, week_key: str):
    cursor = entries_col.find({"person_id": person_id, "week_key": week_key})
    out = []
    async for doc in cursor:
        out.append(await entry_for_response_hydrated(doc))
    return out


@app.post("/api/entries", response_model=CandidateEntryOut)
async def create_entry(body: EntryIn):
    await resolve_and_canonicalize_person(body)
    if body.campaign_id:
        try:
            campaign, _ = await require_campaign_owner(body.campaign_id, body.person_id)
        except (InvalidId, ValueError):
            raise HTTPException(404, "Campaign not found")
        reject_if_archived(campaign)
    doc = entry_doc_from_body(body)
    await validate_participant_ids(doc.get("participant_ids") or [])
    await validate_evidence_refs_for_person(doc.get("evidence_photos") or [], body.person_id)
    duplicate = await find_activity_duplicate(doc)
    if duplicate and not body.duplicate_override:
        raise_activity_duplicate(*duplicate)
    if duplicate:
        doc["duplicate_review_status"] = POSSIBLE_DUPLICATE
        doc["duplicate_candidate_ids"] = [str(duplicate[1]["_id"])]
        doc["duplicate_override_at"] = datetime.now(timezone.utc).isoformat()
    else:
        doc["duplicate_review_status"] = NOT_REVIEWED
    doc["submitted_at"] = datetime.now(timezone.utc).isoformat()
    res = await entries_col.insert_one(doc)
    doc["_id"] = res.inserted_id
    await mark_evidence_attached(doc.get("evidence_photos") or [], body.person_id, str(res.inserted_id))
    return await entry_for_response_hydrated(doc)


@app.put("/api/entries/{entry_id}", response_model=CandidateEntryOut)
async def update_entry(entry_id: str, body: EntryIn):
    await resolve_and_canonicalize_person(body)
    existing_doc = await entries_col.find_one({"_id": ObjectId(entry_id), "person_id": body.person_id})
    if not existing_doc:
        raise HTTPException(404, "Entry not found")
    campaign = None
    requested_campaign_id = body.campaign_id or existing_doc.get("campaign_id")
    if requested_campaign_id:
        try:
            campaign, _ = await require_campaign_owner(requested_campaign_id, body.person_id)
        except (InvalidId, ValueError):
            raise HTTPException(404, "Campaign not found")
        if campaign:
            # Phase 5: archived means frozen from candidate mutation, not
            # just closed to new activities — an activity already linked to
            # an archived campaign may still be READ everywhere (admin,
            # exports, candidate history) but never edited by the candidate.
            reject_if_archived(campaign, "This campaign is archived and can no longer be edited.")
    doc = entry_doc_from_body(body, existing_doc, campaign=campaign)
    if not body.campaign_id and existing_doc.get("campaign_id"):
        doc["campaign_id"] = existing_doc["campaign_id"]
    await validate_participant_ids(
        doc.get("participant_ids") or [], existing_doc.get("participant_ids") or []
    )
    if doc.get("evidence_photos"):
        await validate_evidence_refs_for_person(doc.get("evidence_photos") or [], body.person_id)
    doc["submitted_at"] = datetime.now(timezone.utc).isoformat()

    # Phase 5: an individual occurrence in a recurring series can be edited
    # onto a sibling occurrence's date — pre-check for that collision (the
    # common case) and also catch DuplicateKeyError as a race-condition
    # backstop (mirrors create_campaign_activity_repeat's own pre-check +
    # backstop pattern), so this never surfaces as a raw 500 or leaks any
    # Mongo/database detail.
    recurrence_id = existing_doc.get("recurrence_id")
    if recurrence_id and doc.get("activity_date") != existing_doc.get("activity_date"):
        siblings = [
            d async for d in entries_col.find(
                {"recurrence_id": recurrence_id, "activity_date": doc["activity_date"]}
            )
        ]
        if any(str(d["_id"]) != entry_id for d in siblings):
            raise HTTPException(409, "Another activity in this recurring series already uses that date.")

    try:
        result = await entries_col.find_one_and_update(
            {"_id": ObjectId(entry_id), "person_id": body.person_id},
            {"$set": doc},
            return_document=True,
        )
    except DuplicateKeyError:
        raise HTTPException(409, "Another activity in this recurring series already uses that date.")
    if not result:
        raise HTTPException(404, "Entry not found")
    await mark_evidence_attached(result.get("evidence_photos") or [], body.person_id, str(result["_id"]))
    return await entry_for_response_hydrated(result)


@app.delete("/api/entries/{entry_id}")
async def delete_entry(entry_id: str, person_id: str):
    result = await entries_col.delete_one({"_id": ObjectId(entry_id), "person_id": person_id})
    if result.deleted_count == 0:
        raise HTTPException(404, "Entry not found")
    return {"deleted": True}


# ---------- Member: campaigns ----------
# Phase 1: backend foundation only. Campaigns are a thin, additive container
# — they never rewrite or touch entries documents. No endpoint here creates,
# links, or generates activities; that is a separate later phase.
@app.post("/api/campaigns", response_model=CandidateCampaignOut)
async def create_campaign(body: CampaignIn):
    person_id = await resolve_campaign_person_id(body.person_id)
    roster_person = await require_roster_person(person_id)
    if body.submission_status is None:
        # Backward-compatible path for the already-deployed minimal client.
        # New clients always state draft/submitted and use the full model.
        name = str(body.name or "").strip()
        if not name:
            raise HTTPException(400, "Campaign name is required")
        try:
            start, end = validate_campaign_date_range(body.start_date or "", body.end_date or "")
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        municipality = str(roster_person.get("municipality") or "").strip() or leadership_reporting.municipality_from_text(roster_person.get("ward"))
        wards = roster_confirmed_wards(roster_person)
        doc = {
            "name": name, "start_date": start.isoformat(), "end_date": end.isoformat(),
            "objective": str(body.purpose or "").strip(), "municipality": municipality,
            "wards": wards, "ward_keys": [leadership_reporting.ward_key(municipality, w) for w in wards],
            "submission_status": "submitted",
        }
    else:
        if body.submission_status not in ("draft", "submitted"):
            raise HTTPException(400, "Invalid campaign status")
        doc = await campaign_doc_from_body(body, roster_person, draft=body.submission_status == "draft")
    # Phase 5: a brand-new campaign that has already completely ended is
    # certainly a mistake — reject it. A campaign starting in the past but
    # still active today (end_date >= today) is fine. This check is
    # deliberately create-only: editing an existing historical campaign must
    # never be blocked merely because time has since moved past its end date.
    if doc.get("submission_status") != "draft" and date.fromisoformat(doc["end_date"]) < sast_today():
        raise HTTPException(400, "This campaign has already ended. Choose an end date today or in the future.")
    doc["person_id"] = person_id
    doc["created_at"] = datetime.now(timezone.utc).isoformat()
    doc["archived_at"] = None
    doc["campaign_manager_capture_status"] = official_capture.AWAITING_CAPTURE
    doc["constituency_calendar_capture_status"] = official_capture.AWAITING_CAPTURE
    doc["official_review_required"] = False
    doc["change_history"] = []
    doc["duplicate_review_status"] = NOT_REVIEWED
    if doc.get("submission_status") == "submitted":
        duplicate = await _find_campaign_duplicate(doc)
        if duplicate and not body.create_anyway:
            raise_campaign_duplicate(duplicate)
        if duplicate:
            doc["duplicate_review_status"] = POSSIBLE_DUPLICATE
            doc["duplicate_candidate_ids"] = [str(duplicate["_id"])]
    res = await campaigns_col.insert_one(doc)
    doc["_id"] = res.inserted_id
    return campaign_for_response(doc)


@app.get("/api/campaigns", response_model=List[CandidateCampaignOut])
async def list_campaigns(person_id: str):
    resolved = await resolve_campaign_person_id(person_id)
    cursor = campaigns_col.find({"person_id": resolved})
    return [campaign_for_response(doc) async for doc in cursor]


@app.get("/api/campaigns/{campaign_id}", response_model=CandidateCampaignOut)
async def get_campaign(campaign_id: str, person_id: Optional[str] = None):
    if person_id:
        doc, _ = await require_campaign_owner(campaign_id, person_id)
    else:
        # Backward compatibility for already-cached clients: submitted legacy
        # campaigns were historically public reads. Drafts always require the
        # person-scoped owner check and are never exposed by this path.
        doc = await campaigns_col.find_one({"_id": ObjectId(campaign_id)})
        if doc and doc.get("submission_status") == "draft":
            doc = None
        if not doc:
            raise HTTPException(404, "Campaign not found")
    return campaign_for_response(doc)


# Ownership (person_id) is immutable after creation. body.person_id here is
# only ever used to prove which roster identity is making the request — it
# is never written as a "new" owner. require_campaign_owner already 404s if
# it resolves to anyone other than the campaign's existing owner, and
# campaign_doc_from_body's returned dict has no person_id key at all, so the
# $set below structurally cannot change ownership even if that check were
# ever weakened by a future edit.
@app.put("/api/campaigns/{campaign_id}", response_model=CandidateCampaignOut)
async def update_campaign(campaign_id: str, body: CampaignIn):
    existing, owner_person_id = await require_campaign_owner(campaign_id, body.person_id)
    # Phase 5: archived is the normal terminal action — frozen from every
    # candidate mutation, not just new activities.
    reject_if_archived(existing, "This campaign is archived and can no longer be edited.")
    roster_person = await require_roster_person(owner_person_id)
    if body.submission_status is None:
        # Preserve fields unknown to the legacy edit client.
        name = str(body.name or "").strip()
        if not name:
            raise HTTPException(400, "Campaign name is required")
        try:
            start, end = validate_campaign_date_range(body.start_date or "", body.end_date or "")
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        doc = {
            "name": name, "start_date": start.isoformat(), "end_date": end.isoformat(),
            "objective": str(body.purpose or existing.get("objective") or "").strip(),
        }
    else:
        if body.submission_status not in ("draft", "submitted"):
            raise HTTPException(400, "Invalid campaign status")
        existing_view = campaign_for_response(existing)
        allow_incomplete = (
            existing_view.get("submission_status") == "submitted"
            and not existing_view.get("completeness", {}).get("ready")
        )
        doc = await campaign_doc_from_body(
            body, roster_person, draft=body.submission_status == "draft",
            allow_incomplete_submitted=allow_incomplete,
        )
    # Phase 5: never let a new date range silently exclude an activity that
    # already exists inside this campaign — reject cleanly instead. This
    # never deletes, moves, or otherwise touches the activity itself.
    linked_dates = [
        d["activity_date"]
        async for d in entries_col.find({"campaign_id": campaign_id})
        if d.get("activity_date")
    ]
    if linked_dates:
        earliest, latest = min(linked_dates), max(linked_dates)
        if doc["start_date"] > earliest or doc["end_date"] < latest:
            raise HTTPException(
                400,
                "This campaign has activities scheduled outside the new date range. "
                "Adjust the range, or edit/remove those activities first.",
            )
    history = list(existing.get("change_history") or [])
    captured_before = existing.get("campaign_manager_capture_status") == official_capture.CAPTURED
    if captured_before:
        changed_at = datetime.now(timezone.utc).isoformat()
        for field in MATERIAL_CAMPAIGN_FIELDS:
            if field in doc and existing.get(field) != doc.get(field):
                history.append({
                    "changed_at": changed_at, "changed_by": owner_person_id, "field": field,
                    "previous_value": existing.get(field), "new_value": doc.get(field),
                })
        if len(history) != len(existing.get("change_history") or []):
            doc["official_review_required"] = True
            doc["change_history"] = history
    result = await campaigns_col.find_one_and_update(
        {"_id": ObjectId(campaign_id), "person_id": owner_person_id},
        {"$set": doc},
        return_document=True,
    )
    if not result:
        raise HTTPException(404, "Campaign not found")
    return campaign_for_response(result)


@app.patch("/api/campaigns/{campaign_id}/submit", response_model=CandidateCampaignOut)
async def submit_campaign(campaign_id: str, body: CampaignSubmitIn):
    existing, owner_person_id = await require_campaign_owner(campaign_id, body.person_id)
    reject_if_archived(existing, "This campaign is archived and cannot be submitted.")
    effective = dict(existing)
    effective["submission_status"] = "submitted"
    _validate_submitted_campaign(effective)
    duplicate = await _find_campaign_duplicate(effective, exclude_id=campaign_id)
    if duplicate and not body.create_anyway:
        raise_campaign_duplicate(duplicate)
    updates = {"submission_status": "submitted", "submitted_at": datetime.now(timezone.utc).isoformat()}
    if duplicate:
        updates.update({
            "duplicate_review_status": POSSIBLE_DUPLICATE,
            "duplicate_candidate_ids": [str(duplicate["_id"])],
        })
    result = await campaigns_col.find_one_and_update(
        {"_id": ObjectId(campaign_id), "person_id": owner_person_id},
        {"$set": updates}, return_document=True,
    )
    return campaign_for_response(result)


# The normal terminal action. Archiving only ever sets archived_at — it never
# reads, writes, or otherwise touches entries_col, and it must stay that way:
# linked activities remain fully intact, unmodified, and visible everywhere
# they already appear (admin views, exports, candidate history). Scoped to
# the campaign's owner exactly like update_campaign — knowing a campaign_id
# alone is not enough to archive someone else's campaign.
@app.patch("/api/campaigns/{campaign_id}/archive", response_model=CandidateCampaignOut)
async def archive_campaign(campaign_id: str, person_id: str):
    _existing, owner_person_id = await require_campaign_owner(campaign_id, person_id)
    result = await campaigns_col.find_one_and_update(
        {"_id": ObjectId(campaign_id), "person_id": owner_person_id},
        {"$set": {"archived_at": datetime.now(timezone.utc).isoformat()}},
        return_document=True,
    )
    if not result:
        raise HTTPException(404, "Campaign not found")
    return campaign_for_response(result)


# Not part of normal candidate UX — a narrow escape hatch for a
# just-created-by-mistake campaign only. Never cascades to entries: any
# campaign with at least one linked activity is rejected with 409, and there
# is deliberately no code path anywhere that deletes or modifies activities
# as a side effect of a campaign being removed. Scoped to the campaign's
# owner exactly like update/archive — ownership is checked (and 404s on
# mismatch) BEFORE the linked-activity check, so a non-owner can't even learn
# whether someone else's campaign has linked activities.
@app.delete("/api/campaigns/{campaign_id}")
async def delete_campaign(campaign_id: str, person_id: str):
    await require_campaign_owner(campaign_id, person_id)
    linked = await entries_col.find_one({"campaign_id": campaign_id})
    if linked:
        raise HTTPException(409, "Cannot delete a campaign with linked activities")
    result = await campaigns_col.delete_one({"_id": ObjectId(campaign_id)})
    if result.deleted_count == 0:
        raise HTTPException(404, "Campaign not found")
    return {"deleted": True}


# ---------- Member: campaign activities ----------
# Phase 2: campaign activities are real, individual entries documents with
# campaign_id set — never schedule metadata. Date validation here is bound
# to the campaign's own start/end dates via validate_campaign_activity_date,
# a path entirely separate from validate_candidate_week_key — the normal
# /api/entries current/next-week rule is never touched by any route below.
@app.post("/api/campaigns/{campaign_id}/activities", response_model=CandidateEntryOut)
async def create_campaign_activity(campaign_id: str, body: CampaignActivityIn):
    campaign, owner_person_id = await require_campaign_owner(campaign_id, body.person_id)
    reject_if_archived(campaign)
    roster_person = await require_roster_person(owner_person_id)
    try:
        activity_date = validate_campaign_activity_date(
            campaign["start_date"], campaign["end_date"], body.activity_date
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    doc = campaign_activity_base_doc(
        roster_person, campaign_id, activity_date,
        body.type, body.type_display, body.notes,
        body.start_time, body.end_time, body.venue, body.ward,
    )
    duplicate = await find_activity_duplicate(doc)
    if duplicate and not body.duplicate_override:
        raise_activity_duplicate(*duplicate)
    doc["duplicate_review_status"] = POSSIBLE_DUPLICATE if duplicate else NOT_REVIEWED
    if duplicate:
        doc["duplicate_candidate_ids"] = [str(duplicate[1]["_id"])]
        doc["duplicate_override_at"] = datetime.now(timezone.utc).isoformat()
    doc["submitted_at"] = datetime.now(timezone.utc).isoformat()
    res = await entries_col.insert_one(doc)
    doc["_id"] = res.inserted_id
    return await entry_for_response_hydrated(doc)


@app.post("/api/campaigns/{campaign_id}/activities/repeat")
async def create_campaign_activity_repeat(campaign_id: str, body: CampaignActivityRepeatIn):
    campaign, owner_person_id = await require_campaign_owner(campaign_id, body.person_id)
    reject_if_archived(campaign)
    roster_person = await require_roster_person(owner_person_id)

    if body.weekday not in DAY_OFFSET:
        raise HTTPException(400, "Invalid weekday")
    try:
        first_date = date.fromisoformat(body.first_occurrence_date)
    except (TypeError, ValueError):
        raise HTTPException(400, "first_occurrence_date must be an ISO calendar date")
    if DAY_ORDER[first_date.weekday()] != body.weekday:
        raise HTTPException(400, "first_occurrence_date does not fall on the given weekday")
    try:
        until = date.fromisoformat(body.until)
    except (TypeError, ValueError):
        raise HTTPException(400, "until must be an ISO calendar date")

    try:
        validate_campaign_activity_date(campaign["start_date"], campaign["end_date"], body.first_occurrence_date)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if until < first_date:
        raise HTTPException(400, "until must be on or after first_occurrence_date")

    # Clamp to the campaign's own end date — a client-supplied `until`
    # further out never generates occurrences past the campaign's range.
    campaign_end = date.fromisoformat(campaign["end_date"])
    effective_until = min(until, campaign_end)

    recurrence_id = compute_recurrence_id(campaign_id, body)
    created_ids: list[str] = []
    skipped_dates: list[str] = []

    # Preflight the whole request before inserting its first occurrence. An
    # identical retry of this exact recurrence remains idempotent, while a
    # collision with a separately logged activity gets the same deliberate
    # warning/override flow as every other completed-activity creation path.
    planned_docs: list[tuple[date, dict, Optional[tuple[str, dict]]]] = []
    d = first_date
    while d <= effective_until:
        existing_recurrence = await entries_col.find_one({
            "recurrence_id": recurrence_id,
            "activity_date": d.isoformat(),
        })
        if existing_recurrence:
            skipped_dates.append(d.isoformat())
        else:
            doc = campaign_activity_base_doc(
                roster_person, campaign_id, d,
                body.type, body.type_display, body.notes,
                body.start_time, body.end_time, body.venue, body.ward,
            )
            doc["recurrence_id"] = recurrence_id
            duplicate = await find_activity_duplicate(doc)
            if duplicate and not body.duplicate_override:
                raise_activity_duplicate(*duplicate)
            planned_docs.append((d, doc, duplicate))
        d += timedelta(days=7)

    for occurrence_date, doc, duplicate in planned_docs:
        doc["duplicate_review_status"] = POSSIBLE_DUPLICATE if duplicate else NOT_REVIEWED
        if duplicate:
            doc["duplicate_candidate_ids"] = [str(duplicate[1]["_id"])]
            doc["duplicate_override_at"] = datetime.now(timezone.utc).isoformat()
        doc["submitted_at"] = datetime.now(timezone.utc).isoformat()
        try:
            res = await entries_col.insert_one(doc)
            created_ids.append(str(res.inserted_id))
        except DuplicateKeyError:
            # Race-condition backstop: the partial unique index catches a
            # concurrent identical retry that slipped past the preflight.
            skipped_dates.append(occurrence_date.isoformat())

    return {
        "recurrence_id": recurrence_id,
        "created": created_ids,
        "skipped_duplicate_dates": skipped_dates,
    }


@app.get("/api/campaigns/{campaign_id}/activities", response_model=List[CandidateEntryOut])
async def list_campaign_activities(campaign_id: str, person_id: Optional[str] = None):
    if person_id:
        await require_campaign_owner(campaign_id, person_id)
    else:
        campaign = await campaigns_col.find_one({"_id": ObjectId(campaign_id)})
        if not campaign or campaign.get("submission_status") == "draft":
            raise HTTPException(404, "Campaign not found")
    cursor = entries_col.find({"campaign_id": campaign_id})
    out = [await entry_for_response_hydrated(doc) async for doc in cursor if has_trusted_campaign_link(doc)]
    out.sort(key=lambda e: (e.get("activity_date") or "", e.get("start_time") or ""))
    return out


# ---------- Coordinator Leader: read-only reporting ----------
async def reporting_entries(query: dict) -> list[dict]:
    return [entry_for_response(doc) async for doc in entries_col.find(query) if is_reportable_activity(doc)]


async def reporting_roster() -> list[dict]:
    return [oid_str(doc) async for doc in roster_col.find({})]


async def reporting_campaigns() -> list[dict]:
    return [campaign_for_response(doc) async for doc in campaigns_col.find({})]


async def leadership_dataset() -> tuple[list[dict], list[dict], list[dict]]:
    entries, roster, campaigns = await asyncio.gather(
        reporting_entries({}), reporting_roster(), reporting_campaigns(),
    )
    return entries, roster, campaigns


def report_filename(period: dict, municipality: Optional[str], ext: str) -> str:
    start = period.get("start_date", "")
    end = period.get("end_date", "")
    label = municipality or "Ntsikana"
    safe = re.sub(r"[^A-Za-z0-9]+", "_", label).strip("_") or "Ntsikana"
    return f"{safe}_Weekly_Report_{start}_to_{end}.{ext}"


@app.get("/api/leader/dashboard")
async def leader_dashboard(
    preset: str = "this_week",
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    ward: Optional[str] = None,
    person_id: Optional[str] = None,
    municipality: Optional[str] = None,
    include_current_planner: bool = False,
    _: bool = Depends(require_leader),
    response: Response = None,
):
    if response is not None:
        response.headers["Cache-Control"] = "no-store"
    entries, roster, campaigns = await leadership_dataset()
    try:
        dashboard = leadership_reporting.build_dashboard(
            entries,
            roster,
            campaigns,
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            ward=ward,
            person_id=person_id,
            municipality=municipality,
            include_current_planner=include_current_planner,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    await add_service_report(dashboard, **{
        field: dashboard["filters"].get(field) for field in ("ward", "person_id", "municipality")
    })
    return dashboard


@app.get("/api/leader/ward-detail")
async def leader_ward_detail(
    ward: str,
    preset: str = "this_week",
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    person_id: Optional[str] = None,
    _: bool = Depends(require_leader),
):
    if not (ward or "").strip():
        raise HTTPException(400, "Ward is required")
    entries, roster, campaigns = await leadership_dataset()
    try:
        return leadership_reporting.build_ward_detail(
            entries,
            roster,
            campaigns,
            ward=ward,
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            person_id=person_id,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/leader/campaigns/{campaign_id}")
async def leader_campaign_detail(campaign_id: str, _: bool = Depends(require_leader)):
    try:
        oid = ObjectId(campaign_id)
    except Exception:
        raise HTTPException(404, "Campaign not found")
    campaign = await campaigns_col.find_one({"_id": oid})
    if not campaign:
        raise HTTPException(404, "Campaign not found")
    entries, roster, _campaigns = await leadership_dataset()
    return leadership_reporting.build_campaign_detail(campaign_for_response(campaign), entries, roster)


@app.get("/api/leader/export.xlsx")
async def leader_export_xlsx(
    preset: str = "this_week",
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    ward: Optional[str] = None,
    person_id: Optional[str] = None,
    municipality: Optional[str] = None,
    _: bool = Depends(require_leader),
):
    entries, roster, campaigns = await leadership_dataset()
    try:
        dashboard = leadership_reporting.build_dashboard(
            entries,
            roster,
            campaigns,
            preset=preset,
            date_from=date_from,
            date_to=date_to,
            ward=ward,
            person_id=person_id,
            municipality=municipality,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    await add_service_report(dashboard, **{
        field: dashboard["filters"].get(field) for field in ("ward", "person_id", "municipality")
    })
    xlsx_bytes = leadership_reporting.leadership_workbook_bytes(entries, roster, campaigns, dashboard)
    filename = report_filename(dashboard["period"], municipality, "xlsx")
    return StreamingResponse(
        iter([xlsx_bytes]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@app.get("/api/reports/oversight.pdf")
async def oversight_report_pdf(week_key: str, _: bool = Depends(require_admin_or_leader)):
    try:
        start, end = reporting_week_start(week_key), reporting_week_end(week_key)
        if start.weekday() != 0:
            raise ValueError("Choose a reporting week.")
    except (ValueError, OverflowError) as exc:
        raise HTTPException(400, "Choose a valid reporting week.") from exc
    entries, roster = await asyncio.gather(reporting_entries({"week_key": week_key}), reporting_roster())
    rows = oversight_reporting.oversight_rows(entries, roster, start, end)
    pdf = oversight_reporting.pdf_bytes(rows, start, end)
    return Response(pdf, media_type="application/pdf", headers={
        "Content-Disposition": f"attachment; filename=Ntsikana_Oversight_{start.isoformat()}.pdf",
        "Cache-Control": "no-store",
    })


@app.get("/api/leader/reports/weekly.pdf")
async def leader_weekly_report_pdf(
    preset: str = "this_week",
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    municipality: Optional[str] = None,
    _: bool = Depends(require_leader),
):
    """The Weekly PDF Report / Municipality Activity Report PDF — same
    build_dashboard call the Excel export and live dashboard already use;
    ward/candidate are deliberately never accepted here (the Reports hub
    only offers Week + Municipality, per its own spec)."""
    entries, roster, campaigns = await leadership_dataset()
    try:
        dashboard = leadership_reporting.build_dashboard(
            entries, roster, campaigns,
            preset=preset, date_from=date_from, date_to=date_to, municipality=municipality,
        )
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    await add_service_report(dashboard, municipality=municipality)
    pdf_bytes = pdf_reports.weekly_report_pdf_bytes(dashboard, municipality or "All municipalities")
    filename = report_filename(dashboard["period"], municipality, "pdf")
    return StreamingResponse(
        iter([pdf_bytes]),
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@app.get("/api/leader/reports/wednesday.pdf")
async def leader_wednesday_report_pdf(
    municipality: Optional[str] = None,
    _: bool = Depends(require_leader),
):
    """Weekly Activity Submission Update — Monday through today (SAST),
    never a full week and never future-dated activity counted as done.
    Built from the exact same build_dashboard/candidate_activity data as
    everything else; only ever shows candidates who HAVE logged something —
    candidate_activity["not_logged"] is deliberately never read here."""
    entries, roster, campaigns = await leadership_dataset()
    today = sast_today()
    week_key = current_week_key()
    monday = activity_date_for_day_date(week_key, "mon")
    report_date = min(today, activity_date_for_day_date(week_key, "sun"))
    dashboard = leadership_reporting.build_dashboard(
        entries, roster, campaigns,
        preset="custom", date_from=monday.isoformat(), date_to=report_date.isoformat(),
        municipality=municipality,
    )
    updated_label = f"{report_date.strftime('%A')}, {report_date.day} {MONTHS[report_date.month - 1]} {report_date.year}"
    pdf_bytes = pdf_reports.wednesday_report_pdf_bytes(dashboard, updated_label)
    filename = f"Ntsikana_Activity_Update_{report_date.isoformat()}.pdf"
    return StreamingResponse(
        iter([pdf_bytes]),
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


@app.get("/api/leader/reports/trend.pdf")
async def leader_trend_report_pdf(
    municipality: Optional[str] = None,
    weeks_back: int = 8,
    _: bool = Depends(require_leader),
):
    entries, roster, _campaigns = await leadership_dataset()
    weeks = leadership_reporting.trend_report_weeks(
        entries, roster, municipality=municipality, weeks_back=weeks_back,
    )
    pdf_bytes = pdf_reports.trend_report_pdf_bytes(weeks, municipality or "All municipalities")
    start_label = weeks[0]["start_date"] if weeks else sast_today().isoformat()
    end_label = weeks[-1]["end_date"] if weeks else sast_today().isoformat()
    filename = f"Ntsikana_Activity_Trend_{start_label}_to_{end_label}.pdf"
    return StreamingResponse(
        iter([pdf_bytes]),
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


# ---------- Coordinator Leader: Meeting Pack ----------
# Constituency-wide, read-only. No dates = the latest completed
# Monday-Sunday week. All three routes build the same pack (meeting_pack.
# build_meeting_pack -> leadership_reporting.build_dashboard), so the
# preview, the PDF and the PowerPoint always show the same figures.
async def leader_meeting_pack_data(date_from: Optional[str], date_to: Optional[str]) -> dict:
    entries, roster, campaigns = await leadership_dataset()
    try:
        pack = meeting_pack.build_meeting_pack(entries, roster, campaigns, date_from, date_to)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    # Prepare Meeting is activity-only. Operational registers have separate reports.
    return pack


@app.get("/api/leader/meeting-pack")
async def leader_meeting_pack(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    _: bool = Depends(require_leader),
):
    return await leader_meeting_pack_data(date_from, date_to)


@app.get("/api/leader/meeting-pack.pdf")
async def leader_meeting_pack_pdf(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    _: bool = Depends(require_leader),
):
    pack = await leader_meeting_pack_data(date_from, date_to)
    return StreamingResponse(
        iter([meeting_pack.meeting_pack_pdf_bytes(pack)]),
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={meeting_pack.meeting_pack_filename(pack, 'pdf')}"},
    )


@app.post("/api/leader/meeting-pack/pdf-info")
async def leader_meeting_pdf_info(
    file: UploadFile = File(...),
    _: bool = Depends(require_leader),
):
    """Validate a temporary attachment and return its page count; do not store it."""
    try:
        data = await file.read(meeting_attachments.MAX_FILE_BYTES + 1)
    finally:
        await file.close()
    try:
        reader = meeting_attachments.validate_pdf_attachment(file.filename or "", data)
        if len(reader.pages) > meeting_attachments.MAX_EXTRA_PAGES:
            raise meeting_attachments.MeetingAttachmentError("A PDF can contain at most 100 pages.")
        return {"pages": len(reader.pages)}
    except meeting_attachments.MeetingAttachmentError as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/leader/meeting-pack/pdf-thumbnails")
async def leader_meeting_pdf_thumbnails(
    file: UploadFile = File(...),
    _: bool = Depends(require_leader),
):
    """Render each page independently so imported PDF preview cards are accurate.

    Files and thumbnails remain in request memory; no database or disk records.
    """
    try:
        data = await file.read(meeting_attachments.MAX_FILE_BYTES + 1)
    finally:
        await file.close()
    if len(data) > meeting_attachments.MAX_FILE_BYTES:
        raise HTTPException(413, "Each PDF must be 25 MB or smaller.")
    try:
        images = pdf_page_preview.pdf_page_thumbnails(file.filename or "", data)
        return {"pages": len(images), "images": images}
    except (pdf_page_preview.PreviewError, meeting_attachments.MeetingAttachmentError) as exc:
        raise HTTPException(400, str(exc))


@app.post("/api/leader/meeting-pack/combined.pdf")
async def leader_meeting_pack_combined_pdf(
    date_from: str = Form(...),
    date_to: str = Form(...),
    files: List[UploadFile] = File(default=[]),
    sequence_json: Optional[str] = Form(None),
    _: bool = Depends(require_leader),
):
    """Assemble the requested slide/page order without persisting attachments."""
    if len(files) > meeting_attachments.MAX_FILES or (not files and not sequence_json):
        raise HTTPException(400, "Choose up to five PDF attachments.")
    if sequence_json and len(sequence_json) > 12000:
        raise HTTPException(400, "The slide order is too long.")
    sequence = None
    if sequence_json is not None:
        try:
            sequence = json.loads(sequence_json)
        except (ValueError, TypeError):
            raise HTTPException(400, "The slide order is not valid JSON.")
    attachments = []
    total_bytes = 0
    try:
        for file in files:
            # A bounded read prevents oversized uploads entering application memory.
            remaining = min(
                meeting_attachments.MAX_FILE_BYTES + 1,
                meeting_attachments.MAX_TOTAL_BYTES - total_bytes + 1,
            )
            data = await file.read(remaining)
            total_bytes += len(data)
            if (len(data) > meeting_attachments.MAX_FILE_BYTES
                    or total_bytes > meeting_attachments.MAX_TOTAL_BYTES):
                raise HTTPException(413, "PDF attachments exceed the allowed size.")
            attachments.append((file.filename or "", data))
    finally:
        for file in files:
            await file.close()
    pack = await leader_meeting_pack_data(date_from, date_to)
    try:
        combined = meeting_attachments.combine_meeting_pdf(
            meeting_pack.meeting_pack_pdf_bytes(pack), attachments, sequence=sequence
        )
    except meeting_attachments.MeetingAttachmentError as exc:
        raise HTTPException(400, str(exc))
    # Return the count from the ACTUAL output PDF, not the request's claimed
    # sequence length. The browser refuses downloads with missing pages or a
    # stale local-server version instead of silently saving the wrong document.
    output_pages = len(meeting_attachments.PdfReader(io.BytesIO(combined)).pages)
    filename = meeting_pack.meeting_pack_filename(pack, 'pdf').removesuffix('.pdf') + '_combined.pdf'
    return StreamingResponse(
        iter([combined]),
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"',
                 "Cache-Control": "no-store",
                 "X-Meeting-Pages": str(output_pages)},
    )


@app.get("/api/leader/meeting-pack.pptx")
async def leader_meeting_pack_pptx(
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    _: bool = Depends(require_leader),
):
    pack = await leader_meeting_pack_data(date_from, date_to)
    return StreamingResponse(
        iter([meeting_pack.meeting_pack_pptx_bytes(pack)]),
        media_type="application/vnd.openxmlformats-officedocument.presentationml.presentation",
        headers={"Content-Disposition": f"attachment; filename={meeting_pack.meeting_pack_filename(pack, 'pptx')}"},
    )


# ---------- Admin: report ----------
@app.get("/api/admin/report")
async def admin_report(week_key: str, _: bool = Depends(require_admin)):
    cursor = entries_col.find({"week_key": week_key})
    entries = [entry_for_response(doc) async for doc in cursor if is_reportable_activity(doc)]
    return {"week_key": week_key, "entries": entries}


@app.get("/api/admin/all")
async def admin_all(_: bool = Depends(require_admin)):
    cursor = entries_col.find({})
    entries = [entry_for_response(doc) async for doc in cursor if is_reportable_activity(doc)]
    return {"entries": entries}


# Data-quality correction tool: reassigns an existing entry to a different
# roster identity (name + person_id only) without touching anything else
# about the activity. Exists for merging duplicate-person records created
# before roster-only enforcement existed — deliberately narrower than
# update_entry, which canonicalizes ward too and would overwrite historical
# ward text that must be preserved during a merge.
@app.patch("/api/admin/entries/{entry_id}/reassign-person", response_model=EntryOut)
async def admin_reassign_entry_person(
    entry_id: str, body: ReassignPersonIn, _: bool = Depends(require_admin)
):
    roster_person = await roster_col.find_one({"name_slug": slugify(body.name)})
    if not roster_person:
        raise HTTPException(400, "Target name must match an official roster entry")
    result = await entries_col.find_one_and_update(
        {"_id": ObjectId(entry_id)},
        {"$set": {"name": roster_person["name"], "person_id": roster_person["name_slug"]}},
        return_document=True,
    )
    if not result:
        raise HTTPException(404, "Entry not found")
    return entry_for_response(result)


# ---------- Coordinator: campaign capture and duplicate review ----------
async def _campaign_admin_detail(campaign: dict) -> dict:
    response = campaign_for_response(campaign)
    owner = await roster_col.find_one({"name_slug": campaign.get("person_id")})
    response["owner"] = {
        "person_id": campaign.get("person_id") or "",
        "name": (owner or {}).get("name") or campaign.get("person_id") or "Not provided",
    }
    completed = []
    campaign_id = str(campaign["_id"])
    async for doc in entries_col.find({"campaign_id": campaign_id}):
        if not is_reportable_activity(doc):
            continue
        row = entry_for_response(doc)
        row["campaign_link_source"] = campaign_link_source(doc)
        completed.append(official_capture.augment_entry(
            row, campaign.get("name"), municipality=response.get("municipality") or ""
        ))
    response["completed_activities"] = official_capture.sort_oldest_first(completed)
    response["confirmed_campaign_activities"] = [r for r in response["completed_activities"] if r.get("campaign_link_source") in {CAMPAIGN_FLOW, EXPLICIT_SELECTOR, COORDINATOR_CONFIRMED}]
    response["needs_review"] = [r for r in response["completed_activities"] if r.get("campaign_link_source") == LEGACY_UNVERIFIED]
    return response


@app.get("/api/admin/campaigns")
async def admin_campaigns(_: bool = Depends(require_admin)):
    campaigns = [campaign_for_response(doc) async for doc in campaigns_col.find({})]
    submitted = [c for c in campaigns if c.get("submission_status") != "draft"]
    return {
        "counts": {
            "awaiting_capture": sum(1 for c in submitted if c.get("campaign_manager_capture_status") != official_capture.CAPTURED),
            "needing_review": sum(1 for c in submitted if c.get("official_review_required")),
            "possible_duplicates": sum(1 for c in submitted if duplicate_review_status(c) == POSSIBLE_DUPLICATE),
        },
        "campaigns": submitted,
    }


@app.get("/api/admin/campaigns/{campaign_id}")
async def admin_campaign_detail(campaign_id: str, _: bool = Depends(require_admin)):
    try:
        campaign = await campaigns_col.find_one({"_id": ObjectId(campaign_id)})
    except Exception:
        campaign = None
    if not campaign:
        raise HTTPException(404, "Campaign not found")
    return await _campaign_admin_detail(campaign)


@app.patch("/api/admin/campaigns/{campaign_id}/activities/{entry_id}/confirm")
async def admin_confirm_campaign_activity(
    campaign_id: str, entry_id: str, authorization: Optional[str] = Header(None),
    _: bool = Depends(require_admin),
):
    try:
        campaign_oid, entry_oid = ObjectId(campaign_id), ObjectId(entry_id)
    except InvalidId:
        raise HTTPException(404, "Campaign or activity not found")
    if not await campaigns_col.find_one({"_id": campaign_oid}):
        raise HTTPException(404, "Campaign not found")
    result = await entries_col.find_one_and_update(
        {"_id": entry_oid, "campaign_id": campaign_id},
        {"$set": {"campaign_link_source": COORDINATOR_CONFIRMED}}, return_document=True,
    )
    if not result:
        raise HTTPException(404, "Activity is not linked to this campaign")
    payload = decode_bearer_token(authorization, "Missing admin token")
    await activity_audit_col.insert_one({"activity_id": entry_id, "previous_campaign_id": campaign_id,
        "changed_at": datetime.now(timezone.utc).isoformat(),
        "changed_by": payload.get("name") or payload.get("role") or "coordinator",
        "action": "campaign_link_confirmed"})
    return await _campaign_admin_detail(await campaigns_col.find_one({"_id": campaign_oid}))


@app.patch("/api/admin/campaigns/{campaign_id}/activities/{entry_id}/unlink")
async def admin_unlink_campaign_activity(
    campaign_id: str, entry_id: str, authorization: Optional[str] = Header(None),
    _: bool = Depends(require_admin),
):
    """Unlink one activity while preserving the activity document and evidence."""
    try:
        campaign_oid, entry_oid = ObjectId(campaign_id), ObjectId(entry_id)
    except InvalidId:
        raise HTTPException(404, "Campaign or activity not found")
    campaign = await campaigns_col.find_one({"_id": campaign_oid})
    if not campaign:
        raise HTTPException(404, "Campaign not found")
    existing = await entries_col.find_one({"_id": entry_oid, "campaign_id": campaign_id})
    if not existing:
        raise HTTPException(404, "Activity is not linked to this campaign")
    result = await entries_col.find_one_and_update(
        {"_id": entry_oid, "campaign_id": campaign_id},
        {"$unset": {"campaign_id": ""}}, return_document=True,
    )
    if not result:
        raise HTTPException(404, "Activity is not linked to this campaign")
    payload = decode_bearer_token(authorization, "Missing admin token")
    await activity_audit_col.insert_one({
        "activity_id": entry_id, "previous_campaign_id": campaign_id,
        "changed_at": datetime.now(timezone.utc).isoformat(),
        "changed_by": payload.get("name") or payload.get("role") or "coordinator",
        "action": "campaign_unlinked",
    })
    return await _campaign_admin_detail(campaign)


@app.patch("/api/admin/campaigns/{campaign_id}/capture")
async def update_campaign_capture(
    campaign_id: str, body: CampaignCaptureUpdateIn, _: bool = Depends(require_admin)
):
    updates = {}
    now = datetime.now(timezone.utc).isoformat()
    for field in ("campaign_manager_capture_status", "constituency_calendar_capture_status"):
        value = getattr(body, field)
        if value is None:
            continue
        if value not in CAMPAIGN_CAPTURE_STATUSES:
            raise HTTPException(400, "Invalid capture status")
        updates[field] = value
        updates[field + "_at"] = now if value == official_capture.CAPTURED else None
    if not updates:
        raise HTTPException(400, "Nothing to update")
    result = await campaigns_col.find_one_and_update(
        {"_id": ObjectId(campaign_id)}, {"$set": updates}, return_document=True
    )
    if not result:
        raise HTTPException(404, "Campaign not found")
    return await _campaign_admin_detail(result)


@app.patch("/api/admin/campaigns/{campaign_id}/official-record-updated")
async def campaign_official_record_updated(campaign_id: str, _: bool = Depends(require_admin)):
    result = await campaigns_col.find_one_and_update(
        {"_id": ObjectId(campaign_id)},
        {"$set": {
            "campaign_manager_capture_status": official_capture.CAPTURED,
            "campaign_manager_capture_status_at": datetime.now(timezone.utc).isoformat(),
            "official_review_required": False,
            "official_review_cleared_at": datetime.now(timezone.utc).isoformat(),
        }}, return_document=True,
    )
    if not result:
        raise HTTPException(404, "Campaign not found")
    return await _campaign_admin_detail(result)


def _duplicate_review_row(doc: dict, municipality_by_person: Optional[dict] = None) -> dict:
    return {
        **_duplicate_activity_summary(doc),
        "candidate": doc.get("name") or "",
        "municipality": doc.get("municipality") or (municipality_by_person or {}).get(doc.get("person_id") or "", ""),
        "campaign": doc.get("campaign_id") or "",
        "created_at": doc.get("submitted_at") or "",
        "evidence_count": len(doc.get("evidence_photos") or []),
        "review_status": duplicate_review_status(doc),
    }


@app.get("/api/admin/duplicates")
async def admin_possible_duplicates(_: bool = Depends(require_admin)):
    entries = [doc async for doc in entries_col.find({})]
    municipality_by_person, _ = await _roster_capture_context()
    groups = []
    by_candidate_date: dict[tuple[str, str], list[dict]] = {}
    for doc in entries:
        if duplicate_review_status(doc) in (CONFIRMED_DUPLICATE, NOT_DUPLICATE):
            continue
        key = (str(doc.get("person_id") or ""), _effective_activity_date(doc) or "")
        if all(key):
            by_candidate_date.setdefault(key, []).append(doc)
    for candidates in by_candidate_date.values():
        for index, first in enumerate(candidates):
            for second in candidates[index + 1:]:
                kind = activity_duplicate_kind(first, second)
                if kind:
                    groups.append({"kind": kind, "records": [
                        _duplicate_review_row(first, municipality_by_person),
                        _duplicate_review_row(second, municipality_by_person),
                    ]})
    return {"count": len(groups), "groups": groups}


@app.patch("/api/admin/entries/{entry_id}/duplicate-review")
async def update_entry_duplicate_review(
    entry_id: str, body: DuplicateReviewIn, _: bool = Depends(require_admin)
):
    if body.status not in (CONFIRMED_DUPLICATE, NOT_DUPLICATE):
        raise HTTPException(400, "Choose Confirm Duplicate or Not a Duplicate.")
    result = await entries_col.find_one_and_update(
        {"_id": ObjectId(entry_id)},
        {"$set": {
            "duplicate_review_status": body.status,
            "duplicate_reviewed_at": datetime.now(timezone.utc).isoformat(),
            "duplicate_reviewed_by": "coordinator",
        }}, return_document=True,
    )
    if not result:
        raise HTTPException(404, "Entry not found")
    return entry_for_response(result)


@app.patch("/api/admin/campaigns/{campaign_id}/duplicate-review")
async def update_campaign_duplicate_review(
    campaign_id: str, body: DuplicateReviewIn, _: bool = Depends(require_admin)
):
    if body.status not in (CONFIRMED_DUPLICATE, NOT_DUPLICATE):
        raise HTTPException(400, "Choose Confirm Duplicate or Not a Duplicate.")
    result = await campaigns_col.find_one_and_update(
        {"_id": ObjectId(campaign_id)},
        {"$set": {
            "duplicate_review_status": body.status,
            "duplicate_reviewed_at": datetime.now(timezone.utc).isoformat(),
            "duplicate_reviewed_by": "coordinator",
        }}, return_document=True,
    )
    if not result:
        raise HTTPException(404, "Campaign not found")
    return campaign_for_response(result)


# ---------- Admin: Official Capture Workspace (Phase 4) ----------
# Derives entirely from entries_col + campaigns_col — no duplicated
# reporting database. Never mutates a document except via the single PATCH
# below, and that PATCH only ever writes official_activity_type/
# capture_status/captured_at — nothing else about the activity.
async def _campaign_name_by_id() -> dict:
    names: dict = {}
    async for c in campaigns_col.find({}):
        names[str(c["_id"])] = c.get("name", "")
    return names


async def _roster_capture_context() -> tuple[dict, dict]:
    """(municipality_by_person_id, name_by_person_id) — additive context for
    Official Capture rows only; never used to resolve/override an entry's
    own stored name/ward (that remains resolve_and_canonicalize_person's
    job at write time)."""
    municipality_by_person: dict = {}
    name_by_person: dict = {}
    async for r in roster_col.find({}, {"name_slug": 1, "name": 1, "municipality": 1}):
        slug = r.get("name_slug") or slugify(r.get("name") or "")
        if not slug:
            continue
        municipality_by_person[slug] = r.get("municipality") or ""
        name_by_person[slug] = r.get("name") or ""
    return municipality_by_person, name_by_person


async def _calendar_roster_context() -> tuple[dict, dict, dict]:
    municipalities, names, wards = {}, {}, {}
    async for row in roster_col.find({}, {"name_slug": 1, "name": 1, "municipality": 1, "actual_wards": 1}):
        slug = row.get("name_slug") or slugify(row.get("name") or "")
        if slug:
            municipalities[slug] = row.get("municipality") or ""
            names[slug] = row.get("name") or ""
            wards[slug] = list(row.get("actual_wards") or [])
    return municipalities, names, wards


async def _calendar_activities(start: date, end: date):
    # Use both indexed fields. A legacy entry can derive its date from
    # week_key + day, while an explicit activity_date can override its week.
    earliest_anchor = date.fromordinal(max(date.min.toordinal(), start.toordinal() - 7))
    latest_anchor = date.fromordinal(max(date.min.toordinal(), end.toordinal() - 1))
    query = {"$or": [
        {"activity_date": {"$gte": start.isoformat(), "$lte": end.isoformat()}},
        {"week_key": {"$gte": earliest_anchor.isoformat(), "$lte": latest_anchor.isoformat()}},
    ]}
    return await asyncio.gather(reporting_entries(query), reporting_campaigns(), _calendar_roster_context())


async def _all_capture_rows() -> list[dict]:
    campaign_names = await _campaign_name_by_id()
    municipality_by_person, name_by_person = await _roster_capture_context()
    rows = []
    async for doc in entries_col.find({}):
        if not is_reportable_activity(doc):
            continue
        row = entry_for_response(doc)
        campaign_name = campaign_names.get(row.get("campaign_id"))
        municipality = municipality_by_person.get(row.get("person_id") or "", "")
        rows.append(official_capture.augment_entry(row, campaign_name, municipality=municipality, roster_names=name_by_person))
    return rows


@app.get("/api/admin/official-capture")
async def admin_official_capture(_: bool = Depends(require_admin)):
    all_rows = await _all_capture_rows()
    this_week = current_week_key()
    counts = official_capture.compute_counts(
        all_rows,
        week_date_from=reporting_week_start(this_week).isoformat(),
        week_date_to=reporting_week_end(this_week).isoformat(),
    )
    ordered = official_capture.sort_oldest_first(all_rows)
    return {
        "counts": counts,
        "entries": ordered,
        "official_activity_types": official_capture.OFFICIAL_ACTIVITY_TYPES,
    }


@app.get("/api/admin/official-capture/weekly")
async def admin_official_capture_weekly(
    week_key: Optional[str] = None,
    include_captured: bool = False,
    _: bool = Depends(require_admin),
):
    """The Weekly Capture Report: every activity in one Monday-Sunday week
    (the same week_key/reporting-week convention as the Coordinator and
    Leadership weekly reports), defaulting to Awaiting Capture only — what
    Kevin still needs to manually submit on the official site. Never
    deletes or mutates anything; purely a filtered, week-scoped read over
    the same rows /api/admin/official-capture already serves."""
    this_week_key = week_key or current_week_key()
    date_from = reporting_week_start(this_week_key).isoformat()
    date_to = reporting_week_end(this_week_key).isoformat()
    all_rows = await _all_capture_rows()
    filtered = official_capture.filter_entries(
        all_rows,
        status="all" if include_captured else official_capture.AWAITING_CAPTURE,
        date_from=date_from,
        date_to=date_to,
    )
    ordered = official_capture.sort_oldest_first(filtered)
    counts = official_capture.compute_counts(
        official_capture.filter_entries(all_rows, date_from=date_from, date_to=date_to, status="all"),
        week_date_from=date_from,
        week_date_to=date_to,
    )
    return {
        "period": {"week_key": this_week_key, "label": format_week_label(this_week_key), "start_date": date_from, "end_date": date_to},
        "include_captured": include_captured,
        "counts": counts,
        "entries": ordered,
    }


@app.get("/api/admin/official-capture/export.xlsx")
async def admin_official_capture_export_xlsx(
    status: Optional[str] = None,
    person_id: Optional[str] = None,
    campaign_id: Optional[str] = None,
    official_activity_type: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    _: bool = Depends(require_admin),
):
    all_rows = await _all_capture_rows()
    filtered = official_capture.filter_entries(
        all_rows,
        status=status,
        person_id=person_id,
        campaign_id=campaign_id,
        official_activity_type=official_activity_type,
        date_from=date_from,
        date_to=date_to,
    )
    ordered = official_capture.sort_oldest_first(filtered)
    xlsx_bytes = official_capture.official_capture_xlsx_bytes(ordered)
    return StreamingResponse(
        iter([xlsx_bytes]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=official-capture-export.xlsx"},
    )


@app.get("/api/admin/official-capture/weekly/export.xlsx")
async def admin_official_capture_weekly_export_xlsx(
    week_key: Optional[str] = None,
    include_captured: bool = False,
    _: bool = Depends(require_admin),
):
    """Separate from Kevin's Leadership Excel and from the all-time Official
    Capture export above — a simple, practical weekly capture queue in the
    same column order as the on-screen Weekly Capture Report and the
    all-time export (same official_capture_xlsx_bytes writer), scoped to
    one Monday-Sunday week and Awaiting Capture only by default."""
    this_week_key = week_key or current_week_key()
    date_from = reporting_week_start(this_week_key).isoformat()
    date_to = reporting_week_end(this_week_key).isoformat()
    all_rows = await _all_capture_rows()
    filtered = official_capture.filter_entries(
        all_rows,
        status="all" if include_captured else official_capture.AWAITING_CAPTURE,
        date_from=date_from,
        date_to=date_to,
    )
    ordered = official_capture.sort_oldest_first(filtered)
    xlsx_bytes = official_capture.official_capture_xlsx_bytes(ordered)
    return StreamingResponse(
        iter([xlsx_bytes]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename=weekly-capture-{this_week_key}.xlsx"},
    )


@app.patch("/api/admin/entries/{entry_id}/capture")
async def update_entry_capture(
    entry_id: str, body: CaptureUpdateIn, _: bool = Depends(require_admin)
):
    if body.official_activity_type is None and body.capture_status is None:
        raise HTTPException(400, "Nothing to update")

    existing = await entries_col.find_one({"_id": ObjectId(entry_id)})
    if not existing:
        raise HTTPException(404, "Entry not found")

    updates: dict = {}
    if body.official_activity_type is not None:
        try:
            updates["official_activity_type"] = official_capture.validate_official_activity_type(
                body.official_activity_type
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc))
    if body.capture_status is not None:
        try:
            status = official_capture.validate_capture_status(body.capture_status)
        except ValueError as exc:
            raise HTTPException(400, str(exc))
        if status == official_capture.CAPTURED:
            # Phase 5: never let an activity disappear from the Awaiting
            # Capture queue with its official type still unresolved — this
            # accepts either a confident automatic suggestion or a
            # confirmed override (whichever this same request just applied,
            # or one already stored), never requiring the suggestion to be
            # persisted merely to qualify.
            effective = dict(existing)
            effective.update(updates)
            if not official_capture.resolve_official_activity_type(effective):
                raise HTTPException(400, "Select the official activity type first.")
        updates["capture_status"] = status
        # Server-generated timestamp only — never trust a client-supplied
        # captured_at. Undo always clears it back to null so a re-capture
        # never shows a stale time.
        updates["captured_at"] = (
            datetime.now(timezone.utc).isoformat() if status == official_capture.CAPTURED else None
        )

    result = await entries_col.find_one_and_update(
        {"_id": ObjectId(entry_id)},
        {"$set": updates},
        return_document=True,
    )
    if not result:
        raise HTTPException(404, "Entry not found")

    row = entry_for_response(result)
    campaign_names = await _campaign_name_by_id()
    campaign_name = campaign_names.get(row.get("campaign_id"))
    return official_capture.augment_entry(row, campaign_name)


@app.get("/api/admin/smartsheet/summary")
async def admin_smartsheet_summary(week_key: str, _: bool = Depends(require_admin)):
    cursor = entries_col.find({})
    entries = [entry_for_response(doc) async for doc in cursor if is_reportable_activity(doc)]
    return summarize_smartsheet_entries(entries, week_key)


@app.get("/api/admin/smartsheet/review")
async def admin_smartsheet_review(_: bool = Depends(require_admin)):
    cursor = entries_col.find({})
    entries = [entry_for_response(doc) async for doc in cursor if is_reportable_activity(doc)]
    return {"entries": review_entries(entries)}


@app.patch("/api/admin/entries/{entry_id}/smartsheet-category", response_model=EntryOut)
async def review_smartsheet_category(
    entry_id: str, body: CategoryReviewIn, _: bool = Depends(require_admin)
):
    category = body.smartsheet_category.strip().upper()
    if category not in REVIEWABLE_CATEGORIES:
        raise HTTPException(400, "Invalid SmartSheet category")
    result = await entries_col.find_one_and_update(
        {"_id": ObjectId(entry_id)},
        {"$set": {
            "smartsheet_category": category,
            "category_source": "admin_review",
            "category_reviewed": True,
            "category_reviewed_at": datetime.now(timezone.utc).isoformat(),
        }},
        return_document=True,
    )
    if not result:
        raise HTTPException(404, "Entry not found")
    return entry_for_response(result)


@app.get("/api/admin/smartsheet/export.csv")
async def admin_smartsheet_export_csv(
    week_key: str,
    category: str,
    _: bool = Depends(require_admin),
):
    normalized_category = category.strip().upper()
    allowed = set(REVIEWABLE_CATEGORIES) | {"ALL"}
    if normalized_category not in allowed:
        raise HTTPException(400, "Invalid SmartSheet export category")
    cursor = entries_col.find({"week_key": week_key})
    entries = [entry_for_response(doc) async for doc in cursor if is_reportable_activity(doc)]
    municipality_by_person, _ = await _roster_capture_context()
    csv_bytes = smartsheet_csv_bytes(
        entries, week_key, normalized_category, CONSTITUENCY, municipality_by_person=municipality_by_person,
    )
    filename_category = {
        CANVASSING: "canvassing",
        PUBLIC_STREET_MEETING: "public-street-meetings",
        PRESENCE: "presence",
        "ALL": "all",
    }[normalized_category]
    return StreamingResponse(
        iter([csv_bytes]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=smartsheet-{filename_category}-{week_key}.csv"},
    )


@app.get("/api/admin/smartsheet/export.xlsx")
async def admin_smartsheet_export_xlsx(
    week_key: str,
    category: str,
    _: bool = Depends(require_admin),
):
    normalized_category = category.strip().upper()
    cursor = entries_col.find({"week_key": week_key})
    entries = [entry_for_response(doc) async for doc in cursor if is_reportable_activity(doc)]
    municipality_by_person, _ = await _roster_capture_context()

    if normalized_category == "ALL":
        # "Download All Excel": one workbook, exactly the three category
        # worksheets — not the flat CSV "ALL" audit dump (that stays CSV-only).
        xlsx_bytes = smartsheet_workbook_all_categories_bytes(
            entries, week_key, CONSTITUENCY, municipality_by_person=municipality_by_person,
        )
        filename = f"ntsikana-smartsheet-all-{week_key}.xlsx"
    elif normalized_category in REVIEWABLE_CATEGORIES:
        xlsx_bytes = smartsheet_xlsx_bytes(
            entries, week_key, normalized_category, CONSTITUENCY, municipality_by_person=municipality_by_person,
        )
        filename_category = {
            CANVASSING: "canvassing",
            PUBLIC_STREET_MEETING: "public-street",
            PRESENCE: "presence",
        }[normalized_category]
        filename = f"ntsikana-smartsheet-{filename_category}-{week_key}.xlsx"
    else:
        raise HTTPException(400, "Invalid SmartSheet export category")

    return StreamingResponse(
        iter([xlsx_bytes]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


async def _calendar_rows(month_key: str, status: Optional[str]) -> list[dict]:
    """Shared, read-only data fetch for both the calendar JSON view and its
    Excel download — pulls the same `entries`/`campaigns`/roster collections
    every other admin report already reads, never writes anything."""
    start, end = month_bounds(month_key)
    entries, campaigns, roster = await _calendar_activities(start, end)
    municipality_by_person, roster_names, actual_wards_by_person = roster
    campaign_names = {campaign["id"]: campaign.get("name", "") for campaign in campaigns}
    # Explicit trusted campaign geography for the display-only municipality
    # fallback (step B of resolve_logged_activity_geography) — the exact
    # municipality/wards each campaign document already carries, keyed by
    # its own id; never a second source of truth, just read from what
    # campaign_for_response already resolved.
    trusted_campaign_geography = {
        c["id"]: (c.get("municipality") or "", c.get("wards") or []) for c in campaigns
    }
    return activity_calendar.build_calendar_entries(
        entries, campaigns, campaign_names, municipality_by_person, roster_names,
        start, end, leadership_reporting.entry_date, status_filter=status,
        actual_wards_by_person=actual_wards_by_person,
        trusted_campaign_geography=trusted_campaign_geography,
    )


def _calendar_row_for_response(row: dict) -> dict:
    return {**row, "date": row["date"].isoformat()}


def _resolve_month_key(month_key: Optional[str]) -> str:
    if not month_key:
        return current_month_key()
    try:
        return validate_month_key(month_key)
    except ValueError as exc:
        raise HTTPException(400, str(exc))


@app.get("/api/admin/calendar")
async def admin_calendar(
    month_key: Optional[str] = None, status: Optional[str] = None, _: bool = Depends(require_admin),
):
    mk = _resolve_month_key(month_key)
    rows = await _calendar_rows(mk, status)
    return {
        "month_key": mk,
        "month_label": month_label(mk),
        "previous_month_key": previous_month_key(mk),
        "next_month_key": next_month_key(mk),
        "entries": [_calendar_row_for_response(r) for r in rows],
    }


@app.get("/api/admin/calendar/export.xlsx")
async def admin_calendar_export_xlsx(month_key: Optional[str] = None, _: bool = Depends(require_admin)):
    mk = _resolve_month_key(month_key)
    rows = await _calendar_rows(mk, None)
    xlsx_bytes = activity_calendar.calendar_xlsx_bytes(rows, mk)
    filename = activity_calendar.calendar_filename(mk)
    return StreamingResponse(
        iter([xlsx_bytes]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f"attachment; filename={filename}"},
    )


async def operational_calendar_data(start: str, end: str, manage_meetings: bool = False):
    try:
        first, last = operations_calendar.period(start, end)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    activities, meetings, service_events = await asyncio.gather(
        _calendar_activities(first, last),
        _calendar_meetings(first, last),
        _calendar_service_events(first, last),
    )
    entries, campaigns, (municipalities, names, actual_wards) = activities
    calendar_now = service_delivery.now_utc().astimezone(SAST)
    events = operations_calendar.activity_events(
        entries, campaigns, names, municipalities, actual_wards, first, last, calendar_now.date(),
        calendar_now.strftime("%H:%M"),
    )
    for meeting in meetings:
        if meeting["status"] == "cancelled":
            continue
        fields = {"meeting_id": str(meeting["_id"]), "version": meeting["version"]} if manage_meetings else {}
        events.append(operations_calendar.calendar_fields(
            f"meeting:{meeting['_id']}", "meeting", meeting["title"], date.fromisoformat(meeting["day"]),
            meeting["time"], meeting["municipality"], status=meeting["status"], venue=meeting["venue"], **fields,
        ))
    return {"events": operations_calendar.ordered(events + service_events)}


async def _calendar_meetings(first: date, last: date) -> list[dict]:
    return [meeting async for meeting in db[operations_calendar.MEETINGS].find({
        "day": {"$gte": first.isoformat(), "$lte": last.isoformat()},
    })]


async def _calendar_service_events(first: date, last: date) -> list[dict]:
    if not service_delivery.enabled():
        return []
    issues, escalations = await asyncio.gather(
        db[service_issues.COLLECTION].find({"removed_at": None}, dict.fromkeys(
            ("service", "municipality", "ward", "reported_at", "verified_at", "followup_at", "resolved_at"), 1,
        )).to_list(length=None),
        db[service_delivery.COLLECTION].find({}, dict.fromkeys(
            ("municipality", "ward", "created_at", "status", "actioned_at", "resolved_at", "issue_id"), 1,
        )).to_list(length=None),
    )
    return operations_calendar.service_events(issues, escalations, first, last)


@app.get("/api/admin/operations-calendar")
async def admin_operations_calendar(start: str, end: str, response: Response, _: bool = Depends(require_admin)):
    response.headers["Cache-Control"] = "no-store"
    return await operational_calendar_data(start, end, manage_meetings=True)


@app.get("/api/leader/operations-calendar")
async def leader_operations_calendar(start: str, end: str, response: Response, _: bool = Depends(require_leader)):
    response.headers["Cache-Control"] = "no-store"
    return await operational_calendar_data(start, end)


@app.post("/api/admin/operations-calendar/meetings", status_code=201)
async def create_constituency_meeting(body: operations_calendar.MeetingCreate, _: bool = Depends(require_admin)):
    try:
        fields = operations_calendar.meeting_fields(body, sast_today())
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    oid = ObjectId(hashlib.sha256(f"meeting:{body.request_id}".encode()).hexdigest()[:24])
    meetings = db[operations_calendar.MEETINGS]
    try:
        await meetings.insert_one({**fields, "_id": oid, "version": 1})
    except DuplicateKeyError:
        pass  # A network retry points to the original meeting.
    return {"id": str(oid)}


@app.put("/api/admin/operations-calendar/meetings/{meeting_id}")
async def update_constituency_meeting(
    meeting_id: str, body: operations_calendar.MeetingChange, _: bool = Depends(require_admin),
):
    if not ObjectId.is_valid(meeting_id):
        raise HTTPException(404, "Meeting not found.")
    try:
        fields = operations_calendar.meeting_fields(body, sast_today())
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    updated = await db[operations_calendar.MEETINGS].find_one_and_update(
        {"_id": ObjectId(meeting_id), "version": body.version},
        {"$set": {**fields, "version": body.version + 1}}, return_document=True,
    )
    if not updated:
        raise HTTPException(409, "This meeting changed. Refresh the calendar before editing it.")
    return {"id": meeting_id}


@app.get("/api/admin/export.csv")
async def admin_export_csv(_: bool = Depends(require_admin)):
    cursor = entries_col.find({})
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["name", "ward", "week_label", "day", "activity_date", "type", "notes", "submitted_at"])
    async for doc in cursor:
        if not is_reportable_activity(doc):
            continue
        doc = enrich_entry(doc)
        writer.writerow([
            doc.get("name", ""), doc.get("ward", ""), doc.get("week_label", ""),
            doc.get("day", ""), doc.get("activity_date", ""), doc.get("type_display", doc.get("type", "")),
            doc.get("notes", "") or "", doc.get("submitted_at", ""),
        ])
    csv_bytes = buf.getvalue().encode("utf-8-sig")
    return StreamingResponse(
        iter([csv_bytes]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=ward-tracker-export.csv"},
    )


@app.get("/api/admin/export.xlsx")
async def admin_export_xlsx(week_key: Optional[str] = None, _: bool = Depends(require_admin)):
    this_week_key = week_key or current_week_key()
    cursor = entries_col.find({"week_key": this_week_key})
    entries = [enrich_entry(doc) async for doc in cursor if is_reportable_activity(doc)]

    dataset = leadership_reporting.weekly_grid_dataset(entries, lambda doc: doc.get("ward", ""))

    names_sorted = sorted(dataset["candidates"].keys(), key=lambda n: n.lower())
    roster_docs = [doc async for doc in roster_col.find({})]
    roster_size = len(roster_docs)
    not_submitted = sorted(
        (r for r in roster_docs if not any(names_match(n, r.get("name", "")) for n in names_sorted)),
        key=lambda r: r.get("name", "").lower(),
    )
    not_submitted_rows = [(r.get("name", ""), r.get("ward", "")) for r in not_submitted]

    wb = Workbook()
    ws = wb.active
    ws.title = "Report"

    placement = leadership_reporting.render_weekly_grid_sheet(
        ws,
        main_title="Ntsikana Constituency - Weekly Ward Activity Report",
        week_label=format_week_label(this_week_key),
        generated_label=datetime.now(timezone.utc).strftime('%d %b %Y'),
        week_key=this_week_key,
        dataset=dataset,
        area_header="Ward",
        roster_size=roster_size,
        not_submitted_rows=not_submitted_rows,
        logo_path=LOGO_PATH,
    )

    day_counts = placement["day_counts"]
    n_cols = placement["n_cols"]
    chart_col = n_cols + 2
    ws.cell(row=1, column=chart_col, value="Day")
    ws.cell(row=1, column=chart_col + 1, value="Count")
    for i, d in enumerate(DAY_ORDER):
        ws.cell(row=2 + i, column=chart_col, value=DAY_LABELS[d])
        ws.cell(row=2 + i, column=chart_col + 1, value=day_counts[d])
    ws.column_dimensions[get_column_letter(chart_col)].hidden = True
    ws.column_dimensions[get_column_letter(chart_col + 1)].hidden = True

    chart = BarChart()
    chart.type = "col"
    chart.title = "Activities per day"
    chart.y_axis.title = "Count"
    chart.x_axis.title = "Day"
    chart.legend = None
    chart.width = 8
    chart.height = 6
    chart_data = Reference(ws, min_col=chart_col + 1, min_row=1, max_row=1 + len(DAY_ORDER))
    chart_cats = Reference(ws, min_col=chart_col, min_row=2, max_row=1 + len(DAY_ORDER))
    chart.add_data(chart_data, titles_from_data=True)
    chart.set_categories(chart_cats)
    ws.add_chart(chart, f"{get_column_letter(chart_col)}{placement['summary_top_row']}")

    await add_weekly_overview_sheet(wb, this_week_key)
    if service_delivery.enabled():
        start = activity_date_for_day_date(this_week_key, "mon")
        end = activity_date_for_day_date(this_week_key, "sun")
        summary = await service_delivery.report_summary(
            db[service_delivery.COLLECTION], {"start_date": start.isoformat(), "end_date": end.isoformat()},
        )
        if summary:
            leadership_reporting.add_service_delivery_sheet(wb, summary)
        issues = await service_issues.report_summary(
            db[service_issues.COLLECTION], {"start_date": start.isoformat(), "end_date": end.isoformat()},
        )
        if issues:
            leadership_reporting.add_service_issues_sheet(wb, issues)

    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=ward-tracker-report.xlsx"},
    )


async def add_weekly_overview_sheet(wb: Workbook, up_to_week_key: str) -> None:
    """Phase 5.1: an additive "Weekly Overview" sheet on the general admin
    workbook only — never touches the "Report" sheet built above, and has
    nothing to do with the separate SmartSheet workbook/export
    (smartsheet_reporting.py), which this never imports from or writes to.

    Counts ALL activities (campaign-linked and ordinary — campaigns
    themselves live in campaigns_col and are never counted here) grouped by
    the existing Monday-anchored `week_key`, for every week up to and
    including the report's own week — the same "as of this week" boundary
    admin_export_xlsx already applies via `this_week_key`, so a report for
    an earlier week never leaks in activity from weeks after it.

    Fetches all entries (like admin_export_csv/admin_all already do) rather
    than filtering server-side, so this only ever needs the same simple
    equality-based collection queries the rest of this file uses.
    """
    weekly_counts: dict[str, int] = {}
    async for doc in entries_col.find({}, {"week_key": 1, "duplicate_review_status": 1}):
        if not is_reportable_activity(doc):
            continue
        wk = doc.get("week_key")
        if wk and wk <= up_to_week_key:
            weekly_counts[wk] = weekly_counts.get(wk, 0) + 1

    ws = wb.create_sheet("Weekly Overview")
    header_fill = PatternFill(start_color="2568AE", end_color="2568AE", fill_type="solid")
    header_font = Font(bold=True, color="FFFFFF")
    thin_side = Side(style="thin", color="DCD6C9")
    thin_border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    headers = ["Week", "Activities", "Change vs Previous Week"]
    for col_idx, header in enumerate(headers, start=1):
        cell = ws.cell(row=1, column=col_idx, value=header)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = Alignment(horizontal="center", vertical="center")
        cell.border = thin_border

    weeks_sorted = sorted(weekly_counts.keys())
    prev_count = None
    for row_offset, wk in enumerate(weeks_sorted):
        r = 2 + row_offset
        count = weekly_counts[wk]
        week_cell = ws.cell(row=r, column=1, value=format_week_label(wk))
        count_cell = ws.cell(row=r, column=2, value=count)
        change_cell = ws.cell(row=r, column=3)
        if prev_count is None:
            change_cell.value = "-"
        else:
            change_cell.value = count - prev_count
            # A real numeric cell with a signed display format — never a
            # string starting with "+" — so this can never be mistaken for
            # (or misrendered as) a spreadsheet formula.
            change_cell.number_format = "+0;-0;0"
        for cell in (week_cell, count_cell, change_cell):
            cell.border = thin_border
        prev_count = count

    ws.column_dimensions["A"].width = 22
    ws.column_dimensions["B"].width = 12
    ws.column_dimensions["C"].width = 24
    ws.freeze_panes = "A2"

    if weeks_sorted:
        chart = LineChart()
        chart.title = "Weekly Activity Trend"
        chart.y_axis.title = "Activities"
        chart.x_axis.title = "Week"
        chart.width = 20
        chart.height = 10
        last_row = 1 + len(weeks_sorted)
        data_ref = Reference(ws, min_col=2, min_row=1, max_row=last_row)
        cats_ref = Reference(ws, min_col=1, min_row=2, max_row=last_row)
        chart.add_data(data_ref, titles_from_data=True)
        chart.set_categories(cats_ref)
        for series in chart.series:
            series.smooth = False
            series.marker.symbol = "circle"
        ws.add_chart(chart, "E1")


# ---------- Public: roster names (for name autocomplete) ----------
@app.get("/api/roster/names")
async def roster_names():
    # Soft-inactive people must disappear from new activity selection, but
    # remain in MongoDB for audit and historical reporting.
    cursor = roster_col.find({}, {"_id": 0, "name": 1, "name_slug": 1, "ward": 1, "municipality": 1, "actual_ward": 1, "actual_wards": 1, "active": 1})
    return [{k: v for k, v in doc.items() if k != "active"} async for doc in cursor if doc.get("active") is not False]


# ---------- Coordinator-only people directory (NOT user accounts) ----------
class DirectoryPersonIn(BaseModel):
    name: str
    role: str
    municipality: str
    ward: Optional[str] = ""


@app.get("/api/admin/people")
async def admin_list_people(_: bool = Depends(require_admin)):
    return [oid_str(doc) async for doc in people_col.find({})]


@app.post("/api/admin/people")
async def admin_add_person(body: DirectoryPersonIn, _: bool = Depends(require_admin)):
    try:
        person = people_directory.validate_person(body.model_dump())
    except people_directory.DirectoryError as exc:
        raise HTTPException(400, str(exc))
    person['directory_key'] = people_directory.key_for(person)
    if await people_col.find_one({'directory_key': person['directory_key']}):
        raise HTTPException(409, 'This person is already in the directory.')
    try:
        result = await people_col.insert_one(person)
    except DuplicateKeyError:
        raise HTTPException(409, 'This person is already in the directory.')
    person['_id'] = result.inserted_id
    return oid_str(person)


@app.post("/api/admin/people/import")
async def admin_import_people(
    file: UploadFile = File(...),
    confirm: bool = Form(False),
    _: bool = Depends(require_admin),
):
    try:
        raw = await file.read(people_directory.MAX_IMPORT_BYTES + 1)
    finally:
        await file.close()
    try:
        rows, invalid = people_directory.read_import(file.filename or '', raw)
    except people_directory.DirectoryError as exc:
        raise HTTPException(400, str(exc))
    existing = {doc.get('directory_key') async for doc in people_col.find({}, {'directory_key': 1})}
    new_rows = [person for person in rows if people_directory.key_for(person) not in existing]
    duplicates = len(rows) - len(new_rows)
    result = {'total_valid': len(rows), 'new': len(new_rows), 'existing': duplicates,
              'rejected': invalid[:30], 'rejected_count': len(invalid),
              'preview': new_rows[:15], 'imported': 0}
    # Never import a partially rejected file: the coordinator must correct
    # invalid rows before confirming. Avoid hidden omissions.
    if confirm and invalid:
        raise HTTPException(400, 'Correct the rejected rows before importing.')
    if confirm:
        for person in new_rows:
            row = dict(person, directory_key=people_directory.key_for(person))
            try:
                await people_col.insert_one(row)
                result['imported'] += 1
            except DuplicateKeyError:
                pass
    return result


@app.delete("/api/admin/people/{person_id}")
async def admin_remove_person(person_id: str, _: bool = Depends(require_admin)):
    try:
        oid = ObjectId(person_id)
    except (ValueError, InvalidId):
        raise HTTPException(400, 'Invalid directory record ID.')
    result = await people_col.delete_one({'_id': oid})
    if not result.deleted_count:
        raise HTTPException(404, 'Directory record not found.')
    return {'deleted': True}


# ---------- Admin: roster ----------
@app.get("/api/admin/roster")
async def get_roster(_: bool = Depends(require_admin)):
    cursor = roster_col.find({})
    return [oid_str(doc) async for doc in cursor]


@app.get("/api/admin/ward-assignments")
async def get_ward_assignments(_: bool = Depends(require_admin)):
    entries, roster, _campaigns = await leadership_dataset()
    rows = leadership_reporting.assignment_rows(roster, entries)
    return {
        "candidates": rows,
        "missing": sum(1 for row in rows if not row["confirmed_actual_ward"]),
    }


@app.post("/api/admin/roster")
async def add_roster(body: RosterIn, _: bool = Depends(require_admin)):
    doc = body.model_dump()
    doc["name_slug"] = slugify(body.name)
    doc["municipality"] = (body.municipality or "").strip()
    try:
        doc["actual_ward"] = leadership_reporting.normalize_actual_ward_value(body.actual_ward)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    try:
        res = await roster_col.insert_one(doc)
    except Exception:
        raise HTTPException(409, "That councillor is already on the list")
    doc["_id"] = res.inserted_id
    return oid_str(doc)


@app.patch("/api/admin/roster/{roster_id}")
async def update_roster_ward(roster_id: str, body: RosterWardUpdateIn, _: bool = Depends(require_admin)):
    """Data-quality correction tool (mirrors reassign-person's scope
    discipline): updates only the roster's stored ward/municipality text for
    one existing candidate, in place — never their name, name_slug, or _id,
    so this can never create a duplicate identity. Every activity already
    stores its own `ward` copy at submission time (resolve_and_canonicalize_
    person / campaign_activity_base_doc), so this never touches historical
    activities — only activities submitted after this change pick up the
    new value."""
    result = await roster_col.find_one_and_update(
        {"_id": ObjectId(roster_id)},
        {"$set": {"ward": body.ward}},
        return_document=True,
    )
    if not result:
        raise HTTPException(404, "Not found")
    return oid_str(result)


@app.patch("/api/admin/roster/{roster_id}/assignment")
async def update_roster_assignment(roster_id: str, body: RosterAssignmentUpdateIn, _: bool = Depends(require_admin)):
    try:
        if body.actual_wards is not None:
            actual_wards = sorted(
                {leadership_reporting.normalize_actual_ward_value(w) for w in body.actual_wards if str(w or "").strip()},
                key=leadership_reporting.natural_ward_key,
            )
            # A confirmed multi-ward list is authoritative; actual_ward stays
            # a single-value convenience derived from it (blank when there
            # is more than one, so older readers never see a misleadingly
            # partial answer for a multi-ward candidate).
            actual_ward = actual_wards[0] if len(actual_wards) == 1 else ""
        else:
            actual_ward = leadership_reporting.normalize_actual_ward_value(body.actual_ward)
            actual_wards = [actual_ward] if actual_ward else []
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    updates = {
        "municipality": (body.municipality or "").strip(),
        "actual_ward": actual_ward,
        "actual_wards": actual_wards,
    }
    result = await roster_col.find_one_and_update(
        {"_id": ObjectId(roster_id)},
        {"$set": updates},
        return_document=True,
    )
    if not result:
        raise HTTPException(404, "Not found")
    return oid_str(result)


@app.patch("/api/admin/roster/{roster_id}/active")
async def update_roster_active(roster_id: str, body: RosterActiveUpdateIn, _: bool = Depends(require_admin)):
    """Soft-deactivate a person, without deleting their roster identity or history.

    Leaving inactive_since on old history allows date-scoped reports to retain
    the person in periods before deactivation. Re-activation clears the date.
    """
    try:
        oid = ObjectId(roster_id)
    except (ValueError, InvalidId):
        raise HTTPException(400, "Invalid roster record ID.")
    updates = {
        "active": body.active,
        "inactive_since": None if body.active else sast_today().isoformat(),
    }
    result = await roster_col.find_one_and_update(
        {"_id": oid}, {"$set": updates}, return_document=True,
    )
    if not result:
        raise HTTPException(404, "Not found")
    return oid_str(result)


@app.delete("/api/admin/roster/{roster_id}")
async def delete_roster(roster_id: str, _: bool = Depends(require_admin)):
    result = await roster_col.delete_one({"_id": ObjectId(roster_id)})
    if result.deleted_count == 0:
        raise HTTPException(404, "Not found")
    return {"deleted": True}


@app.get("/api/health")
async def health():
    return {"ok": True}
