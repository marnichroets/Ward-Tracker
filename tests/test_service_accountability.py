
"""Isolated tests for the service issue journal and record-derived calendar."""
import io
from datetime import date, timedelta
from uuid import uuid4

import pytest
from bson import ObjectId
from openpyxl import load_workbook
from pypdf import PdfReader

from test_service_delivery import BASE, NOW, PRIVATE, METER, app, bearer, leader, sign_in  # noqa: F401

import main
import operations_calendar as cal
import service_delivery as sd
import service_issues as si


def issue_input(**changes):
    return {
        "service": "water", "supply": "bulk", "area": "Synthetic farm", "description": PRIVATE,
        "municipality": "Amahlathi", "ward": "Ward 4", **changes,
    }


def make_issue(client, owner, request_id=None, **fields):
    payload = issue_input(**fields)
    if payload.get("service") == "electricity" and payload.get("supply") in {"eskom", "municipal"}:
        payload.setdefault("supplier_confirmed", True)
    response = client.post(BASE + "/issues", headers=owner, json={
        **payload, "request_id": str(request_id or uuid4()),
    })
    assert response.status_code == 201, response.text
    return response.json()


def confirmation(row, **changes):
    return {"version": row["version"], "reported_at": (NOW - timedelta(hours=1)).isoformat(),
            "channel": "phone", "no_reference": True, **changes}


def test_shared_eskom_reference_does_not_confirm_unlinked_report(app):
    client, people, store = app
    owner = sign_in(client, people[0])
    requests = []
    for area in ("Synthetic north hall", "Synthetic south hall"):
        draft = make_issue(client, owner, service="electricity", supply="eskom", area=area)
        url = f"{BASE}/issues/{draft['id']}"
        response = client.post(url + "/confirm", headers=owner, json=confirmation(
            draft, reported_at=(NOW - timedelta(hours=73)).isoformat(),
            channel="whatsapp", no_reference=False, reference="SYNTH-RACE", meter=METER,
        ))
        assert response.status_code == 200, response.text
        requests.append(url + "/escalate")
    first = client.post(requests[0], headers=owner, json={})
    retry = client.post(requests[0], headers=owner, json={})
    duplicate = client.post(requests[1], headers=owner, json={})
    assert first.status_code == retry.status_code == 201
    assert first.json() == retry.json()
    assert duplicate.status_code == 409
    assert len(store[sd.COLLECTION].docs) == 1


def events(client, auth, endpoint="/api/leader/operations-calendar", start="2026-11-23", end="2026-12-05"):
    response = client.get(f"{endpoint}?start={start}&end={end}", headers=auth)
    assert response.status_code == 200, response.text
    assert response.headers.get("Cache-Control") == "no-store"
    return response.json()["events"]


def test_electricity_supplier_requires_bill_or_prepaid_receipt_confirmation(app):
    client, people, _ = app
    owner = sign_in(client, people[0])
    unconfirmed = client.post(BASE + "/issues", headers=owner, json={
        **issue_input(service="electricity", supply="eskom"), "request_id": str(uuid4()),
    })
    assert unconfirmed.status_code == 422
    assert "bill or prepaid receipt" in unconfirmed.text.lower()
    confirmed = make_issue(client, owner, service="electricity", supply="eskom")
    assert confirmed["supply"] == "eskom" and confirmed["supplier_confirmed"] is True
    municipal = make_issue(client, owner, service="electricity", supply="municipal")
    assert municipal["authority"] == "Amahlathi Local Municipality"
    assert municipal["supplier_confirmed"] is True


