
"""Authenticated access to the Eskom escalation register."""
import hashlib
from datetime import timedelta
from typing import Annotated
from uuid import UUID

from bson import ObjectId
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, StringConstraints
from pymongo.errors import DuplicateKeyError

import service_delivery as sd
from leadership_reporting import municipality_from_text, safe_normalize_actual_ward_value
from service_issues_api import register_issue_routes, sync_resolved_escalation
import service_issues as si
from inventory import router_for as inventory_router

LIST_FIELDS = ("area", "ward", "municipality", "status", "created_at", "owner_name")
OWNER_FIELDS = (*LIST_FIELDS, "eligible_at", "version")
DETAIL_FIELDS = (*LIST_FIELDS, "reported_at", "eligible_at", "reference", "meter", "description",
                 "updated_at", "updated_by", "version", "actioned_at", "resolved_at", "issue_id")


class PrivateRoute(APIRoute):
    def get_route_handler(self):
        handle = super().get_route_handler()

        async def route(request: Request):
            try:
                response = await handle(request)
            except RequestValidationError:
                response = JSONResponse({"detail": "Check the required fields and reporting details."}, status_code=422)
            except HTTPException as exc:
                response = JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)
            response.headers["Cache-Control"] = "no-store"
            response.headers["X-Content-Type-Options"] = "nosniff"
            return response

        return route


