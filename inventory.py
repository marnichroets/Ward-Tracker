"""Small equipment register. One revision protects cross-holder transfers."""
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import DuplicateKeyError

from leadership_reporting import append_rows, safe_cell_text
from openpyxl import Workbook
from io import BytesIO
from inventory_pdf import inventory_pdf

CATEGORIES = ("Gazebos", "Tables", "Tablecloths", "Feather banners", "Pull-up banners",
              "X-banners", "Branded banners", "Flags and mini-flag strings", "Branded umbrellas",
              "Clipboards", "Loudhailers", "Projectors", "Screens", "Speakers and sound equipment", "Other equipment")


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Item(Input):
    category: str
    quantity: int = Field(ge=0, le=10000, strict=True)
    description: str = Field(default="", max_length=160)
    branding: str = Field(default="", max_length=80)
    accessories: str = Field(default="", max_length=160)
    condition: Literal["usable", "damaged", "unusable", "unverified"] = "unverified"


class Confirmation(Input):
    version: int
    items: list[Item] = Field(max_length=70)
    request_2027: str = Field(default="", max_length=500)


class Transfer(Input):
    version: int
    source: str = Field(default="", max_length=120)
    destination: str = Field(min_length=1, max_length=120)
    item: Item


class HolderChange(Input):
    version: int
    name: str = Field(default="", max_length=120)


def key(item):
    return tuple(item[k] for k in ("category", "description", "branding", "accessories", "condition"))


def checked(items):
    rows = [item.model_dump() for item in items if item.quantity]
    if any(row["category"] not in CATEGORIES for row in rows):
        raise HTTPException(422, "Choose an equipment category from the register.")
    if len({key(row) for row in rows}) != len(rows):
        raise HTTPException(422, "Combine matching equipment in a single row.")
    return rows


def summary(holders):
    totals = {}
    for holder in holders:
        for item in holder["items"]:
            label = item["category"]
            totals[label] = totals.get(label, 0) + item["quantity"]
    return {"total": sum(totals.values()), "categories": totals,
            "unconfirmed": sum(not h.get("confirmed_at") for h in holders),
            "damaged": sum(i["quantity"] for h in holders for i in h["items"] if i["condition"] in ("damaged", "unusable")),
            "requests": sum(bool(h.get("request_2027")) for h in holders)}