def test_draft_confirmation_and_independent_verification(app):
    client, people, store = app
    own, other, kevin = sign_in(client, people[0]), sign_in(client, people[1]), leader(client)
    request_id = uuid4()
    draft = make_issue(client, own, request_id)
    assert draft["authority"] == "Amathole District Municipality"
    assert make_issue(client, own, request_id)["id"] == draft["id"]
    assert len(store[si.COLLECTION].docs) == 1
    assert not draft["reported_at"] and draft["history"][0]["type"] == "Draft saved"
    assert client.get(BASE + "/contacts").status_code == 200
    assert client.get(BASE + "/issues", headers=kevin).json()["summary"]["reported"] == 0
    url = f"{BASE}/issues/{draft['id']}"
    assert client.get(url).status_code == 401
    assert client.get(url, headers=other).status_code == 404
    assert client.post(url + "/verify", headers=kevin, json={"version": 1, "source": "Source"}).status_code == 409
    assert client.post(url + "/confirm", headers=kevin, json=confirmation(draft)).status_code == 403
    assert client.post(url + "/confirm", headers=own, json=confirmation(draft, no_reference=False)).status_code == 422
    assert client.post(url + "/confirm", headers=own, json=confirmation(
        draft, reported_at=(NOW + timedelta(minutes=10)).isoformat(),
    )).status_code == 422
    reported = client.post(url + "/confirm", headers=own, json=confirmation(draft)).json()
    assert reported["no_reference"] and not reported["verified_at"]
    assert client.post(url + "/confirm", headers=own, json=confirmation(draft)).json()["version"] == reported["version"]
    assert client.post(url + "/verify", headers=own, json={"version": reported["version"], "source": "Source"}).status_code == 403
    verified = client.post(url + "/verify", headers=kevin, json={
        "version": reported["version"], "source": "Confidential provider acknowledgement viewed.",
    }).json()
    assert verified["verified_by"] == "Kevin"
    assert verified["history"][-1]["type"] == "Independently verified"
    listing = client.get(BASE + "/issues", headers=kevin).json()
    assert listing["summary"] == {"captured": 1, "drafts": 0, "reported": 1, "verified": 1, "councillor_confirmed": 0, "resolved": 0}
    assert PRIVATE not in str(listing)


def test_reticulation_confirmation_and_historical_evidence_preservation(app):
    from PIL import Image

    client, people, store = app
    own, other, kevin = sign_in(client, people[0]), sign_in(client, people[1]), leader(client)
    draft = make_issue(client, own, supply="reticulation")
    url = f"{BASE}/issues/{draft['id']}"
    assert not draft["authority"]
    assert client.post(url + "/confirm", headers=own, json=confirmation(draft)).status_code == 422
    approved = client.put(url, headers=own, json={
        **issue_input(supply="reticulation", authority="Confirmed provider"), "version": draft["version"],
    }).json()
    assert approved["authority"] == "Confirmed provider"
    stream = io.BytesIO()
    Image.new("RGB", (12, 12), color="blue").save(stream, format="PNG")
    record = next(doc for doc in store[si.COLLECTION].docs if str(doc["_id"]) == draft["id"])
    assert client.put(url + "/evidence", headers=own, content=stream.getvalue()).status_code == 405
    assert "evidence" not in record
    record["evidence"] = {"data": stream.getvalue(), "mime": "image/png", "filename": "historical.png"}
    assert client.get(url + "/evidence", headers=other).status_code == 404
    assert client.get(url + "/evidence", headers=own).status_code == 403
    downloaded = client.get(url + "/evidence", headers=kevin)
    assert downloaded.status_code == 200 and downloaded.headers["Cache-Control"] == "no-store"
    assert Image.open(io.BytesIO(downloaded.content)).size == (12, 12)
    for session in (own, other, kevin):
        assert client.put(url + "/evidence", headers=session, content=b"replacement").status_code == 405
    assert record["evidence"]["data"] == stream.getvalue()


