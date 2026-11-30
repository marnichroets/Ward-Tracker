"""Run the real Ward Tracker app locally against SYNTHETIC data.

    python devtools/local_server.py            # http://127.0.0.1:8765

What this is: the unmodified FastAPI app from main.py plus the unmodified
frontend/, wired to an in-memory store seeded by devtools/synthetic_data.py.
It exists so the app can be developed, tested and screenshotted without
touching production.

Isolation guarantees (each one independent of the others):
  1. MONGO_URI is forcibly overridden to an unroutable local address before
     main.py is imported, so even a missed code path cannot reach a real DB.
  2. Every collection main.py uses (and its `db`/GridFS handles) is replaced
     with an in-memory store before the server starts.
  3. The served page gets API_BASE = this local origin, and every response
     carries a Content-Security-Policy with connect-src 'self', so the
     browser itself refuses any request to the production API.
  4. Binds to 127.0.0.1 only — never reachable from other machines.
Local sign-in PINs (synthetic environment only): coordinator 1111, leader 2222.
"""
import os
import hashlib
import secrets
import sys
from datetime import timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
HOST, PORT = "127.0.0.1", int(os.environ.get("WARD_TRACKER_LOCAL_PORT", "8765"))
ORIGIN = f"http://{HOST}:{PORT}"
ADMIN_PIN, LEADER_PIN = "1111", "2222"
SERVICE_COUNCILLOR_CODE = "local-councillor-service-demo"
SERVICE_LEADER_CODE = "local-kevin-service-demo"
SERVICE_PROVISIONER_CODE = "local-provisioner-service-demo"

# (1) Override — never setdefault — so a real MONGO_URI/PIN in the shell
# environment can never be picked up by this process.
os.environ["MONGO_URI"] = "mongodb://127.0.0.1:1/?serverSelectionTimeoutMS=200"
os.environ["DB_NAME"] = "ward_tracker_local_synthetic"
os.environ["ADMIN_PIN"] = ADMIN_PIN
os.environ["COORDINATOR_LEADER_PIN"] = LEADER_PIN
os.environ["JWT_SECRET"] = secrets.token_hex(32)
os.environ["SERVICE_DELIVERY_LEADER_CODE_SHA256"] = hashlib.sha256(SERVICE_LEADER_CODE.encode()).hexdigest()
os.environ["SERVICE_DELIVERY_PROVISIONER_CODE_SHA256"] = hashlib.sha256(SERVICE_PROVISIONER_CODE.encode()).hexdigest()
os.environ["FRONTEND_ORIGIN"] = ORIGIN
for leaked in ("LEADER_PIN", "LEADER_PIN_HASH", "COORDINATOR_LEADER_PIN_HASH"):
    os.environ.pop(leaked, None)

sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "devtools"))

import main  # noqa: E402
from fastapi.responses import HTMLResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from memory_db import MemoryCollection, MemoryDatabase, NoPhotoBucket  # noqa: E402
import synthetic_data  # noqa: E402
import service_delivery as service  # noqa: E402
import service_issues  # noqa: E402
import operations_calendar  # noqa: E402
from week_dates import SAST  # noqa: E402

LOCAL_CONFIG = (
    '<script>window.WARD_TRACKER_CONFIG = {apiBase: "", environment: "local-synthetic", '
    f'environmentLabel: "Local development · synthetic data, not real activity · PINs {ADMIN_PIN} / {LEADER_PIN}"}};</script>\n'
)
CSP = (
    "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; "
    "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; "
    "frame-src 'self' blob:; frame-ancestors 'none'"
)


def install_memory_store():
    data = synthetic_data.generate()
    main.db = MemoryDatabase()
    main.client = None
    main.entries_col = MemoryCollection(data["entries"])
    main.roster_col = MemoryCollection(data["roster"])
    main.people_col = MemoryCollection()  # synthetic only; never real directory data
    main.campaigns_col = MemoryCollection(data["campaigns"])
    main.activity_audit_col = MemoryCollection()
    main.evidence_bucket = NoPhotoBucket()
    install_eskom_escalations(main.roster_col.docs)
    install_operational_demo(main.roster_col.docs)
    install_inventory_demo(main.roster_col.docs)
    install_contact_demo()
    return data


