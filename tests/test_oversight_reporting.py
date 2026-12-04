from datetime import date
from io import BytesIO
from pypdf import PdfReader
from oversight_reporting import oversight_rows, pdf_bytes

def test_oversight_register_preserves_reason_and_explicit_status():
    start, end = date(2026,11,30), date(2026,12,6)
    roster = [{"name":"Synthetic councillor","name_slug":"synthetic","ward":"Ward 4","municipality":"Amahlathi","actual_ward":"Ward 4"}]
    base = {"person_id":"synthetic","name":"Synthetic councillor","ward":"Ward 4","activity_date":"2026-12-03","type":"Oversight","venue":"Fictional clinic","start_time":"10:00","notes":"Check supplies & medicines"}
    entries = [{**base,"oversight_status":"planned"}, {**base,"oversight_status":"completed","oversight_findings":"Follow up with manager"}, {**base}, {**base,"type":"Door to Door"}, {**base,"duplicate_review_status":"confirmed_duplicate"}, {**base,"activity_date":"2026-12-08"}]
    rows = oversight_rows(entries,roster,start,end)
    assert len(rows)==3
    assert {r["status"] for r in rows}=={"planned","completed","unconfirmed"}
    assert all(r["municipality"]=="Amahlathi" and r["ward"]=="Ward 4" for r in rows)
    text = " ".join(p.extract_text() for p in PdfReader(BytesIO(pdf_bytes(rows,start,end))).pages)
    for phrase in ("Planned oversight visits","Completed oversight visits","status not confirmed","Check supplies & medicines","Follow up with manager","Fictional clinic"):
        assert phrase in text

def test_long_reasons_wrap_across_pages():
    row = {"municipality":"Amahlathi","ward":"Ward 4","name":"Fictional councillor","date":"2026-12-03","time":"10:00","venue":"Fictional clinic","reason":"Long oversight reason. "*65,"status":"completed","findings":"Detailed finding. "*80}
    pdf = PdfReader(BytesIO(pdf_bytes([row]*9,date(2026,11,30),date(2026,12,6))))
    assert len(pdf.pages)>1
    assert "Detailed finding" in " ".join(p.extract_text() for p in pdf.pages)


from test_service_delivery import app, bearer
import main
from week_dates import current_week_key, reporting_week_start, format_week_label, sast_today, week_key_and_day_for_date


def test_oversight_submit_validate_and_export_api(app):
    client, people, store = app
    # The shared service fixture uses short aliases; the activity API uses canonical name slugs.
    person = {**people[0], "name_slug": main.slugify(people[0]["name"]), "municipality": "Amahlathi", "actual_ward": "Ward 4"}
    main.roster_col.docs[0] = person
    wk = current_week_key()
    day = reporting_week_start(wk)
    body = dict(person_id=person["name_slug"], name=person["name"], ward="Ward 4", day="mon", type="Oversight", type_display="Oversight",
                notes="Investigate fictional clinic stock", oversight_status="planned", week_key=wk, week_label=format_week_label(wk), activity_date=day.isoformat(), start_time="10:00", venue="Fictional clinic")
    assert client.post("/api/entries", json={**body, "notes":" "}).status_code == 400
    assert client.post("/api/entries", json={**body, "type":"Door to Door", "type_display":"Door to Door"}).status_code == 400
    result = client.post("/api/entries", json=body)
    assert result.status_code == 200, result.text
    saved = result.json()
    assert saved["notes"] == body["notes"] and saved["oversight_status"] == "planned"
    response = client.get("/api/entries", params={"person_id":body["person_id"], "week_key":wk})
    assert response.json()[0]["oversight_status"] == "planned"
    url = "/api/reports/oversight.pdf?week_key=" + wk
    assert client.get(url).status_code == 401
    for token in (main.make_admin_token(), main.make_leader_token()):
        pdf = client.get(url, headers=bearer(token))
        assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")
        text = " ".join(p.extract_text() for p in PdfReader(BytesIO(pdf.content)).pages)
        assert body["notes"] in text and "Planned oversight visits" in text
    edited = client.put("/api/entries/"+saved["id"], json={**body,"oversight_status":"completed","oversight_findings":"Fictional observations"})
    assert edited.status_code == 200, edited.text
    assert edited.json()["oversight_findings"] == "Fictional observations"
    assert client.get(url, headers=bearer(main.make_admin_token())).status_code == 200


def test_previous_week_activity_and_oversight_are_reported_in_original_week(app):
    from datetime import timedelta
    client, people, store = app
    person = {**people[0], "name_slug": main.slugify(people[0]["name"]), "municipality": "Amahlathi", "actual_ward": "Ward 4"}
    main.roster_col.docs[0] = person
    day = reporting_week_start(current_week_key()) - timedelta(days=7)
    wk, weekday = week_key_and_day_for_date(day)
    body = dict(person_id=person["name_slug"], name=person["name"], ward="Ward 4", day=weekday, type="Oversight", type_display="Oversight", notes="Previous week fictional oversight", oversight_status="completed", week_key=wk, week_label=format_week_label(wk), activity_date=day.isoformat(), start_time="10:00", venue="Fictional clinic")
    response = client.post("/api/entries", json=body)
    assert response.status_code == 200, response.text
    ordinary = {**body, "type":"Door to Door", "type_display":"Door to Door", "oversight_status":None, "notes":"Previous week fictional activity", "end_time":"11:00", "venue":"Fictional hall"}
    response = client.post("/api/entries", json=ordinary)
    assert response.status_code == 200, response.text
    listed = client.get("/api/entries", params={"person_id":body["person_id"],"week_key":wk}).json()
    assert len(listed)==2
    assert all(entry["activity_date"] == day.isoformat() for entry in listed)
    pdf = client.get("/api/reports/oversight.pdf?week_key="+wk, headers=bearer(main.make_admin_token()))
    assert pdf.status_code == 200
    assert body["notes"] in " ".join(p.extract_text() for p in PdfReader(BytesIO(pdf.content)).pages)
    older = day - timedelta(days=7)
    old_wk, old_day = week_key_and_day_for_date(older)
    assert client.post("/api/entries", json={**body,"activity_date":older.isoformat(),"week_key":old_wk,"day":old_day}).status_code == 400