def test_calendar_tracks_reporting_followup_and_resolution_without_customer_fields(app):
    client, people, _ = app
    owner, kevin = sign_in(client, people[0]), leader(client)
    legacy = bearer(main.make_leader_token())
    draft = make_issue(client, owner, area=METER, description=PRIVATE)
    url = f"{BASE}/issues/{draft['id']}"
    assert not events(client, legacy)
    reported = client.post(url + "/confirm", headers=owner, json=confirmation(draft)).json()
    slots = events(client, legacy)
    assert sorted(row["kind"] for row in slots) == ["followup", "report"]
    assert slots[0]["status"] == "councillor confirmed"
    assert METER not in str(slots) and PRIVATE not in str(slots)
    schedule = client.post(url + "/follow-up", headers=owner, json={
        "version": reported["version"], "note": PRIVATE, "next_at": (NOW + timedelta(days=1)).isoformat(),
    }).json()
    later = client.post(url + "/follow-up", headers=owner, json={
        "version": schedule["version"], "note": "Rescheduled", "next_at": (NOW + timedelta(days=3)).isoformat(),
    }).json()
    assert client.get(BASE + "/calendar?start=2026-11-23&end=2026-12-05", headers=owner).status_code == 403
    assert client.get("/api/leader/operations-calendar?start=2026-11-23&end=2026-12-05", headers=owner).status_code == 401
    assert client.get("/api/admin/operations-calendar?start=2026-11-23&end=2026-12-05", headers=owner).status_code == 401
    updated = events(client, legacy)
    assert sorted(row["kind"] for row in updated) == ["followup", "report"]
    assert next(row["day"] for row in updated if row["kind"] == "followup") == "2026-12-02"
    assert PRIVATE not in str(updated)
    verified = client.post(url + "/verify", headers=kevin, json={
        "version": later["version"], "source": PRIVATE,
    }).json()
    resolution = client.post(url + "/resolve", headers=owner, json={
        "version": verified["version"], "note": "Provider restored service.",
    })
    assert resolution.status_code == 200
    remaining = events(client, legacy)
    assert sorted(row["kind"] for row in remaining) == ["report", "resolution"]
    assert next(row["status"] for row in remaining if row["kind"] == "report") == "independently verified"
    assert PRIVATE not in str(remaining)
    assert client.get("/api/leader/operations-calendar?start=2026-11-01&end=2026-12-31", headers=legacy).status_code == 400
    assert client.get("/api/leader/operations-calendar?start=2026-11-29&end=2026-11-29").status_code == 401


def test_linked_eskom_threshold_deduplication_and_action_event(app, monkeypatch):
    client, people, store = app
    own, kevin = sign_in(client, people[0]), leader(client)
    legacy = bearer(main.make_leader_token())
    row = make_issue(client, own, service="electricity", supply="eskom")
    url = f"{BASE}/issues/{row['id']}"
    data = {"meter": METER}
    assert client.post(url + "/escalate", headers=own, json=data).status_code == 422
    report = confirmation(row, channel="whatsapp", reference="DEMO-FRESH-1", no_reference=False)
    assert client.post(url + "/confirm", headers=own, json=report).status_code == 200
    assert client.post(url + "/escalate", headers=own, json=data).status_code == 422
    when = NOW + timedelta(hours=71)
    monkeypatch.setattr(sd, "now_utc", lambda: when)
    request = client.post(url + "/escalate", headers=own, json=data)
    assert request.status_code == 201, request.text
    esc_id = request.json()["id"]
    assert client.post(url + "/escalate", headers=own, json=data).json()["id"] == esc_id
    duplicate = client.post(BASE + "/escalations", headers=own, json={
        "request_id": str(uuid4()), "escalation": {
            "reported_at": report["reported_at"], "reference": "demo-fresh-1", "meter": METER, "area": row["area"],
            "ward": row["ward"], "municipality": row["municipality"], "description": PRIVATE,
            "whatsapp_confirmed": True, "unresolved": True, "immediate_hazard": False,
        },
    })
    assert duplicate.json()["id"] == esc_id
    assert len(store[sd.COLLECTION].docs) == 1
    updated = client.patch(BASE + f"/escalations/{esc_id}/status", headers=kevin, json={"status": "actioned", "version": 1}).json()
    assert updated["actioned_at"] == sd.iso(when)
    slots = events(client, legacy, start="2026-11-29", end="2026-12-05")
    assert sorted(row["kind"] for row in slots) == ["actioned", "escalation", "followup", "report"]
    assert METER not in str(slots) and PRIVATE not in str(slots) and "DEMO-FRESH-1" not in str(slots)


def test_eskom_reference_can_be_supplied_later_without_rewriting_original_report(app):
    client, people, _ = app
    own = sign_in(client, people[0])
    draft = make_issue(client, own, service="electricity", supply="eskom", ward="")
    url = f"{BASE}/issues/{draft['id']}"
    report = confirmation(draft, channel="whatsapp", reported_at=(NOW - timedelta(days=4)).isoformat())
    assert client.post(url + "/confirm", headers=own, json=report).status_code == 200
    assert client.post(url + "/escalate", headers=own, json={"meter": METER}).status_code == 422
    accepted = client.post(url + "/escalate", headers=own, json={"meter": METER, "reference": "LATE-REF", "ward": "Ward 4"})
    assert accepted.status_code == 201, accepted.text
    original = client.get(url, headers=own).json()
    assert original["no_reference"] and not original["has_reference"]
    assert original["escalation"]["id"] == accepted.json()["id"]


