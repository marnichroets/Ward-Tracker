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


def test_cross_municipality_oversight_uses_visit_location_not_home_roster(app):
    client, people, store = app
    person = {**people[0], "name_slug": main.slugify(people[0]["name"]), "municipality": "Amahlathi", "actual_ward": "Ward 4"}
    main.roster_col.docs[0] = person
    wk = current_week_key()
    day = reporting_week_start(wk)
    body = dict(person_id=person["name_slug"], name=person["name"], ward="Ward 99",
                day="mon", type="Oversight", type_display="Oversight",
                notes="Check fictional clinic", oversight_status="planned",
                oversight_municipality="Raymond Mhlaba", oversight_ward="Ward 12",
                week_key=wk, week_label=format_week_label(wk), activity_date=day.isoformat(),
                start_time="10:00", venue="Fictional clinic")
    result = client.post("/api/entries", json=body)
    assert result.status_code == 200, result.text
    saved = result.json()
    assert saved["oversight_municipality"] == "Raymond Mhlaba"
    assert saved["oversight_ward"] == "Ward 12"
    # The home ward is still backend-derived, never the client's invented Ward 99.
    assert main.entries_col.docs[0]["ward"] == "Ward 4"
    rows = oversight_rows(main.entries_col.docs, main.roster_col.docs, day, day)
    assert len(rows) == 1
    assert rows[0]["municipality"] == "Raymond Mhlaba" and rows[0]["ward"] == "Ward 12"

    ordinary = {**body, "type": "Door to Door", "type_display": "Door to Door",
                "oversight_status": None, "oversight_municipality": "Raymond Mhlaba",
                "oversight_ward": "Ward 12", "end_time": "11:00"}
    rejected = client.post("/api/entries", json=ordinary)
    assert rejected.status_code == 400, rejected.text

    edited = client.put("/api/entries/" + saved["id"], json={**body, "oversight_ward": "7"})
    assert edited.status_code == 200, edited.text
    assert edited.json()["oversight_ward"] == "Ward 7"
    assert edited.json()["oversight_municipality"] == "Raymond Mhlaba"


def test_oversight_location_requires_both_fields_if_either_given(app):
    client, people, store = app
    person = {**people[0], "name_slug": main.slugify(people[0]["name"]), "municipality": "Amahlathi", "actual_ward": "Ward 4"}
    main.roster_col.docs[0] = person
    wk = current_week_key()
    day = reporting_week_start(wk)
    base = dict(person_id=person["name_slug"], name=person["name"], ward="Ward 4",
                day="mon", type="Oversight", type_display="Oversight", notes="Visit",
                oversight_status="planned", week_key=wk, week_label=format_week_label(wk),
                activity_date=day.isoformat(), start_time="10:00", venue="Fictional hall")
    for location in ({"oversight_municipality": "Raymond Mhlaba"},
                     {"oversight_ward": "Ward 9"},
                     {"oversight_municipality": "Raymond Mhlaba", "oversight_ward": "not a ward"}):
        response = client.post("/api/entries", json={**base, **location})
        assert response.status_code == 400, (location, response.text)


def test_oversight_pdf_displays_existing_councillor_titles_without_changing_identity():
    start, end = date(2026, 11, 30), date(2026, 12, 6)
    roster = [
        {"name": "Thulani Dasa", "name_slug": "thulani-dasa", "ward": "Ward 3", "municipality": "Raymond Mhlaba", "actual_ward": "Ward 3"},
        {"name": "Mavis Krishi", "name_slug": "mavis-krishi", "ward": "Ward 9", "municipality": "Amahlathi", "actual_ward": "Ward 9"},
        {"name": "Synthetic person", "name_slug": "synthetic-person", "ward": "Ward 1", "municipality": "Amahlathi", "actual_ward": "Ward 1"},
    ]
    entries = [
        {"person_id": p["name_slug"], "name": p["name"], "ward": p["actual_ward"],
         "type": "Oversight", "activity_date": "2026-12-02", "start_time": "10:00",
         "venue": "Synthetic hall", "notes": "Synthetic inspection", "oversight_status": "completed"}
        for p in roster
    ]
    rows = oversight_rows(entries, roster, start, end)
    by_name = {r["name"]: r for r in rows}
    assert "Thulani Dasa (CLLR)" in by_name
    assert "Mavis Krishi (CLLR)" in by_name
    assert "Synthetic person" in by_name
    assert all(p["name"] in {"Thulani Dasa", "Mavis Krishi", "Synthetic person"} for p in roster)
    report = " ".join(page.extract_text() for page in PdfReader(BytesIO(pdf_bytes(rows, start, end))).pages)
    assert "Thulani Dasa (CLLR)" in report
    assert "Mavis Krishi (CLLR)" in report
    assert "Synthetic person" in report


def test_oversight_titles_are_not_duplicated_for_existing_suffixes():
    from oversight_reporting import oversight_councillor_display_name
    assert oversight_councillor_display_name("Thulani Dasa") == "Thulani Dasa (CLLR)"
    assert oversight_councillor_display_name("Thulani Dasa (CLLR)") == "Thulani Dasa (CLLR)"
    assert oversight_councillor_display_name("Unknown visitor") == "Unknown visitor"
