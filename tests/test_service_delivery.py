
"""Eligibility, access, persistence and export tests for Eskom escalations."""
import hashlib
import io
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from uuid import uuid4

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from pypdf import PdfReader
from pptx import Presentation

os.environ.setdefault("MONGO_URI", "mongodb://127.0.0.1:1")
os.environ.setdefault("ADMIN_PIN", "isolated-eskom-tests")
os.environ.setdefault("JWT_SECRET", "isolated-eskom-tests-only")

import main
import service_delivery as sd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "devtools"))
from memory_db import MemoryDatabase, MemoryCollection

BASE = "/api/service-delivery"
NOW = datetime(2026, 11, 29, 9, tzinfo=timezone.utc)
CODE = "leader-access-code-for-tests-only"
PROVISIONER = "provisioner-access-code-for-tests-only"
METER = "998877665544"
REFERENCE = "PRIVATE-REF-205"
PRIVATE = "Customer residence opposite synthetic clinic"
PERIOD = "date_from=2026-11-23&date_to=2026-11-29"


def fields(**changes):
    return {
        "reported_at": (NOW - timedelta(days=4)).isoformat(), "reference": REFERENCE, "meter": METER,
        "area": "Synthetic Hill", "ward": "04", "municipality": "amahlathi",
        "description": PRIVATE, "whatsapp_confirmed": True, "unresolved": True, "immediate_hazard": False,
        **changes,
    }


@pytest.fixture
def app(monkeypatch):
    store = MemoryDatabase()
    people = [
        {"_id": ObjectId(), "name_slug": "one", "name": "Councillor One", "ward": "Ward 4"},
        {"_id": ObjectId(), "name_slug": "two", "name": "Councillor Two", "ward": "Ward 5"},
    ]
    monkeypatch.setenv("SERVICE_DELIVERY_LEADER_CODE_SHA256", hashlib.sha256(CODE.encode()).hexdigest())
    monkeypatch.setenv("SERVICE_DELIVERY_PROVISIONER_CODE_SHA256", hashlib.sha256(PROVISIONER.encode()).hexdigest())
    monkeypatch.setattr(main, "db", store)
    for attribute in ("entries_col", "campaigns_col", "people_col"):
        monkeypatch.setattr(main, attribute, MemoryCollection())
    monkeypatch.setattr(main, "roster_col", MemoryCollection(people))
    monkeypatch.setattr(sd, "now_utc", lambda: NOW)

    real_issue = main.jwt.encode

    def encode(payload, *args, **kwargs):
        if payload["role"].startswith("service_"):
            payload = {**payload, "exp": datetime.now(timezone.utc) + timedelta(hours=1)}
        return real_issue(payload, *args, **kwargs)

    monkeypatch.setattr(main.jwt, "encode", encode)
    with TestClient(main.app) as client:
        yield client, people, store


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


def issue(client, person):
    response = client.post(BASE + f"/credentials/{person['_id']}",
                           headers=bearer(main.make_admin_token()), json={"code": PROVISIONER})
    assert response.status_code == 200, response.text
    return response.json()["code"]


def sign_in(client, person):
    response = client.post(BASE + "/login", json={"person_id": person["name_slug"], "code": issue(client, person)})
    assert response.status_code == 200, response.text
    return bearer(response.json()["token"])


def leader(client):
    # Use the ordinary signed leadership session for every service/inventory test.
    auth = bearer(main.make_leader_token())
    assert client.get(BASE + "/escalations", headers=auth).status_code == 200
    return auth


def submit(client, auth, escalation=None, request_id=None):
    return client.post(BASE + "/escalations", headers=auth, json={
        "escalation": escalation if escalation is not None else fields(),
        "request_id": str(request_id or uuid4()),
    })


@pytest.mark.parametrize(("delta", "status"), [
    (timedelta(microseconds=-1), 422), (timedelta(), 201), (timedelta(microseconds=1), 201),
])
def test_72_hour_boundary(app, delta, status):
    client, people, store = app
    alternate_zone = timezone(timedelta(hours=2))
    original = (NOW - timedelta(hours=72) - delta).astimezone(alternate_zone)
    response = submit(client, sign_in(client, people[0]), fields(reported_at=original.isoformat()))
    assert response.status_code == status, response.text
    if status == 201:
        assert response.json()["eligible_at"] == sd.iso(original + sd.WAIT)
        assert response.json()["status"] == "new"
    assert len(store[sd.COLLECTION].docs) == (status == 201)