def test_meeting_changes_update_constituency_calendar(app):
    client, _, store = app
    auth = bearer(main.make_admin_token())
    url = "/api/admin/operations-calendar/meetings"
    body = {"request_id": str(uuid4()), "title": "Synthetic Constituency Meeting", "day": "2026-11-29",
            "time": "12:30", "municipality": "Amahlathi", "venue": "Hall"}
    assert client.post(url, json=body).status_code == 401
    first = client.post(url, headers=auth, json=body)
    assert first.status_code == 201, first.text
    mid = first.json()["id"]
    assert client.post(url, headers=auth, json=body).json()["id"] == mid
    assert len(store[cal.MEETINGS].docs) == 1
    endpoint = "/api/admin/operations-calendar"
    assert events(client, auth, endpoint)[0]["time"] == "12:30"
    payload = {k: v for k, v in body.items() if k != "request_id"}
    payload.update(day="2026-12-02", version=1)
    assert client.put(f"{url}/{mid}", headers=auth, json=payload).status_code == 200
    assert client.put(f"{url}/{mid}", headers=auth, json=payload).status_code == 409
    assert len(events(client, auth, endpoint)) == 1 and events(client, auth, endpoint)[0]["day"] == "2026-12-02"
    assert client.put(f"{url}/{mid}", headers=auth, json={**payload, "version": 2, "status": "cancelled"}).status_code == 200
    assert not events(client, auth, endpoint)


def test_materialized_activity_appears_once_and_calendar_respects_updates():
    entry = {"id": str(ObjectId()), "name": "Councillor", "person_id": "one", "activity_date": "2026-11-29",
             "type": "Stakeholder Meeting", "venue": "Clinic", "start_time": "09:00", "campaign_id": "cmp",
             "campaign_link_source": "campaign_flow"}
    campaign = {"id": "cmp", "person_id": "one", "municipality": "Amahlathi", "wards": ["Ward 4"],
                "planned_activities": [{"date": "2026-11-29", "activity_type": "Stakeholder Meeting",
                                       "time": "09:00", "area": "Clinic"}]}
    start, end = date(2026, 11, 29), date(2026, 11, 30)
    rows = cal.activity_events([entry], [campaign], {}, {}, {}, start, end, start)
    assert len(rows) == 1 and rows[0]["status"] == "completed"
    entry["activity_date"] = "2026-11-30"
    updated = cal.activity_events([entry], [], {}, {}, {}, start, end, start)
    assert updated[0]["day"] == "2026-11-30" and updated[0]["status"] == "planned"
    assert cal.activity_events([entry], [], {}, {}, {}, start, end, end, "08:00")[0]["status"] == "planned"
    assert cal.activity_events([entry], [], {}, {}, {}, start, end, end, "11:00")[0]["status"] == "completed"


def test_pho_report_and_exports_count_confirmations_only(app):
    client, people, _ = app
    owner = sign_in(client, people[0])
    draft = make_issue(client, owner)
    reported = make_issue(client, owner, area="Another issue")
    assert client.post(f"{BASE}/issues/{reported['id']}/confirm", headers=owner, json=confirmation(reported)).status_code == 200
    legacy = bearer(main.make_leader_token())
    period = "date_from=2026-11-23&date_to=2026-11-29"
    data = client.get(f"/api/leader/dashboard?preset=custom&{period}", headers=legacy).json()
    assert data["service_issues"] == {"captured": 2, "drafts": 1, "reported": 1, "verified": 0, "resolved": 0, "councillor_confirmed": 1}
    assert PRIVATE not in str(data)
    pdf = client.get(f"/api/leader/meeting-pack.pdf?{period}", headers=legacy)
    pages = PdfReader(io.BytesIO(pdf.content)).pages
    assert len(pages) == 8 and "Executive summary" in pages[1].extract_text()
    assert all("1 externally reported" not in page.extract_text() for page in pages)
    weekly = client.get(f"/api/leader/reports/weekly.pdf?preset=custom&{period}", headers=legacy)
    content = " ".join(page.extract_text() for page in PdfReader(io.BytesIO(weekly.content)).pages)
    assert "Councillor-confirmed only" in content and PRIVATE not in content
    xlsx = client.get(f"/api/leader/export.xlsx?preset=custom&{period}", headers=legacy)
    workbook = load_workbook(io.BytesIO(xlsx.content), data_only=True)
    metrics = dict(workbook["Service Delivery"].values)
    assert metrics["Externally reported in period"] == 1
    assert draft["id"] not in str(metrics)


