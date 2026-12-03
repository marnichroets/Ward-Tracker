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