@pytest.mark.parametrize("changes", [
    {"reported_at": "2026-11-28T09:00:00"},
    {"reported_at": (NOW + timedelta(minutes=1)).isoformat()},
    {"reference": " "}, {"meter": " "}, {"area": " "}, {"ward": " "}, {"description": " "},
    {"municipality": "Other / unconfirmed"}, {"whatsapp_confirmed": False},
    {"unresolved": False}, {"immediate_hazard": True},
    {"service": "water", "supply": "bulk"}, {"service": "electricity", "supply": "municipal"},
])
def test_only_complete_eligible_eskom_requests_are_accepted(app, changes):
    client, people, store = app
    response = submit(client, sign_in(client, people[0]), fields(**changes))
    assert response.status_code == 422
    assert METER not in response.text and PRIVATE not in response.text
    assert not store[sd.COLLECTION].docs
    assert not store["service_cases"].docs


def test_register_keeps_old_general_cases_out_and_preserves_them(app):
    client, _, store = app
    old = {"_id": ObjectId(), "service": "water", "description": "Historical synthetic data"}
    store["service_cases"].docs.append(old)
    auth = leader(client)
    response = client.get(BASE + "/escalations", headers=auth).json()
    assert response["requests"] == []
    assert response["summary"] == {"total": 0, "new": 0, "actioned": 0, "outstanding": 0, "resolved": 0}
    assert client.get(BASE + "/cases", headers=auth).status_code == 404
    assert store["service_cases"].docs == [old]


def test_private_access_rotation_and_retry(app):
    client, people, _ = app
    person = people[0]
    legacy_leader = bearer(main.make_leader_token())
    legacy_admin = bearer(main.make_admin_token())
    credentials = BASE + f"/credentials/{person['_id']}"
    assert client.post(credentials, headers=legacy_admin, json={"code": CODE}).status_code == 403
    assert client.post(credentials, json={"code": PROVISIONER}).status_code == 401
    one, two, lead = sign_in(client, person), sign_in(client, people[1]), leader(client)
    assert submit(client, lead).status_code == 403
    assert submit(client, {}).status_code == 401
    request_id = uuid4()
    first = submit(client, one, request_id=request_id)
    assert first.status_code == 201 and first.headers["cache-control"] == "no-store"
    row = first.json()
    assert row["ward"] == "Ward 4" and row["municipality"] == "Amahlathi"
    assert submit(client, one, request_id=request_id).json()["id"] == row["id"]
    url = BASE + "/escalations/" + row["id"]
    assert client.get(url, headers=legacy_leader).status_code == 200
    assert client.get(url).status_code == 401
    assert client.get(url, headers=bearer("invalid-token")).status_code == 401
    assert client.get(url, headers=legacy_admin).status_code == 401
    assert client.get(url, headers=two).status_code == 404
    assert client.get(url, headers=one).json()["reference"] == REFERENCE
    assert client.get(url, headers=lead).json()["meter"] == METER
    assert client.get(BASE + "/escalations", headers=two).json()["requests"] == []
    listing = client.get(BASE + "/escalations", headers=lead)
    assert all(value not in listing.text for value in (METER, REFERENCE, PRIVATE))
    assert listing.json()["summary"] == {"total": 1, "new": 1, "actioned": 0, "outstanding": 1, "resolved": 0}
    issue(client, person)
    assert client.get(url, headers=one).status_code == 401
    rotated = sign_in(client, person)
    assert client.get(url, headers=rotated).status_code == 200
    client.patch(f"/api/admin/roster/{person['_id']}/active", json={"active": False}, headers=legacy_admin)
    assert client.get(url, headers=rotated).status_code == 401