import pytest

@pytest.mark.parametrize("by_leader", [False, True])
def test_shared_resolution_and_automatic_followup(app, by_leader):
    client, people, _ = app
    own, other, kevin = sign_in(client, people[0]), sign_in(client, people[1]), leader(client)
    row = make_issue(client, own, service="electricity", supply="eskom")
    url = f"{BASE}/issues/{row['id']}"
    report = confirmation(row, channel="whatsapp", reference="SYNTH-RESOLVE", no_reference=False,
                          reported_at=(NOW - timedelta(hours=73)).isoformat(), meter=METER)
    reported = client.post(url + "/confirm", headers=own, json=report).json()
    assert reported["has_meter"] and reported["has_reference"]
    assert "meter" not in reported and "reference" not in reported and "description" not in reported
    assert reported["followup_at"] == sd.iso(NOW - timedelta(hours=1))
    request = client.post(url + "/escalate", headers=own, json={})
    assert request.status_code == 201, request.text
    esc_url = BASE + "/escalations/" + request.json()["id"]
    assert client.patch(esc_url + "/status", headers=kevin, json={"version":1,"status":"resolved"}).status_code == 422
    assert client.post(url + "/resolve", headers=other, json={"version":reported["version"],"note":"Invalid actor"}).status_code == 404
    pending = client.post(url + "/follow-up", headers=own, json={"version":reported["version"],"note":"Still outstanding","next_at":None}).json()
    assert pending["followup_at"] == sd.iso(NOW + timedelta(hours=24))
    body = {"version":pending["version"],"note":"Resident confirmed restoration"}
    auth = kevin if by_leader else own
    resolved = client.post(url + "/resolve", headers=auth, json=body)
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["resolved_at"] and resolved.json()["followup_at"] is None
    assert client.post(url + "/resolve", headers=auth, json=body).status_code == 200
    linked = client.get(esc_url, headers=kevin).json()
    assert linked["status"] == "resolved" and linked["resolved_at"] == resolved.json()["resolved_at"]
    assert client.get(BASE + "/escalations", headers=kevin).json()["summary"]["outstanding"] == 0
    assert client.patch(esc_url + "/status", headers=kevin, json={"version":linked["version"],"status":"actioned"}).status_code == 409


def test_only_kevin_whatsapp_contact_is_published(app):
    client, _, _ = app
    channels = client.get(BASE + "/contacts").json()
    assert set(channels) == {"Eskom"}
    assert channels["Eskom"]["url"] == "https://wa.me/27860037566"
    assert channels["Eskom"]["whatsapp"] == "+27860037566"
    assert "telephone" not in channels["Eskom"]


def test_guided_report_is_atomic_and_retries_reuse_the_issue(app):
    client, people, store = app
    own = sign_in(client, people[0])
    request_id = uuid4()
    report = confirmation({"version": 1})
    report.pop("version")
    payload = {**issue_input(), "request_id": str(request_id), "report": {**report, "no_reference": False}}
    assert client.post(BASE + "/issues", headers=own, json=payload).status_code == 422
    assert not store[si.COLLECTION].docs
    first = make_issue(client, own, request_id, report=report)
    retry = make_issue(client, own, request_id, report=report)
    assert first["id"] == retry["id"]
    assert first["reported_at"] == sd.iso(NOW - timedelta(hours=1))
    assert len(store[si.COLLECTION].docs) == 1

    draft = make_issue(client, own, area="Draft area")
    url = f"{BASE}/issues/{draft['id']}"
    edit = {**issue_input(area="Updated area"), "version": draft["version"], "report": report}
    bad = client.put(url, headers=own, json={**edit, "report": {**report, "reported_at": sd.iso(NOW + timedelta(hours=1))}})
    assert bad.status_code == 422
    assert client.get(url, headers=own).json()["area"] == "Draft area"
    saved = client.put(url, headers=own, json=edit)
    assert saved.status_code == 200
    assert saved.json()["area"] == "Updated area"
    assert client.put(url, headers=own, json=edit).json()["version"] == saved.json()["version"]