def install_contact_demo():
    from bson import ObjectId
    now = service.iso(service.now_utc())
    main.db["service_contact_directory"].docs.append({
        "_id": ObjectId(), "authority": "Amathole District Municipality", "municipality": "",
        "department": "Demo water services", "official": "Synthetic duty officer", "position": "Example work contact",
        "phone": "", "whatsapp": "", "email": "water@example.invalid",
        "instructions": "Demonstration only. This is not a real reporting address.",
        "status": "approved", "version": 1, "created_at": now, "created_by": "Demo leadership",
        "verified_at": now, "verification": "Synthetic fixture, not independently verified"})


def install_inventory_demo(roster):
    """Only generated quantities; never the November real equipment audit."""
    from inventory import CATEGORIES
    holders = {}
    now = service.iso(service.now_utc())
    for index, person in enumerate(roster[:12]):
        items = [{"category": CATEGORIES[(index+j)%len(CATEGORIES)], "quantity": 1+(index+j)%4,
                  "description": "Synthetic demonstration equipment", "branding": "", "accessories": "",
                  "condition": "damaged" if index%5==0 and j==0 else "usable"} for j in range(3)]
        holders[str(person["_id"])] = {"name": person["name"], "items": items,
            "request_2027": "Additional tablecloths (demo)" if index%3==0 else "",
            "confirmed_at": now if index%4 else None, "history": []}
    main.db["inventory_register"].docs.append({"_id": "register", "version": 1, "holders": holders})


def install_eskom_escalations(roster):
    from bson import ObjectId

    councillor = next(p for p in roster if p["name_slug"] == "ayanda-zondi")
    main.db["service_councillor_credentials"].docs.append({
        "_id": councillor["_id"], "version": "local-v1",
        "digest": hashlib.sha256(SERVICE_COUNCILLOR_CODE.encode()).hexdigest(),
    })
    now = service.now_utc()
    examples = [
        ("Hillview Extension", 1, "new"),
        ("Cedar Park", 2, "new"),
        ("West Ridge", 3, "actioned"),
        ("Station Quarter", 4, "resolved"),
        ("Palm Grove", 6, "actioned"),
        ("Willow Crossing", 8, "resolved"),
        ("Oakview", 11, "resolved"),
        ("Springvale", 14, "new"),
    ]
    for i, (area, age, status) in enumerate(examples):
        created = now - timedelta(days=age)
        original = created - timedelta(days=4)
        person = councillor if i < 3 else roster[i]
        row = service.EscalationInput(
            reported_at=original, reference=f"DEMO-REF-{i + 100}", meter=f"90000000{i + 100}",
            area=area, ward=f"Ward {3 + i}", municipality="Amahlathi" if i % 2 == 0 else "Raymond Mhlaba",
            description="Supply is still interrupted at the community hall and neighbouring properties on Example Road.",
            whatsapp_confirmed=True, unresolved=True, immediate_hazard=False,
        )
        main.db[service.COLLECTION].docs.append({
            **service.escalation_fields(row, created), "_id": ObjectId(),
            "owner_id": person["_id"], "owner_slug": person["name_slug"], "owner_name": person["name"],
            "created_at": service.iso(created), "status": status, "version": 1,
            "updated_at": service.iso(created + timedelta(hours=4)) if status != "new" else None,
            "updated_by": "Kevin" if status != "new" else None,
            "actioned_at": service.iso(created + timedelta(hours=4)) if status != "new" else None,
            "resolved_at": service.iso(created + timedelta(hours=10)) if status == "resolved" else None,
        })