def test_kevin_status_updates_and_register_counts(app):
    client, people, _ = app
    one, lead = sign_in(client, people[0]), leader(client)
    row = submit(client, one).json()
    url = BASE + "/escalations/" + row["id"] + "/status"
    actioned = {"version": row["version"], "status": "actioned"}
    assert client.patch(url, headers=one, json=actioned).status_code == 403
    response = client.patch(url, headers=lead, json=actioned)
    assert response.json()["status"] == "actioned" and response.json()["updated_by"] == "Kevin"
    assert client.patch(url, headers=lead, json=actioned).status_code == 409
    data = client.get(BASE + "/escalations", headers=lead).json()["summary"]
    assert data == {"total": 1, "new": 0, "actioned": 1, "outstanding": 1, "resolved": 0}
    resolved = client.patch(url, headers=lead, json={"version": response.json()["version"], "status": "resolved"})
    assert resolved.json()["status"] == "resolved"
    data = client.get(BASE + "/escalations", headers=lead).json()["summary"]
    assert data == {"total": 1, "new": 0, "actioned": 0, "outstanding": 0, "resolved": 1}


def test_eskom_only_aggregate_exports_and_eight_slide_order(app, monkeypatch):
    client, people, store = app
    councillor = sign_in(client, people[0])
    midnight = datetime(2026, 11, 22, 22, tzinfo=timezone.utc)
    monkeypatch.setattr(sd, "now_utc", lambda: midnight)
    assert submit(client, councillor, fields(reported_at=(midnight - timedelta(days=4)).isoformat())).status_code == 201
    store["service_cases"].docs.append({"_id": ObjectId(), "service": "water", "created_at": sd.iso(midnight)})
    legacy = bearer(main.make_leader_token())
    pack = client.get(f"/api/leader/meeting-pack?{PERIOD}", headers=legacy).json()
    assert "service_delivery" not in pack and "service_issues" not in pack and "inventory" not in pack
    assert METER not in str(pack) and PRIVATE not in str(pack)
    pdf = client.get(f"/api/leader/meeting-pack.pdf?{PERIOD}", headers=legacy)
    pages = PdfReader(io.BytesIO(pdf.content)).pages
    assert len(pages) == 8 and "Executive summary" in pages[1].extract_text()
    assert all("Eskom escalation requests" not in page.extract_text() and "Equipment inventory" not in page.extract_text() for page in pages)
    assert METER not in "".join(page.extract_text() for page in pages)
    pptx = client.get(f"/api/leader/meeting-pack.pptx?{PERIOD}", headers=legacy)
    slides = Presentation(io.BytesIO(pptx.content)).slides
    assert len(slides) == 8
    assert not any("Eskom escalation requests" in shape.text or "Equipment inventory" in shape.text for slide in slides for shape in slide.shapes if shape.has_text_frame)
    combined = client.post("/api/leader/meeting-pack/combined.pdf", headers=legacy, data={
        "date_from": "2026-11-23", "date_to": "2026-11-29",
        "sequence_json": json.dumps([{"kind": "generated", "page": 2}, {"kind": "generated", "page": 1}]),
    })
    ordered = PdfReader(io.BytesIO(combined.content)).pages
    assert len(ordered) == 2 and "Executive summary" in ordered[0].extract_text()
    assert "Eskom escalation requests" not in ordered[0].extract_text()

    for municipality, included in [("Amahlathi", True), ("Raymond Mhlaba", False)]:
        params = f"?preset=custom&{PERIOD}&municipality={municipality}"
        week_pdf = client.get("/api/leader/reports/weekly.pdf" + params, headers=legacy)
        text = " ".join(page.extract_text() for page in PdfReader(io.BytesIO(week_pdf.content)).pages)
        assert ("Eskom Escalations" in text) is included
        assert all(value not in text for value in (METER, REFERENCE, PRIVATE))
        excel = client.get("/api/leader/export.xlsx" + params, headers=legacy)
        book = load_workbook(io.BytesIO(excel.content), data_only=True)
        assert ("Eskom Escalations" in book.sheetnames) is included
        if included:
            counts = dict(book["Eskom Escalations"].values)
            assert counts["Eskom escalation requests"] == 1 and counts["Outstanding"] == 1
            assert all(value not in str(counts) for value in (METER, REFERENCE, PRIVATE))
    week = main.week_key_and_day_for_date(datetime(2026, 11, 23).date())[0]
    coordinator = client.get(f"/api/admin/export.xlsx?week_key={week}", headers=bearer(main.make_admin_token()))
    book = load_workbook(io.BytesIO(coordinator.content), data_only=True)
    assert dict(book["Eskom Escalations"].values)["Eskom escalation requests"] == 1