def test_eskom_restoration_check_boundary_and_permissions(app, monkeypatch):
    client, people, _ = app
    own, other, kevin = sign_in(client, people[0]), sign_in(client, people[1]), leader(client)
    draft = make_issue(client, own, service="electricity", supply="eskom")
    url = f"{BASE}/issues/{draft['id']}"
    reported = client.post(url + "/confirm", headers=own, json=confirmation(
        draft, channel="whatsapp", reported_at=sd.iso(NOW - timedelta(hours=71)),
        reference="GUIDED-71", no_reference=False, meter=METER,
    )).json()
    body = {"version": reported["version"], "response": "later"}
    assert client.post(url + "/eskom-check", headers=own, json=body).status_code == 422
    assert client.post(url + "/escalate", headers=own, json={}).status_code == 422
    monkeypatch.setattr(sd, "now_utc", lambda: NOW + timedelta(hours=1))
    assert client.post(url + "/eskom-check", headers=other, json=body).status_code == 404
    assert client.post(url + "/eskom-check", headers=kevin, json=body).status_code == 403
    snooze = client.post(url + "/eskom-check", headers=own, json=body)
    assert snooze.status_code == 200
    assert snooze.json()["eskom_check_after"] == sd.iso(NOW + timedelta(hours=25))
    assert client.post(url + "/eskom-check", headers=own, json=body).status_code == 409
    leader_row = client.get(BASE + "/issues", headers=kevin).json()["issues"][0]
    assert leader_row["reported_at"] == reported["reported_at"]
    assert leader_row["resolved_at"] is None
    assert not client.get(BASE + "/escalations", headers=kevin).json()["requests"]

    monkeypatch.setattr(sd, "now_utc", lambda: NOW + timedelta(hours=2))
    requested = client.post(url + "/escalate", headers=own, json={})
    assert requested.status_code == 201
    assert client.post(url + "/escalate", headers=own, json={}).json() == requested.json()
    response = client.post(url + "/eskom-check", headers=own, json={
        "version": snooze.json()["version"], "response": "restored",
    })
    assert response.status_code == 200
    assert response.json()["resolved_at"] == sd.iso(NOW + timedelta(hours=2))
    assert client.get(url, headers=kevin).json()["escalation"]["status"] == "resolved"


@pytest.mark.parametrize(("service", "supply", "authority", "channel"), [
    ("water", "bulk", "", "phone"),
    ("water", "reticulation", "Synthetic water authority", "phone"),
    ("electricity", "municipal", "", "phone"),
    ("electricity", "eskom", "", "whatsapp"),
])
@pytest.mark.parametrize("reported", [False, True])
def test_guided_issue_all_known_supplies(app, service, supply, authority, channel, reported):
    client, people, _ = app
    owner = sign_in(client, people[0])
    other = sign_in(client, people[1])
    kevin = leader(client)
    report = {"reported_at": sd.iso(NOW - timedelta(hours=1)), "channel": channel, "no_reference": True}
    row = make_issue(client, owner, service=service, supply=supply, authority=authority,
                     report=report if reported else None)
    url = f"{BASE}/issues/{row['id']}"
    assert client.get(url, headers=other).status_code == 404
    assert client.get(url, headers=owner).json()["supply"] == supply
    listing = client.get(BASE + "/issues", headers=kevin).json()
    assert listing["issues"][0]["id"] == row["id"]
    assert listing["summary"]["reported"] == int(reported)
    assert listing["summary"]["drafts"] == int(not reported)


