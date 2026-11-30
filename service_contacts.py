"""Internal work contacts; approval is enforced on the server."""
import re
from typing import Literal
from bson import ObjectId
from fastapi import Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
import service_delivery as sd

COLLECTION = "service_contact_directory"
AUTHORITIES = ("Amathole District Municipality", "Amahlathi Local Municipality",
               "Raymond Mhlaba Local Municipality", "Eskom")
FIELDS = ("authority", "municipality", "department", "official", "position",
          "phone", "whatsapp", "email", "instructions", "verified_at")


class Contact(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    authority: Literal["Amathole District Municipality", "Amahlathi Local Municipality",
                       "Raymond Mhlaba Local Municipality", "Eskom"]
    municipality: Literal["", "Amahlathi", "Raymond Mhlaba"] = ""
    department: str = Field(min_length=1, max_length=100)
    official: str = Field(default="", max_length=120)
    position: str = Field(default="", max_length=120)
    phone: str = Field(default="", max_length=32)
    whatsapp: str = Field(default="", max_length=32)
    email: str = Field(default="", max_length=160)
    instructions: str = Field(default="", max_length=500)
    verification: str = Field(default="", max_length=300)


class EditContact(Contact):
    version: int = Field(ge=1, strict=True)


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: int = Field(ge=1, strict=True)
    status: Literal["rejected", "inactive"]


def checked(body, approve):
    fields = body.model_dump(exclude={"version", "verification"})
    if not any(fields[k] for k in ("phone", "whatsapp", "email")):
        raise HTTPException(422, "Provide at least one work contact channel.")
    for k in ("phone", "whatsapp"):
        if fields[k]:
            value = re.sub(r"[ ()-]", "", fields[k])
            if not re.fullmatch(r"\+?[0-9]{7,15}", value):
                raise HTTPException(422, "Enter a valid telephone or WhatsApp number.")
            fields[k] = value
    if fields["email"] and not re.fullmatch(r"[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+", fields["email"]):
        raise HTTPException(422, "Enter a valid email address.")
    if fields["authority"] == "Amahlathi Local Municipality" and fields["municipality"] not in ("", "Amahlathi"):
        raise HTTPException(422, "Select the matching municipality.")
    if fields["authority"] == "Raymond Mhlaba Local Municipality" and fields["municipality"] not in ("", "Raymond Mhlaba"):
        raise HTTPException(422, "Select the matching municipality.")
    if approve and not body.verification:
        raise HTTPException(422, "Record how this work contact was confirmed and authorised for internal sharing.")
    return fields


def view(doc, leader=False):
    result = {"id": str(doc["_id"]), **{k: doc.get(k, "") for k in FIELDS}}
    if leader:
        result.update({k: doc.get(k) for k in ("version", "status", "verification", "created_by", "created_at")})
    return result


def register_contacts(router, *, database, access):
    def collection():
        return database()[COLLECTION]

    def lead(actor):
        if not actor["leader"]:
            raise HTTPException(403, "Leadership approval is required.")

    async def get(contact_id):
        doc = await collection().find_one({"_id": ObjectId(contact_id)}) if ObjectId.is_valid(contact_id) else None
        if not doc:
            raise HTTPException(404, "Contact not found.")
        return doc

    async def change(doc, version, fields):
        result = await collection().find_one_and_update(
            {"_id": doc["_id"], "version": version},
            {"$set": {**fields, "version": version + 1}}, return_document=True)
        if not result:
            raise HTTPException(409, "Contact changed. Reload before saving.")
        return result

    @router.get("/contact-directory")
    async def directory(actor=Depends(access)):
        query = {} if actor["leader"] else {"status": "approved"}
        docs = [view(doc, actor["leader"]) async for doc in collection().find(query).sort("created_at", -1)]
        return {"contacts": docs, "authorities": list(AUTHORITIES)}

    @router.post("/contact-directory", status_code=201)
    async def add_contact(body: Contact, actor=Depends(access)):
        approved = actor["leader"]
        fields = checked(body, approved)
        now = sd.iso(sd.now_utc())
        doc = {"_id": ObjectId(), **fields, "status": "approved" if approved else "pending",
               "version": 1, "created_at": now, "created_by": actor["name"],
               "verified_at": now if approved else None,
               "verification": body.verification if approved else ""}
        await collection().insert_one(doc)
        return view(doc, True) if approved else {"submitted": True}

    @router.put("/contact-directory/{contact_id}")
    async def approve_or_edit(contact_id: str, body: EditContact, actor=Depends(access)):
        lead(actor)
        doc = await get(contact_id)
        if doc["status"] not in ("pending", "approved"):
            raise HTTPException(409, "This contact is inactive. Add a new suggestion instead.")
        result = await change(doc, body.version, {**checked(body, True), "status": "approved",
            "verification": body.verification, "verified_at": sd.iso(sd.now_utc())})
        return view(result, True)

    @router.patch("/contact-directory/{contact_id}")
    async def remove(contact_id: str, body: Decision, actor=Depends(access)):
        lead(actor)
        doc = await get(contact_id)
        expected = "pending" if body.status == "rejected" else "approved"
        if doc["status"] != expected:
            raise HTTPException(409, "This contact has already changed.")
        return view(await change(doc, body.version, {"status": body.status}), True)