class Login(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    person_id: Annotated[str, StringConstraints(min_length=1, max_length=160)]


class Create(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    escalation: sd.EscalationInput


def not_found():
    return HTTPException(404, "Eskom escalation request not found.")


def object_id(value: str):
    if not ObjectId.is_valid(value):
        raise not_found()
    return ObjectId(value)


def serialize(doc, fields):
    return {"id": str(doc["_id"]), **{key: doc.get(key) for key in fields}}


def router_for(*, database, roster, require_admin, decode, issue, prepare_image, calendar_events):
    router = APIRouter(prefix="/api/service-delivery", route_class=PrivateRoute)

    def escalations():
        return database()[sd.COLLECTION]

    def token(role, **claims):
        return issue(role, exp=sd.now_utc() + timedelta(hours=8), scope="service_delivery", **claims)

    async def access(authorization: str | None = Header(None)):
        claims = decode(authorization, "Sign in to access Service Delivery.")
        # Kevin uses the same protected leadership session as the main dashboard.
        if claims.get("role") == "coordinator_leader" and not claims.get("scope"):
            return {"leader": True, "name": "Kevin"}
        if claims.get("scope") != "service_delivery":
            raise HTTPException(401, "Sign in to access Service Delivery.")
        if claims.get("role") == "service_councillor" and ObjectId.is_valid(claims.get("sub", "")):
            owner = ObjectId(claims["sub"])
            person = await roster().find_one({"_id": owner})
            if person and person.get("active") is not False:
                return {
                    "leader": False, "name": person["name"], "owner_id": owner, "slug": person["name_slug"],
                    "municipality": person.get("municipality") or municipality_from_text(person.get("ward")),
                    "ward": safe_normalize_actual_ward_value(person.get("actual_ward") or person.get("ward")),
                }
        raise HTTPException(401, "Your Service Delivery session has ended. Select your name again.")

    async def inventory_access(authorization: str | None = Header(None)):
        claims = decode(authorization, "Sign in to access inventory.")
        if claims.get("role") == "admin" and not claims.get("scope"):
            return {"coordinator": True, "leader": False, "name": "Coordinator"}
        actor = await access(authorization)
        if not actor["leader"]:
            raise HTTPException(403, "Inventory is managed by the coordinator.")
        return actor

    async def scoped(escalation_id, actor):
        query = {"_id": object_id(escalation_id)}
        if not actor["leader"]:
            query["owner_id"] = actor["owner_id"]
        doc = await escalations().find_one(query)
        if doc is None:
            raise not_found()
        return doc

    @router.post("/login")
    async def councillor_login(body: Login):
        # This deliberately follows the app roster-name selection model. It
        # scopes reports to the selected roster identity, but does not verify
        # that the person holding the device is that councillor.
        person = await roster().find_one({"name_slug": body.person_id})
        if not person or person.get("active") is False:
            raise HTTPException(401, "Select an active councillor from the roster.")
        return {"token": token("service_councillor", sub=str(person["_id"])), "name": person["name"]}

    async def linked_issue(doc):
        issue_id = doc.get("issue_id")
        if issue_id and ObjectId.is_valid(issue_id):
            return await database()[si.COLLECTION].find_one({"_id": ObjectId(issue_id), "owner_id": doc["owner_id"]})
        return None

    @router.get("/escalations")
    async def list_escalations(actor: dict = Depends(access)):
        query = {} if actor["leader"] else {"owner_id": actor["owner_id"]}
        fields = (*LIST_FIELDS, "issue_id", "reported_at") if actor["leader"] else LIST_FIELDS
        docs = [doc async for doc in escalations().find(query, dict.fromkeys((*fields, "issue_id", "owner_id"), 1)).sort("created_at", -1)]
        for doc in docs:
            linked = await linked_issue(doc)
            if linked and linked.get("resolved_at"):
                await sync_resolved_escalation(escalations(), linked)
                doc["status"] = "resolved"
        result = {"requests": [serialize(doc, fields) for doc in docs], "name": actor["name"]}
        if actor["leader"]:
            result["summary"] = sd.summarize(docs)
        return result

    @router.post("/escalations", status_code=201)
    async def create_escalation(body: Create, actor: dict = Depends(access)):
        if actor["leader"]:
            raise HTTPException(403, "Only councillors can submit Eskom escalation requests.")
        key = sd.request_key(actor["owner_id"], body.escalation.reference)
        request_id = ObjectId(hashlib.sha256(key.encode("utf-8")).hexdigest()[:24])
        previous = await escalations().find_one({"_id": request_id, "owner_id": actor["owner_id"]})
        if not previous:
            previous = await escalations().find_one({"owner_id": actor["owner_id"], "reference": body.escalation.reference})
        if previous:
            return serialize(previous, OWNER_FIELDS)
        now = sd.now_utc()
        try:
            fields = sd.escalation_fields(body.escalation, now)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc
        doc = {
            **fields, "_id": request_id, "owner_id": actor["owner_id"], "owner_slug": actor["slug"],
            "owner_name": actor["name"], "created_at": sd.iso(now), "status": "new", "version": 1,
            "updated_at": None, "updated_by": None,
        }
        try:
            await escalations().insert_one(doc)
        except DuplicateKeyError:
            doc = await scoped(str(request_id), actor)
        return serialize(doc, OWNER_FIELDS)

    @router.get("/escalations/{escalation_id}")
    async def get_escalation(escalation_id: str, actor: dict = Depends(access)):
        doc = await scoped(escalation_id, actor)
        linked = await linked_issue(doc)
        if linked and linked.get("resolved_at"):
            await sync_resolved_escalation(escalations(), linked)
            doc = await scoped(escalation_id, actor)
        return serialize(doc, DETAIL_FIELDS if actor["leader"] else OWNER_FIELDS)

    @router.patch("/escalations/{escalation_id}/status")
    async def update_status(escalation_id: str, body: sd.StatusInput, actor: dict = Depends(access)):
        if not actor["leader"]:
            raise HTTPException(403, "Leadership access is required to update the escalation status.")
        doc = await scoped(escalation_id, actor)
        linked = await linked_issue(doc)
        if linked and linked.get("resolved_at"):
            await sync_resolved_escalation(escalations(), linked)
            doc = await scoped(escalation_id, actor)
            if body.status != "resolved":
                raise HTTPException(409, "The original report has been resolved and cannot be reopened here.")
            return serialize(doc, DETAIL_FIELDS)
        if linked and body.status == "resolved":
            raise HTTPException(422, "Open the original report and confirm how the fault was resolved.")
        if body.version != doc["version"]:
            raise HTTPException(409, "This request changed. Reopen it before updating the status.")
        if body.status == doc["status"]:
            return serialize(doc, DETAIL_FIELDS)
        stamp = sd.iso(sd.now_utc())
        fields = {"status": body.status, "version": body.version + 1, "updated_at": stamp, "updated_by": actor["name"]}
        if body.status == "actioned":
            fields["actioned_at"] = stamp
        if body.status == "resolved":
            fields["resolved_at"] = stamp
        else:
            fields["resolved_at"] = None
        updated = await escalations().find_one_and_update(
            {"_id": doc["_id"], "version": body.version},
            {"$set": fields},
            return_document=True,
        )
        if updated is None:
            raise HTTPException(409, "This request changed. Reopen it before updating the status.")
        return serialize(updated, DETAIL_FIELDS)

    @router.get("/calendar")
    async def restricted_calendar(start: str, end: str, actor: dict = Depends(access)):
        if not actor["leader"]:
            raise HTTPException(403, "The constituency calendar is available to leadership and coordinators only.")
        return await calendar_events(start, end)

    register_issue_routes(router, database=database, access=access, prepare_image=prepare_image, escalations=escalations)
    router.include_router(inventory_router(database, roster, inventory_access, PrivateRoute))
    return router