def test_incomplete_eskom_details_can_be_completed_without_changing_report_time(app):
    client, people, store = app
    own, other, kevin = sign_in(client, people[0]), sign_in(client, people[1]), leader(client)
    draft = make_issue(client, own, service="electricity", supply="eskom", area="", description="")
    url = f"{BASE}/issues/{draft['id']}"
    # A record created before the original time became compulsory.
    store[si.COLLECTION].docs[0].update(
        eskom_report_pending=True, channel="whatsapp", reference="GUIDED-PENDING", no_reference=False,
    )
    row = client.get(url, headers=own).json()
    assert row["eskom_report_pending"] and row["has_reference"] and "reference" not in row
    assert set(row["eskom_missing"]) == {"reported_at", "meter", "area", "description"}
    original = sd.iso(NOW - timedelta(hours=72))
    edit = {
        **issue_input(service="electricity", supply="eskom", supplier_confirmed=True, area="", description=""),
        "version": row["version"], "report": {"reported_at": original, "channel": "whatsapp", "no_reference": True},
    }
    confirmed = client.put(url, headers=own, json=edit)
    assert confirmed.status_code == 200
    row = confirmed.json()
    assert not row["eskom_report_pending"] and row["reported_at"] == original
    assert set(row["eskom_missing"]) == {"meter", "area", "description"}
    assert client.put(url, headers=own, json=edit).json()["version"] == row["version"]
    assert client.post(url + "/escalate", headers=own, json={}).status_code == 422

    details = {"version": row["version"], "meter": METER, "area": "Synthetic square",
               "description": "Fictional electricity fault", "reference": "DO-NOT-REPLACE"}
    endpoint = url + "/eskom-details"
    assert client.post(endpoint, headers=other, json=details).status_code == 404
    assert client.post(endpoint, headers=kevin, json=details).status_code == 403
    filled = client.post(endpoint, headers=own, json=details)
    assert filled.status_code == 200 and filled.json()["eskom_missing"] == []
    assert filled.json()["reported_at"] == original
    leader_view = client.get(url, headers=kevin).json()
    assert (leader_view["reference"], leader_view["meter"]) == ("GUIDED-PENDING", METER)
    listing = client.get(BASE + "/issues", headers=kevin).json()["issues"][0]
    assert not listing["eskom_missing"] and "meter" not in listing and "reference" not in listing
    request = client.post(url + "/escalate", headers=own, json={})
    assert request.status_code == 201
    assert client.post(url + "/escalate", headers=own, json={}).json() == request.json()
    assert len(store[sd.COLLECTION].docs) == 1


def test_eskom_reports_with_missing_reference_and_meter_remain_visible_to_kevin(app):
    client, people, _ = app
    own, kevin = sign_in(client, people[0]), leader(client)
    reported_at = sd.iso(NOW - timedelta(hours=73))
    row = make_issue(client, own, service="electricity", supply="eskom", report={
        "reported_at": reported_at, "channel": "whatsapp", "no_reference": True,
    })
    assert row["eskom_missing"] == ["reference", "meter"]
    listing = client.get(BASE + "/issues", headers=kevin).json()["issues"][0]
    assert listing["reported_at"] == reported_at and listing["eskom_missing"] == ["reference", "meter"]
    url = f"{BASE}/issues/{row['id']}"
    assert client.post(url + "/escalate", headers=own, json={}).status_code == 422
    first = client.post(url + "/eskom-details", headers=own, json={"version": row["version"], "reference": "FICTIONAL-73"})
    assert first.status_code == 200 and first.json()["eskom_missing"] == ["meter"]
    second = client.post(url + "/eskom-details", headers=own, json={"version": first.json()["version"], "meter": METER})
    assert second.status_code == 200 and second.json()["eskom_missing"] == []
    assert client.get(url, headers=kevin).json()["reported_at"] == reported_at


