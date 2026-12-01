
"""Owner-scoped issue journal with separate leadership verification."""
import hashlib
from datetime import datetime, timedelta

from bson import ObjectId
from fastapi import Depends, HTTPException, Response
from pymongo.errors import DuplicateKeyError

import service_delivery as sd
import service_issues as si
from service_contacts import register_contact_routes

LIST_FIELDS = ("service", "supply", "area", "municipality", "ward", "authority", "owner_name",
               "created_at", "reported_at", "verified_at", "resolved_at", "followup_at", "hazard",
               "eskom_check_after", "channel", "eskom_report_pending")
DETAIL_FIELDS = (*LIST_FIELDS, "description", "official", "reference", "no_reference",
                 "verified_by", "version", "history", "meter", "supplier_confirmed", "escalation_started")


async def sync_resolved_escalation(collection, issue):
    """Keep linked escalation status consistent with a confirmed resolution."""
    if not issue.get("resolved_at"):
        return
    for _ in range(4):
        linked = await collection.find_one({"issue_id": str(issue["_id"])})
        if not linked or linked.get("status") == "resolved":
            return
        history = issue.get("history", [])
        actor = next((event.get("actor") for event in reversed(history) if event.get("type") == "Issue resolved"), None)
        saved = await collection.find_one_and_update(
            {"_id": linked["_id"], "version": linked["version"]},
            {"$set": {"status": "resolved", "resolved_at": issue["resolved_at"],
                      "updated_at": issue["resolved_at"], "updated_by": actor or "Report resolution",
                      "version": linked["version"] + 1}},
            return_document=True,
        )
        if saved:
            return
    raise HTTPException(409, "Resolution recorded. Reopen the report to refresh the escalation status.")


