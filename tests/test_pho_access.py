"""Security and privacy tests for individually authenticated PHO viewers."""
import os
from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

os.environ.setdefault("MONGO_URI", "mongodb://127.0.0.1:1")
os.environ.setdefault("ADMIN_PIN", "isolated-pho-tests")
os.environ.setdefault("JWT_SECRET", "isolated-pho-tests-only-secret-123456789")

import main
import staff_accounts
from service_delivery import COLLECTION as ESKOM_COLLECTION
from service_issues import COLLECTION as ISSUES_COLLECTION

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "devtools"))
from memory_db import MemoryDatabase, MemoryCollection

PASSWORD = "Correct Horse Battery 22!"


@pytest.fixture
def pho_app(monkeypatch):
    store = MemoryDatabase()
    private_person = {
        "_id": ObjectId(), "name": "Private Councillor Name", "name_slug": "private-councillor",
        "ward": "Ward 4", "municipality": "Amahlathi", "actual_ward": "Ward 4",
    }
    monkeypatch.setattr(main, "db", store)
    monkeypatch.setattr(main, "entries_col", MemoryCollection())
    monkeypatch.setattr(main, "roster_col", MemoryCollection([private_person]))
    monkeypatch.setattr(main, "campaigns_col", MemoryCollection())
    monkeypatch.setattr(main, "people_col", MemoryCollection())
    main.PHO_LOGIN_FAILURES.clear()
    account = {
        "username": "pho.viewer", "display_name": "PHO Viewer", "role": "pho_viewer",
        "disabled": False, "token_version": 1, **staff_accounts.hash_password(PASSWORD),
    }
    store["staff_accounts"].docs.append(account)
    store[ISSUES_COLLECTION].docs.append({
        "_id": ObjectId(), "reported_at": "2026-11-28T08:00:00+00:00",
        "verified_at": None, "resolved_at": None, "owner_name": "Private Councillor Name",
        "description": "Private Resident Address", "meter": "METER-PRIVATE-123",
    })
    store[ESKOM_COLLECTION].docs.append({
        "_id": ObjectId(), "status": "new", "reference": "ESKOM-PRIVATE-456",
        "meter": "METER-PRIVATE-123", "area": "Private Resident Address",
    })
    # Keep exercising the dormant implementation without exposing these routes
    # on the application shipped in this release.
    retained = FastAPI()
    retained.router.routes.extend(main.app.router.routes)
    retained.add_api_route("/api/pho/login", main.pho_login, methods=["POST"])
    retained.add_api_route("/api/pho/dashboard", main.pho_dashboard, methods=["GET"])
    with TestClient(retained) as client:
        yield client, store, private_person
    main.PHO_LOGIN_FAILURES.clear()


def login(client):
    response = client.post("/api/pho/login", json={"username": "PHO.Viewer", "password": PASSWORD})
    assert response.status_code == 200, response.text
    return {"Authorization": "Bearer " + response.json()["token"]}


def test_release_does_not_expose_pho_routes():
    # Route absence is checked against the release app without database startup.
    client = TestClient(main.app)
    token = main.make_role_token("pho_viewer", sub="pho.viewer", token_version=1)
    assert client.post("/api/pho/login", json={"username": "pho.viewer", "password": PASSWORD}).status_code == 404
    assert client.get("/api/pho/dashboard", headers={"Authorization": "Bearer " + token}).status_code == 404
    assert "/api/pho/login" not in main.app.openapi()["paths"]
    assert "/api/pho/dashboard" not in main.app.openapi()["paths"]


def test_password_hashes_are_salted_and_never_plaintext():
    first = staff_accounts.hash_password(PASSWORD)
    second = staff_accounts.hash_password(PASSWORD)
    assert first["password_salt"] != second["password_salt"]
    assert staff_accounts.verify_password(PASSWORD, first)
    assert not staff_accounts.verify_password("incorrect password value", first)
    assert PASSWORD not in repr(first)


def test_pho_login_returns_an_eight_hour_read_only_role(pho_app):
    client, _, _ = pho_app
    headers = login(client)
    payload = main.decode_bearer_token(headers["Authorization"], "Missing")
    assert payload["role"] == "pho_viewer"
    assert payload["sub"] == "pho.viewer"
    assert payload["token_version"] == 1
    assert payload["exp"] - int(datetime.now(timezone.utc).timestamp()) <= 8 * 60 * 60
    assert client.post("/api/pho/register", json={}).status_code == 404


def test_pho_dashboard_exposes_aggregate_constituency_data_only(pho_app):
    client, _, _ = pho_app
    headers = login(client)
    response = client.get("/api/pho/dashboard?preset=last_4_weeks", headers=headers)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["scope"]["constituency"] == main.CONSTITUENCY
    assert data["scope"]["service_totals"] == "lifetime"
    assert "not provincial totals" in data["scope"]["notice"].lower()
    assert data["service_issues"]["captured"] == 1
    assert data["service_issues"]["outstanding"] == 1
    assert data["eskom_escalations"] == {"total": 1, "new": 1, "actioned": 0, "outstanding": 1, "resolved": 0}
    assert "candidate_activity" not in data and "weekly_activity" not in data
    for private_value in ("Private Councillor Name", "Private Resident Address", "METER-PRIVATE-123", "ESKOM-PRIVATE-456"):
        assert private_value not in response.text


def test_pho_cannot_use_leadership_or_service_delivery_actions(pho_app):
    client, _, _ = pho_app
    headers = login(client)
    assert client.get("/api/leader/dashboard", headers=headers).status_code == 401
    assert client.get("/api/service-delivery/escalations", headers=headers).status_code == 401
    assert client.post("/api/pho/dashboard", headers=headers).status_code == 405


def test_disabling_or_rotating_account_revokes_existing_pho_token(pho_app):
    client, store, _ = pho_app
    headers = login(client)
    store["staff_accounts"].docs[0]["token_version"] = 2
    assert client.get("/api/pho/dashboard", headers=headers).status_code == 401
    new_headers = login(client)
    store["staff_accounts"].docs[0]["disabled"] = True
    assert client.get("/api/pho/dashboard", headers=new_headers).status_code == 401


def test_pho_login_is_rate_limited_after_five_failed_attempts(pho_app):
    client, _, _ = pho_app
    bad = {"username": "missing.viewer", "password": "this-is-a-long-invalid-password"}
    for _ in range(5):
        assert client.post("/api/pho/login", json=bad).status_code == 401
    assert client.post("/api/pho/login", json=bad).status_code == 429


def test_expired_pho_session_is_rejected(pho_app):
    client, _, _ = pho_app
    token = main.make_role_token("pho_viewer", sub="pho.viewer", token_version=1,
                                 exp=datetime.now(timezone.utc) - timedelta(minutes=1))
    assert client.get("/api/pho/dashboard", headers={"Authorization": f"Bearer {token}"}).status_code == 401