@pytest.mark.parametrize("timestamps", [{}, {"reported_at": None}, {"reported_at": sd.iso(NOW + timedelta(seconds=1))}])
def test_eskom_confirmation_requires_original_nonfuture_timestamp(app, timestamps):
    client, people, store = app
    own = sign_in(client, people[0])
    fields = issue_input(service="electricity", supply="eskom", supplier_confirmed=True)
    report = {"channel": "whatsapp", "no_reference": True, **timestamps}
    response = client.post(BASE + "/issues", headers=own, json={**fields, "request_id": str(uuid4()), "report": report})
    assert response.status_code == 422
    assert not store[si.COLLECTION].docs

    draft = make_issue(client, own, **fields)
    url = f"{BASE}/issues/{draft['id']}"
    assert client.put(url, headers=own, json={**fields, "version": draft["version"], "report": report}).status_code == 422
    assert client.post(url + "/confirm", headers=own, json={**report, "version": draft["version"]}).status_code == 422
    saved = client.get(url, headers=own).json()
    assert saved["reported_at"] is None and saved["version"] == draft["version"]


def test_eskom_countdown_runs_without_reference_or_meter(app, monkeypatch):
    client, people, _ = app
    own = sign_in(client, people[0])
    original = NOW - timedelta(hours=71)
    row = make_issue(client, own, service="electricity", supply="eskom", report={
        "reported_at": sd.iso(original), "channel": "whatsapp", "no_reference": True,
    })
    assert row["eskom_missing"] == ["reference", "meter"]
    assert row["followup_at"] == sd.iso(original + sd.WAIT)
    url = f"{BASE}/issues/{row['id']}/eskom-check"
    body = {"version": row["version"], "response": "later"}
    assert client.post(url, headers=own, json=body).status_code == 422
    monkeypatch.setattr(sd, "now_utc", lambda: original + sd.WAIT)
    response = client.post(url, headers=own, json=body)
    assert response.status_code == 200
    assert response.json()["reported_at"] == sd.iso(original)


@pytest.mark.parametrize("reported", [False, True])
def test_remove_mistaken_issue_preserves_audit_and_excludes_reporting(app, reported):
    client, people, store = app
    own, other, kevin = sign_in(client, people[0]), sign_in(client, people[1]), leader(client)
    data = {"report": {"reported_at": sd.iso(NOW - timedelta(hours=1)), "channel": "phone", "no_reference": True}} if reported else {}
    row = make_issue(client, own, **data)
    url = f"{BASE}/issues/{row['id']}"
    body = {"version": row["version"]}
    assert client.post(url + "/remove", headers=other, json=body).status_code == 404
    assert client.post(url + "/remove", headers=kevin, json=body).status_code == 403
    assert client.post(url + "/remove", headers=own, json={"version": row["version"] + 1}).status_code == 409
    assert client.post(url + "/remove", headers=own, json=body).json() == {"removed": True}
    assert client.get(url, headers=own).status_code == 404
    assert client.post(url + "/resolve", headers=own, json={**body, "note": "Fixed"}).status_code == 404
    assert client.get(BASE + "/issues", headers=own).json()["issues"] == []
    assert client.get(BASE + "/issues", headers=kevin).json()["summary"]["captured"] == 0
    assert not events(client, bearer(main.make_leader_token()))
    saved = store[si.COLLECTION].docs[0]
    assert saved["removed_at"] and saved["history"][-1]["type"] == "Recorded by mistake"
    assert saved["followup_at"] is None
    assert bool(saved.get("reported_at")) == reported


def test_escalated_or_verified_issue_cannot_be_removed(app):
    client, people, store = app
    own, kevin = sign_in(client, people[0]), leader(client)
    row = make_issue(client, own, service="electricity", supply="eskom", report={
        "reported_at": sd.iso(NOW - timedelta(hours=73)), "channel": "whatsapp",
        "reference": "REMOVE-GUARD", "meter": METER,
    })
    url = f"{BASE}/issues/{row['id']}"
    assert client.post(url + "/escalate", headers=own, json={}).status_code == 201
    assert client.post(url + "/remove", headers=own, json={"version": row["version"]}).status_code == 409
    assert client.get(BASE + "/escalations", headers=kevin).json()["summary"]["outstanding"] == 1
    water = make_issue(client, own, report={"reported_at": sd.iso(NOW - timedelta(hours=1)), "channel": "phone", "no_reference": True})
    url = f"{BASE}/issues/{water['id']}"
    verified = client.post(url + "/verify", headers=kevin, json={"version": water["version"], "source": "Authority confirmed"}).json()
    assert client.post(url + "/remove", headers=own, json={"version": verified["version"]}).status_code == 409