def router_for(database, roster, access, route_class):
    router = APIRouter(route_class=route_class)

    def collection():
        return database()["inventory_register"]

    async def state():
        return await collection().find_one({"_id": "register"}) or {"_id": "register", "version": 0, "holders": {}}

    async def known(doc):
        holders = dict(doc["holders"])
        async for person in roster().find({}):
            if person.get("active") is not False:
                holders.setdefault(str(person["_id"]), empty(person["name"]))
        return holders

    def empty(name):
        return {"name": name, "items": [], "request_2027": "", "confirmed_at": None, "history": []}

    def record(holder, action, actor, **fields):
        at = datetime.now(timezone.utc).isoformat()
        return {**holder, **fields, "history": [*holder["history"][-29:], {"at": at, "action": action, "actor": actor}]}

    async def save(doc, version, holders):
        if doc["version"] != version:
            raise HTTPException(409, "Inventory changed. Refresh before saving.")
        if not version:
            try:
                await collection().insert_one({"_id": "register", "version": 1, "holders": holders})
                return
            except DuplicateKeyError:
                pass
        else:
            result = await collection().find_one_and_update({"_id": "register", "version": version},
                {"$set": {"version": version + 1, "holders": holders}})
            if result:
                return
        raise HTTPException(409, "Inventory changed. Refresh before saving.")

    def view(actor):
        if not (actor.get("leader") or actor.get("coordinator")):
            raise HTTPException(403, "Coordinator or leadership access required.")

    def edit(actor):
        if not actor.get("coordinator"):
            raise HTTPException(403, "Only the coordinator can edit inventory.")

    @router.get("/inventory")
    async def get_inventory(actor=Depends(access)):
        view(actor)
        doc = await state()
        holders = [{"id": k, **v} for k, v in (await known(doc)).items()]
        return {"version": doc["version"], "holders": holders, "summary": summary(holders), "categories": CATEGORIES}

    @router.put("/inventory/mine")
    async def confirm(body: Confirmation, actor=Depends(access)):
        raise HTTPException(403, "Inventory is managed by the coordinator.")

    @router.put("/inventory/holders/{holder_id}")
    async def update_holder(holder_id: str, body: Confirmation, actor=Depends(access)):
        edit(actor)
        doc = await state()
        holders = await known(doc)
        if holder_id not in holders:
            raise HTTPException(404, "Equipment holder not found.")
        doc["holders"][holder_id] = record(holders[holder_id], "Inventory recorded by coordinator", actor["name"],
            items=checked(body.items), request_2027=body.request_2027,
            confirmed_at=datetime.now(timezone.utc).isoformat())
        await save(doc, body.version, doc["holders"])
        return doc["holders"][holder_id]

    @router.post("/inventory/transfer")
    async def transfer(body: Transfer, actor=Depends(access)):
        edit(actor)
        doc = await state()
        if doc["version"] != body.version:
            raise HTTPException(409, "Inventory changed. Refresh before saving.")
        known_holders = await known(doc)
        if body.source == body.destination or body.destination not in known_holders or (body.source and body.source not in known_holders):
            raise HTTPException(422, "Choose distinct registered equipment holders.")
        rows = checked([body.item])
        if not rows:
            raise HTTPException(422, "Enter a positive quantity.")
        item = rows[0]
        for holder_id, delta, label in ((body.source, -item["quantity"], "Transferred out"),
                                        (body.destination, item["quantity"], "Received equipment")):
            if not holder_id:
                continue
            holder = known_holders[holder_id]
            stock = {key(row): dict(row) for row in holder["items"]}
            row = stock.get(key(item), {**item, "quantity": 0})
            row["quantity"] += delta
            if not 0 <= row["quantity"] <= 10000:
                raise HTTPException(422, "Quantity exceeds the available or supported stock.")
            stock[key(item)] = row
            doc["holders"][holder_id] = record(holder, label, actor["name"],
                items=[row for row in stock.values() if row["quantity"]], confirmed_at=None)
        await save(doc, body.version, doc["holders"])
        return {"saved": True}

    @router.post("/inventory/holders")
    async def add_holder(body: HolderChange, actor=Depends(access)):
        from uuid import uuid4
        edit(actor)
        if not body.name:
            raise HTTPException(422, "Enter the equipment holder's name.")
        doc = await state()
        holders = await known(doc)
        if any(h["name"].casefold() == body.name.casefold() for h in holders.values()):
            raise HTTPException(409, "An equipment holder already uses that name.")
        doc["holders"]["external-" + uuid4().hex] = empty(body.name)
        await save(doc, body.version, doc["holders"])
        return {"saved": True}

    @router.post("/inventory/holders/{holder_id}/request")
    async def request_confirmation(holder_id: str, body: HolderChange, actor=Depends(access)):
        edit(actor)
        doc = await state()
        holders = await known(doc)
        if holder_id not in holders:
            raise HTTPException(404, "Equipment holder not found.")
        doc["holders"][holder_id] = record(holders[holder_id], "Confirmation requested", actor["name"], confirmed_at=None)
        await save(doc, body.version, doc["holders"])
        return {"saved": True}

    @router.get("/inventory.xlsx")
    async def export(actor=Depends(access)):
        view(actor)
        holders = list((await known(await state())).values())
        workbook = Workbook()
        overview = workbook.active
        overview.title = "Category totals"
        append_rows(overview, ["Equipment", "Quantity"], [[k, v] for k,v in sorted(summary(holders)["categories"].items())])
        sheet = workbook.create_sheet("Equipment")
        append_rows(sheet, ["Holder", "Category", "Quantity", "Condition", "Description", "Branding", "Accessories"],
                    [[safe_cell_text(h["name"]), i["category"], i["quantity"], i["condition"],
                      *[safe_cell_text(i[k]) for k in ("description", "branding", "accessories")]]
                     for h in holders for i in h["items"]])
        sheet = workbook.create_sheet("Confirmations")
        append_rows(sheet, ["Holder", "Confirmed at", "2027 request"],
                    [[safe_cell_text(h["name"]), h["confirmed_at"] or "Unconfirmed", safe_cell_text(h["request_2027"])] for h in holders])
        output = BytesIO()
        workbook.save(output)
        return Response(output.getvalue(), media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                        headers={"Content-Disposition": "attachment; filename=inventory.xlsx", "Cache-Control": "no-store"})

    @router.get("/inventory.pdf")
    async def export_pdf(actor=Depends(access)):
        view(actor)
        holders = list((await known(await state())).values())
        return Response(inventory_pdf(holders, summary(holders)), media_type="application/pdf",
                        headers={"Content-Disposition": "attachment; filename=inventory.pdf", "Cache-Control": "no-store"})

    return router