def install_operational_demo(roster):
    from bson import ObjectId

    now = service.now_utc()
    councillor = next(person for person in roster if person["name_slug"] == "ayanda-zondi")
    choices = [
        ("Cedar Park", "water", "bulk", 0, None, False, None, None),
        ("Willow Crossing", "electricity", "municipal", 2, 0, False, None, 1),
        ("Palm Grove", "water", "reticulation", 4, 3, True, None, 2),
        ("Hillview Extension", "electricity", "eskom", 5, 5, True, None, None),
        ("Oakview", "water", "bulk", 2, 1, False, 0, None),
    ]
    for i, (area, kind, supply, age, reported, verified, resolved, followup) in enumerate(choices):
        person = councillor if i < 2 else roster[i]
        created = now - timedelta(days=age, hours=1)
        municipality = "Amahlathi" if i % 2 == 0 else "Raymond Mhlaba"
        actor = {"name": person["name"], "municipality": municipality}
        issue = {
            **service_issues.checked_fields(service_issues.IssueFields(
                service=kind, supply=supply, area=area, municipality=municipality, ward=f"Ward {3 + i}",
                description=f"{kind.title()} supply is interrupted near the synthetic community hall.",
                authority="Synthetic water services office" if supply == "reticulation" else "",
            ), actor),
            "_id": ObjectId(), "owner_id": person["_id"], "owner_name": person["name"],
            "owner_slug": person["name_slug"], "created_at": service.iso(created), "version": 1,
            "history": [{"at": service.iso(created), "actor": person["name"], "type": "Draft saved", "note": ""}],
        }
        if reported is not None:
            reported_at = service.iso(now - timedelta(days=reported, minutes=30))
            issue.update(reported_at=reported_at, channel="whatsapp" if supply == "eskom" else "phone",
                         official="", reference=f"DEMO-ISSUE-{i}" if supply == "eskom" else "",
                         no_reference=supply != "eskom")
            issue["history"].append({"at": reported_at, "actor": person["name"], "type": "External report confirmed by councillor", "note": ""})
        if verified:
            issue.update(verified_at=service.iso(now - timedelta(days=reported - 1)), verified_by="Kevin")
            issue["history"].append({"at": issue["verified_at"], "actor": "Kevin", "type": "Independently verified",
                                     "note": "Synthetic provider acknowledgement checked."})
        if resolved is not None:
            issue["resolved_at"] = service.iso(now - timedelta(days=resolved))
            issue["history"].append({"at": issue["resolved_at"], "actor": person["name"], "type": "Issue resolved",
                                     "note": "Supply restored in the synthetic demonstration."})
        if followup is not None:
            issue["followup_at"] = service.iso(now + timedelta(days=followup, hours=2))
        main.db[service_issues.COLLECTION].docs.append(issue)
    today = now.astimezone(SAST).date()
    for title, days, status in [("Constituency operations meeting", 0, "planned"),
                                ("Weekly councillor briefing", 2, "planned"),
                                ("Service delivery review", -3, "completed")]:
        main.db[operations_calendar.MEETINGS].docs.append({
            "_id": ObjectId(), "version": 1, "title": title, "day": (today + timedelta(days=days)).isoformat(),
            "time": "13:00", "venue": "Synthetic constituency office", "municipality": "", "status": status,
        })


def serve_index():
    html = (FRONTEND / "index.html").read_text(encoding="utf-8")
    marker = '<script src="./week-dates.js"></script>'
    if marker not in html:
        raise RuntimeError("index.html changed: cannot inject local config safely; refusing to serve")
    return html.replace(marker, LOCAL_CONFIG + marker, 1)


def build_app():
    app = main.app

    @app.middleware("http")
    async def local_csp(request, call_next):
        response = await call_next(request)
        response.headers["Content-Security-Policy"] = CSP
        response.headers["X-Ward-Tracker-Environment"] = "local-synthetic"
        return response

    @app.get("/", include_in_schema=False)
    @app.get("/index.html", include_in_schema=False)
    async def index():
        return HTMLResponse(serve_index(), headers={"Cache-Control": "no-store"})

    app.mount("/", StaticFiles(directory=str(FRONTEND)), name="frontend")
    return app


if __name__ == "__main__":
    import uvicorn

    data = install_memory_store()
    print(f"Synthetic data: {len(data['roster'])} candidates, {len(data['entries'])} activities, "
          f"{len(data['campaigns'])} campaigns")
    print(f"Ward Tracker (LOCAL, SYNTHETIC DATA) on {ORIGIN}  —  coordinator PIN {ADMIN_PIN}, leader PIN {LEADER_PIN}")
    uvicorn.run(build_app(), host=HOST, port=PORT, log_level="warning")