def register_issue_routes(router, *, database, access, escalations):
    register_contact_routes(router, database=database, access=access)

    def collection():
        return database()[si.COLLECTION]

    def denied():
        return HTTPException(403, "Only the reporting councillor can make this change.")

    def not_found():
        return HTTPException(404, "Service delivery issue not found.")

    def summary(doc):
        result = {"id": str(doc["_id"]), **{key: doc.get(key) for key in LIST_FIELDS}}
        if doc.get("supply") == "eskom":
            result["eskom_missing"] = si.missing_eskom_details(doc)
        return result

    def detail(doc, actor):
        private = {"meter", "reference", "official", "description", "history"} if not actor["leader"] else set()
        result = {**summary(doc), **{key: doc.get(key) for key in DETAIL_FIELDS if key not in LIST_FIELDS and key not in private},
                "has_evidence": bool(doc.get("evidence"))}
        if not actor["leader"]:
            result.update(has_reference=bool(doc.get("reference")), has_meter=bool(doc.get("meter")))
            result["history"] = [{k: v for k, v in event.items() if k in {"at", "type", "actor", "scheduled_for"}}
                                 for event in doc.get("history", [])]
            if not doc.get("reported_at"):
                result["description"] = doc.get("description")
        return result

    async def scoped(issue_id, actor):
        if not ObjectId.is_valid(issue_id):
            raise not_found()
        query = {"_id": ObjectId(issue_id)}
        if not actor["leader"]:
            query["owner_id"] = actor["owner_id"]
        doc = await collection().find_one(query)
        if not doc or doc.get("removed_at"):
            raise not_found()
        return doc

    def checked(fn, *args):
        try:
            return fn(*args)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    def report_fields(issue, report, now, previous=None):
        was_pending = previous is not None and "eskom_report_pending" in previous and issue["supply"] == "eskom"
        if was_pending:
            reference = report.reference or previous.get("reference", "")
            report = report.model_copy(update={
                "reference": reference, "no_reference": not reference,
                "meter": report.meter or previous.get("meter", ""),
            })
        fields = checked(si.checked_report, issue, report, now)
        if was_pending:
            fields["eskom_report_pending"] = False
        hours = 0 if issue.get("hazard") else (72 if issue["supply"] == "eskom" else 24)
        return {**fields, "followup_at": sd.iso(report.reported_at + timedelta(hours=hours))}

    def history_event(actor, at, kind, note=""):
        return {"at": at, "actor": actor["name"], "type": kind, "note": note}

    async def update(doc, version, fields, actor, event=None, note="", extra_query=None):
        if doc["version"] != version:
            raise HTTPException(409, "This issue was updated. Reopen it before making changes.")
        if event:
            history = doc.get("history", [])
            if len(history) >= 500:
                raise HTTPException(409, "This issue has reached its history limit.")
            record = history_event(actor, sd.iso(sd.now_utc()), event, note)
            if fields.get("followup_at"):
                record["scheduled_for"] = fields["followup_at"]
            fields["history"] = [*history, record]
        result = await collection().find_one_and_update(
            {"_id": doc["_id"], "version": version, "removed_at": None, **(extra_query or {})},
            {"$set": {**fields, "version": version + 1}},
            return_document=True,
        )
        if not result:
            raise HTTPException(409, "This issue was updated. Reopen it before making changes.")
        return result

    @router.get("/contacts")
    async def contact_directory():
        return si.contacts()

    @router.get("/issues")
    async def list_issues(actor: dict = Depends(access)):
        query = {"removed_at": None}
        if not actor["leader"]:
            query["owner_id"] = actor["owner_id"]
        projection = dict.fromkeys((*LIST_FIELDS, *si.ESKOM_DETAILS), 1)
        docs = [doc async for doc in collection().find(query, projection).sort("created_at", -1)]
        return {"issues": [summary(doc) for doc in docs], "summary": si.summarize(docs), "name": actor["name"]}

    @router.post("/issues", status_code=201)
    async def create_issue(body: si.CreateIssue, actor: dict = Depends(access)):
        if actor["leader"]:
            raise denied()
        digest = hashlib.sha256(f"issue:{actor['owner_id']}:{body.request_id}".encode()).hexdigest()
        oid = ObjectId(digest[:24])
        existing = await collection().find_one({"_id": oid, "owner_id": actor["owner_id"]})
        if existing:
            if existing.get("removed_at"):
                raise HTTPException(409, "This record was removed. Start a new issue if needed.")
            return detail(existing, actor)
        now = sd.now_utc()
        stamp = sd.iso(now)
        doc = {
            **checked(si.checked_fields, body, actor), "_id": oid, "owner_id": actor["owner_id"],
            "owner_slug": actor["slug"], "owner_name": actor["name"], "version": 1, "created_at": stamp,
            "history": [history_event(actor, stamp, "Draft saved")],
        }
        if body.report:
            doc.update(report_fields(doc, body.report, now))
            event = "External report confirmed by councillor"
            doc["history"].append(history_event(actor, stamp, event))
        try:
            await collection().insert_one(doc)
        except DuplicateKeyError:
            doc = await scoped(str(oid), actor)
        return detail(doc, actor)

    @router.get("/issues/{issue_id}")
    async def get_issue(issue_id: str, actor: dict = Depends(access)):
        doc = await scoped(issue_id, actor)
        await sync_resolved_escalation(escalations(), doc)
        linked = await escalations().find_one({"issue_id": str(doc["_id"])}, {"status": 1})
        return {**detail(doc, actor), "escalation": {"id": str(linked["_id"]), "status": linked["status"]} if linked else None}

    @router.post("/issues/{issue_id}/remove")
    async def remove_issue(issue_id: str, body: si.RemoveIssue, actor: dict = Depends(access)):
        if actor["leader"]:
            raise denied()
        doc = await scoped(issue_id, actor)
        if doc.get("verified_at") or doc.get("escalation_started") or await escalations().find_one({"issue_id": issue_id}):
            raise HTTPException(409, "This issue has already been escalated or verified. Contact the constituency office to correct it.")
        await update(doc, body.version, {"removed_at": sd.iso(sd.now_utc()), "followup_at": None}, actor,
                     "Recorded by mistake", extra_query={"escalation_started": None, "verified_at": None})
        return {"removed": True}

    @router.put("/issues/{issue_id}")
    async def edit_draft(issue_id: str, body: si.EditIssue, actor: dict = Depends(access)):
        if actor["leader"]:
            raise denied()
        doc = await scoped(issue_id, actor)
        fields = checked(si.checked_fields, body, actor)
        if body.report:
            fields.update(report_fields(fields, body.report, sd.now_utc(), doc))
        if doc.get("reported_at"):
            if body.report and all(doc.get(key) == value for key, value in fields.items() if key != "followup_at"):
                return detail(doc, actor)
            raise HTTPException(409, "A confirmed report is preserved in the history. Add a follow-up to record a correction.")
        if doc.get("eskom_report_pending") and body.supply != "eskom":
            fields.update(eskom_report_pending=False, reference="", meter="", channel=None, no_reference=False)
        event = "Draft updated"
        if body.report:
            event = "External report confirmed by councillor"
        return detail(await update(doc, body.version, fields, actor, event), actor)

    @router.post("/issues/{issue_id}/confirm")
    async def confirm_report(issue_id: str, body: si.ConfirmReport, actor: dict = Depends(access)):
        if actor["leader"]:
            raise denied()
        doc = await scoped(issue_id, actor)
        fields = report_fields(doc, body, sd.now_utc(), doc)
        if doc.get("reported_at"):
            if all((doc.get(k) or "") == v if k == "meter" else doc.get(k) == v
                   for k, v in fields.items() if k != "followup_at"):
                return detail(doc, actor)
            raise HTTPException(409, "The original external report has already been confirmed.")
        return detail(await update(doc, body.version, fields, actor, "External report confirmed by councillor"), actor)

    @router.post("/issues/{issue_id}/eskom-details")
    async def complete_eskom(issue_id: str, body: si.CompleteEskom, actor: dict = Depends(access)):
        if actor["leader"]:
            raise denied()
        doc = await scoped(issue_id, actor)
        if doc["supply"] != "eskom" or not doc.get("reported_at") or doc.get("resolved_at"):
            raise HTTPException(409, "These details apply to a recorded, unresolved Eskom report.")
        fields = {key: getattr(body, key) for key in si.missing_eskom_details(doc)
                  if key in si.ESKOM_DETAILS and getattr(body, key)}
        if "municipality" in fields:
            if not sd.valid_eskom_municipality(fields["municipality"]):
                raise HTTPException(422, "Enter the name of the affected municipality.")
            fields["municipality"] = si.municipality_name(fields["municipality"])
        if "ward" in fields:
            fields["ward"] = si.safe_normalize_actual_ward_value(fields["ward"]) or fields["ward"]
        if "reference" in fields:
            fields["no_reference"] = False
        if not fields:
            return detail(doc, actor)
        return detail(await update(doc, body.version, fields, actor, "Eskom report details completed"), actor)

    @router.post("/issues/{issue_id}/verify")
    async def verify_report(issue_id: str, body: si.VerifyReport, actor: dict = Depends(access)):
        if not actor["leader"]:
            raise HTTPException(403, "Leadership access is required to verify an external report.")
        doc = await scoped(issue_id, actor)
        if not doc.get("reported_at") or doc.get("verified_at"):
            raise HTTPException(409, "Only a confirmed report that has not yet been verified can be verified.")
        fields = {"verified_at": sd.iso(sd.now_utc()), "verified_by": actor["name"]}
        return detail(await update(doc, body.version, fields, actor, "Independently verified", body.source), actor)

    @router.post("/issues/{issue_id}/follow-up")
    async def add_followup(issue_id: str, body: si.FollowUp, actor: dict = Depends(access)):
        if actor["leader"]:
            raise denied()
        doc = await scoped(issue_id, actor)
        if not doc.get("reported_at") or doc.get("resolved_at"):
            raise HTTPException(409, "Follow-ups apply to confirmed, unresolved issues.")
        if body.next_at is not None and body.next_at <= sd.now_utc():
            raise HTTPException(422, "Schedule the next follow-up in the future.")
        next_at = sd.iso(body.next_at or (sd.now_utc() + timedelta(hours=24)))
        event = "Follow-up scheduled or updated" if next_at else "Follow-up recorded"
        return detail(await update(doc, body.version, {"followup_at": next_at}, actor, event, body.note), actor)

    @router.post("/issues/{issue_id}/resolve")
    async def resolve_issue(issue_id: str, body: si.ResolveIssue, actor: dict = Depends(access)):
        doc = await scoped(issue_id, actor)
        return await resolve(doc, body.version, actor, body.note)

    async def resolve(doc, version, actor, note):
        if not doc.get("reported_at"):
            raise HTTPException(409, "Only a confirmed report can be marked resolved.")
        if doc.get("resolved_at"):
            await sync_resolved_escalation(escalations(), doc)
            return detail(doc, actor)
        fields = {"resolved_at": sd.iso(sd.now_utc()), "followup_at": None}
        saved = await update(doc, version, fields, actor, "Issue resolved", note)
        await sync_resolved_escalation(escalations(), saved)
        return detail(saved, actor)

    @router.post("/issues/{issue_id}/eskom-check")
    async def check_eskom(issue_id: str, body: si.EskomCheck, actor: dict = Depends(access)):
        if actor["leader"]:
            raise denied()
        doc = await scoped(issue_id, actor)
        now = sd.now_utc()
        reported = doc.get("reported_at")
        if (doc["supply"] != "eskom" or doc.get("hazard") or doc.get("channel") != "whatsapp"
                or not reported or now < sd.eligibility_time(datetime.fromisoformat(reported))):
            raise HTTPException(422, "The Eskom restoration check is available 72 hours after the original WhatsApp report.")
        if body.response == "restored":
            return await resolve(doc, body.version, actor, "Councillor confirmed electricity was restored.")
        if doc.get("resolved_at"):
            raise HTTPException(409, "The issue has already been resolved.")
        if doc.get("eskom_check_after") and now < datetime.fromisoformat(doc["eskom_check_after"]):
            raise HTTPException(409, "The next restoration check is already scheduled.")
        next_check = sd.iso(now + timedelta(hours=24))
        fields = {"eskom_check_after": next_check, "followup_at": next_check}
        return detail(await update(doc, body.version, fields, actor, "Restoration check scheduled"), actor)

    @router.get("/issues/{issue_id}/evidence")
    async def evidence(issue_id: str, actor: dict = Depends(access)):
        doc = await scoped(issue_id, actor)
        if not actor["leader"]:
            raise HTTPException(403, "Leadership access is required to download evidence.")
        file = doc.get("evidence")
        if not file:
            raise HTTPException(404, "No evidence image is attached.")
        return Response(file["data"], media_type=file["mime"], headers={
            "Content-Disposition": f'attachment; filename="{file["filename"]}"',
        })

    @router.post("/issues/{issue_id}/escalate", status_code=201)
    async def request_escalation(issue_id: str, body: si.RequestEscalation, actor: dict = Depends(access)):
        if actor["leader"]:
            raise denied()
        doc = await scoped(issue_id, actor)
        issue_id = str(doc["_id"])
        existing = await escalations().find_one({"issue_id": issue_id})
        if existing:
            return {"id": str(existing["_id"]), "status": existing["status"]}
        if (doc["supply"] != "eskom" or doc.get("resolved_at") or doc["hazard"]
                or not doc.get("reported_at") or doc.get("channel") != "whatsapp"):
            raise HTTPException(422, "Only an unresolved Eskom fault originally reported on WhatsApp can enter the standard escalation queue.")
        recorded = {key: doc.get(key) or getattr(body, key) for key in ("ward", "municipality", "reference")}
        if not (doc.get("area") and doc.get("description")):
            raise HTTPException(422, "Add the affected area and fault description before requesting Kevin’s review.")
        if not all(recorded.values()):
            raise HTTPException(422, "The Eskom reference, area, ward, municipality and fault description are required.")
        now = sd.now_utc()
        if not (doc.get("meter") or body.meter):
            raise HTTPException(422, "An Eskom meter number is required.")
        escalation = sd.EscalationInput(
            **{key: doc[key] for key in ("reported_at", "area", "description")}, **recorded,
            meter=doc.get("meter") or body.meter, whatsapp_confirmed=True, unresolved=True, immediate_hazard=False,
        )
        fields = checked(sd.escalation_fields, escalation, now)
        # Same canonical key across direct and issue-linked submissions. Legacy
        # requests with a matching owner/reference are also reused.
        key = sd.request_key(actor["owner_id"], escalation.reference)
        oid = ObjectId(hashlib.sha256(key.encode()).hexdigest()[:24])
        row = {**fields, "_id": oid, "issue_id": issue_id, "owner_id": actor["owner_id"],
               "owner_name": actor["name"], "owner_slug": actor["slug"], "created_at": sd.iso(now),
               "status": "new", "version": 1, "updated_at": None, "updated_by": None}
        duplicate = await escalations().find_one({"owner_id": actor["owner_id"], "reference": escalation.reference})
        if duplicate and duplicate.get("issue_id") and duplicate["issue_id"] != issue_id:
            raise HTTPException(409, "This Eskom reference is already linked to another service report.")
        # Atomically prevent removal racing a validated escalation submission.
        claim = await collection().update_one({"_id": doc["_id"], "version": doc["version"], "removed_at": None},
                                              {"$set": {"escalation_started": True}})
        if not claim.matched_count:
            raise HTTPException(409, "This issue was updated. Reopen it before requesting review.")
        if not duplicate:
            try:
                await escalations().insert_one(row)
            except DuplicateKeyError:
                duplicate = await escalations().find_one({"_id": oid})
        if duplicate:
            if not duplicate.get("issue_id"):
                duplicate = await escalations().find_one_and_update(
                    {"_id": duplicate["_id"], "issue_id": {"$exists": False}},
                    {"$set": {"issue_id": issue_id}}, return_document=True,
                ) or await escalations().find_one({"_id": duplicate["_id"]})
            if duplicate.get("issue_id") != issue_id:
                raise HTTPException(409, "This Eskom reference is already linked to another service report.")
            row = duplicate
        latest = await scoped(issue_id, actor)
        await sync_resolved_escalation(escalations(), latest)
        if latest.get("resolved_at"):
            raise HTTPException(409, "The issue has already been resolved.")
        return {"id": str(row["_id"]), "status": row["status"]}