def test_oversight_can_visit_other_wards_and_other_municipality_without_changing_roster(app):
    """Cecilia-like councillor may log a visit in either Ntsikana municipality."""
    client, people, store = app
    from datetime import timedelta
    import leadership_reporting as lr
    from smartsheet_reporting import smartsheet_rows

    person = {**people[0], "name_slug": main.slugify(people[0]["name"]),
              "municipality": "Raymond Mhlaba", "actual_ward": "Ward 1",
              "actual_wards": ["Ward 1", "Ward 10", "Ward 12", "Ward 14", "Ward 16", "Ward 17"]}
    main.roster_col.docs[0] = person
    day = reporting_week_start(current_week_key())
    week_key, weekday = week_key_and_day_for_date(day)
    body = dict(
        person_id=person["name_slug"], name=person["name"], ward="Ward 13",
        oversight_municipality="Amahlathi", day=weekday, type="Oversight", type_display="Oversight",
        notes="Inspect fictional public works site", oversight_status="planned",
        week_key=week_key, week_label=format_week_label(week_key),
        activity_date=day.isoformat(), start_time="09:00", venue="Fictional municipal depot",
    )
    created = client.post("/api/entries", json=body)
    assert created.status_code == 200, created.text
    saved = created.json()
    assert (saved["ward"], saved["oversight_municipality"]) == ("Ward 13", "Amahlathi")
    assert person["municipality"] == "Raymond Mhlaba"
    assert person["actual_wards"] == ["Ward 1", "Ward 10", "Ward 12", "Ward 14", "Ward 16", "Ward 17"]
    assert client.get("/api/entries", params={"person_id":body["person_id"], "week_key":week_key}).json()[0]["oversight_municipality"] == "Amahlathi"

    doc = {**body, "id": saved["id"]}
    context = lr.build_roster_context([person], [doc])
    assert lr.assigned_ward_for_entry(doc, context) == "Amahlathi::Ward 13"
    assert lr.entry_municipality(doc, context) == "Amahlathi"
    assert lr.municipality_matches_filter(doc, "Amahlathi", context)
    assert not lr.municipality_matches_filter(doc, "Raymond Mhlaba", context)
    assert lr.ward_matches_filter(doc, "Amahlathi::Ward 13", context)
    assert not lr.ward_matches_filter(doc, "Raymond Mhlaba::Ward 13", context)
    rows = oversight_rows([doc], [person], day, day + timedelta(days=6))
    assert len(rows) == 1
    assert (rows[0]["municipality"], rows[0]["ward"], rows[0]["name"]) == (
        "Amahlathi", "Ward 13", person["name"])
    export = smartsheet_rows([doc], week_key, "ALL", municipality_by_person={person["name_slug"]:"Raymond Mhlaba"})
    assert len(export) == 1 and export[0][4] == "Amahlathi Ward 13"

    # A corrected location can be saved on edit and must remain visible.
    modified = client.put("/api/entries/" + saved["id"], json={
        **body, "oversight_municipality":"Raymond Mhlaba", "ward":"Ward 20",
        "venue":"Fictional second municipal depot"
    })
    assert modified.status_code == 200, modified.text
    assert (modified.json()["ward"],modified.json()["oversight_municipality"]) == ("Ward 20","Raymond Mhlaba")


def test_oversight_destination_is_validated_and_other_activities_remain_roster_scoped(app):
    client, people, _ = app
    person = {**people[0], "name_slug": main.slugify(people[0]["name"]),
              "municipality":"Raymond Mhlaba","actual_ward":"Ward 1",
              "actual_wards":["Ward 1","Ward 10"]}
    main.roster_col.docs[0] = person
    wk = current_week_key()
    day = reporting_week_start(wk)
    body = dict(person_id=person["name_slug"],name=person["name"],day="mon",
        week_key=wk,week_label=format_week_label(wk),activity_date=day.isoformat(),
        type="Oversight",type_display="Oversight",oversight_status="planned",
        notes="Synthetic infrastructure inspection",start_time="10:00",
        venue="Fictional bridge site",ward="Ward 14",oversight_municipality="Amahlathi")
    for municipality, ward in [
        ("Amahlathi", "Ward 15"), ("Raymond Mhlaba","Ward 22"),
        ("Another municipality", "Ward 1"), ("Amahlathi","unknown"),
    ]:
        resp = client.post("/api/entries",json={**body,"oversight_municipality":municipality,"ward":ward})
        assert resp.status_code == 400, (municipality,ward,resp.text)

    ordinary = {**body,"type":"Door to Door","type_display":"Door to Door",
                "oversight_status":None,"oversight_municipality":"Amahlathi"}
    assert client.post("/api/entries",json=ordinary).status_code == 400

    # Existing multi-ward restrictions must still apply to ordinary activities.
    ordinary["oversight_municipality"] = None
    ordinary["ward"] = "Ward 14"
    assert client.post("/api/entries",json=ordinary).status_code == 400
    ordinary["ward"] = "Ward 10"
    accepted = client.post("/api/entries",json=ordinary)
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["ward"] == "Ward 10"
    assert accepted.json()["oversight_municipality"] is None
