"""Constituency service contacts. Private directory, explicit approval, no fault submission."""
import re
from typing import Annotated, Literal
from uuid import UUID

from bson import ObjectId
from fastapi import Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator
from pymongo.errors import DuplicateKeyError

import service_delivery as sd

COLLECTION = "service_delivery_contact_directory"
Short = Annotated[str, StringConstraints(max_length=160)]
Required = Annotated[str, StringConstraints(min_length=1, max_length=160)]
Phone = Annotated[str, StringConstraints(max_length=32)]
Version = Annotated[int, Field(ge=1, strict=True)]
FIELDS = ("authority", "municipality", "department", "name", "position", "channel_type",
          "telephone", "whatsapp", "email", "instructions")


class ContactInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    authority: Required
    municipality: Literal["", "Amahlathi", "Raymond Mhlaba"] = ""
    department: Literal["water", "electricity", "general"]
    name: Short = ""
    position: Short = ""
    channel_type: Literal["department", "switchboard", "official"] = "department"
    telephone: Phone = ""
    whatsapp: Phone = ""
    email: Short = ""
    instructions: Annotated[str, StringConstraints(max_length=800)] = ""
    request_id: UUID

    @model_validator(mode="after")
    def validate_channels(self):
        for key in ("telephone", "whatsapp"):
            value = getattr(self, key)
            if not value:
                continue
            if not re.fullmatch(r"[+0-9 ()-]+", value):
                raise ValueError("Use a valid telephone or WhatsApp number.")
            digits = re.sub(r"\D", "", value)
            if len(digits) == 10 and digits.startswith("0"):
                digits = "27" + digits[1:]
            elif len(digits) != 11 or not digits.startswith("27"):
                raise ValueError("Enter a South African number, starting with 0 or +27.")
            setattr(self, key, "+" + digits)
        if self.email and not re.fullmatch(r"[A-Za-z0-9.!#$%&'*+/=?^_{}|~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", self.email):
            raise ValueError("Enter a valid email address.")
        if not (self.telephone or self.whatsapp or self.email):
            raise ValueError("Supply at least one contact method.")
        return self


class ReviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    version: Version
    decision: Literal["approved", "rejected", "inactive"]
    source: Required


def register_contact_routes(router, *, database, access):
    def collection():
        return database()[COLLECTION]

    def public_fields(doc):
        return {"id": str(doc["_id"]), **{key: doc.get(key, "") for key in FIELDS},
                "status": doc["status"], "verified_at": doc.get("verified_at")}

    def full_fields(doc):
        return {**public_fields(doc), "version": doc["version"],
                "suggested_by": doc["suggested_by"], "created_at": doc["created_at"],
                "reviewed_by": doc.get("reviewed_by"), "review_source": doc.get("review_source")}

    @router.get("/directory")
    async def directory(actor: dict = Depends(access)):
        # Only authenticated users see the internal office contact directory.
        query = {} if actor["leader"] else {"status": "approved"}
        rows = [row async for row in collection().find(query).sort("created_at", -1)]
        return {"contacts": [full_fields(row) if actor["leader"] else public_fields(row) for row in rows]}

    @router.post("/directory", status_code=201)
    async def suggest(body: ContactInput, actor: dict = Depends(access)):
        import hashlib
        owner = "leadership" if actor["leader"] else str(actor["owner_id"])
        oid = ObjectId(hashlib.sha256(f"contact:{owner}:{body.request_id}".encode()).hexdigest()[:24])
        existing = await collection().find_one({"_id": oid})
        if existing:
            return {"id": str(oid), "status": existing["status"]}
        doc = {**body.model_dump(include=set(FIELDS)), "_id": oid,
               "status": "pending", "version": 1, "suggested_by": actor["name"],
               "created_at": sd.iso(sd.now_utc())}
        try:
            await collection().insert_one(doc)
        except DuplicateKeyError:
            doc = await collection().find_one({"_id": oid})
        return {"id": str(oid), "status": doc["status"]}

    @router.patch("/directory/{contact_id}")
    async def review(contact_id: str, body: ReviewInput, actor: dict = Depends(access)):
        if not actor["leader"]:
            raise HTTPException(403, "Only leadership can approve or deactivate contacts.")
        if not ObjectId.is_valid(contact_id):
            raise HTTPException(404, "Contact not found.")
        doc = await collection().find_one({"_id": ObjectId(contact_id)})
        if not doc:
            raise HTTPException(404, "Contact not found.")
        if doc["version"] != body.version:
            raise HTTPException(409, "Contact changed. Refresh the directory.")
        allowed = {"pending": {"approved", "rejected"}, "approved": {"inactive"}}
        if body.decision not in allowed.get(doc["status"], set()):
            raise HTTPException(409, "This contact cannot make that status change.")
        fields = {"status": body.decision, "version": body.version + 1,
                  "reviewed_by": actor["name"], "review_source": body.source,
                  "reviewed_at": sd.iso(sd.now_utc())}
        if body.decision == "approved":
            fields["verified_at"] = fields["reviewed_at"]
        result = await collection().find_one_and_update(
            {"_id": doc["_id"], "version": body.version}, {"$set": fields},
            return_document=True)
        if not result:
            raise HTTPException(409, "Contact changed. Refresh the directory.")
        return full_fields(result)
