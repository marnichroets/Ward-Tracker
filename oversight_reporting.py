"""Dedicated weekly oversight register; reuse existing activity records, never infer completion."""
from datetime import date
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Image, LongTable, Paragraph, SimpleDocTemplate, Spacer, TableStyle, KeepTogether
from activity_records import is_reportable_activity
import leadership_reporting as lr

NAVY = colors.HexColor("#153B63")
BLUE = colors.HexColor("#2568AE")
GREY = colors.HexColor("#516579")
PALE = colors.HexColor("#F1F5F9")
LINE = colors.HexColor("#DCE5EE")
PAGE = landscape(A4)
LOGO = Path(__file__).resolve().parent / "static" / "logo.png"


def is_oversight(doc):
    return str(doc.get("type_display") or doc.get("type") or "").strip().casefold() in {"oversight", "oversight visit"}


# Match the UI's explicit councillor display titles without changing stored names.
# Do not assume every activity participant is an elected councillor.
COUNCILLOR_DISPLAY_NAMES = frozenset({
    "Andre Van Rayner", "Thulani Dasa", "Busisiwe Yonela Mqamelo", "Mavis Krishi",
})


def oversight_councillor_display_name(name):
    display = str(name or "").strip()
    if display in COUNCILLOR_DISPLAY_NAMES:
        return display + " (CLLR)"
    return display or "Not recorded"


def oversight_rows(entries, roster, start, end):
    context = lr.build_roster_context(roster, entries)
    rows = []
    for entry in entries:
        day = lr.entry_date(entry)
        if not is_reportable_activity(entry) or not is_oversight(entry) or not day or not start <= day <= end:
            continue
        owner = lr.entry_owner(entry, context) or {}
        # An oversight visit may occur outside the councillor's assigned area.
        # For older entries without explicit visit fields, retain legacy reporting.
        municipality = entry.get("oversight_municipality") or owner.get("municipality") or lr.municipality_from_text(entry.get("ward"))
        ward = entry.get("oversight_ward") or lr.assigned_ward_display_for_entry(entry, context)
        status = entry.get("oversight_status")
        rows.append({
            "municipality": municipality or "Not recorded", "ward": ward or "Not recorded",
            "name": oversight_councillor_display_name(owner.get("name") or entry.get("name")),
            "date": day.isoformat(), "time": entry.get("start_time") or "Not recorded",
            "venue": entry.get("venue") or "Not recorded", "reason": entry.get("notes") or "Not recorded",
            "status": status if status in ("planned", "completed") else "unconfirmed",
            "findings": entry.get("oversight_findings") if status == "completed" else None,
        })
    return sorted(rows, key=lambda row: (row["date"], row["time"], row["municipality"], row["name"]))


def pdf_bytes(rows, start: date, end: date):
    buf = BytesIO()
    margin = 15 * mm
    width = PAGE[0] - 2 * margin
    doc = SimpleDocTemplate(buf, pagesize=PAGE, leftMargin=margin, rightMargin=margin,
                            topMargin=20*mm, bottomMargin=15*mm, title="Ntsikana Constituency Oversight Report")
    body = ParagraphStyle("body", fontName="Helvetica", fontSize=9, leading=12, textColor=NAVY, splitLongWords=True)
    header = ParagraphStyle("header", parent=body, fontName="Helvetica-Bold", textColor=colors.white, fontSize=8.7)
    title = ParagraphStyle("title", parent=body, fontName="Helvetica-Bold", fontSize=23, leading=28, spaceAfter=4)
    section = ParagraphStyle("section", parent=body, fontName="Helvetica-Bold", fontSize=13, leading=16, spaceBefore=15, spaceAfter=6)
    small = ParagraphStyle("small", parent=body, fontSize=9, textColor=GREY, leading=13)
    def para(value, style=body):
        return Paragraph(escape(str(value or "")).replace("\n", "<br/>"), style)
    story = [para("Oversight plans &amp; visits".replace("&amp;", "&"), title),
             para(f"{start:%d %B %Y} - {end:%d %B %Y}", small), Spacer(1, 3*mm)]
    counts = {s: sum(r["status"] == s for r in rows) for s in ("planned", "completed", "unconfirmed")}
    story += [para(f"{counts['planned']} planned  |  {counts['completed']} completed  |  {counts['unconfirmed']} status not confirmed", small)]
    cols = [29, 13, 37, 23, 19, 45, 100]
    widths = [width * c / sum(cols) for c in cols]
    labels = ["Municipality", "Ward", "Cllr Responsible", "Date", "Time (SAST)", "Venue", "Reason"]
    for status, label in (("planned", "Planned oversight visits"), ("completed", "Completed oversight visits"), ("unconfirmed", "Earlier records - status not confirmed")):
        selected = [r for r in rows if r["status"] == status]
        if not selected:
            continue
        heading = para(f"{label} ({len(selected)})", section)
        data = [[para(x, header) for x in labels]]
        for row in selected:
            reason = para(row["reason"])
            if row.get("findings"):
                reason = Paragraph(escape(str(row["reason"])).replace("\n", "<br/>") +
                                   "<br/><b>Findings / next steps:</b> " + escape(str(row["findings"])).replace("\n", "<br/>"), body)
            data.append([para(row[k]) for k in ("municipality","ward","name","date","time","venue")] + [reason])
        table = LongTable(data, colWidths=widths, repeatRows=1, splitByRow=1, splitInRow=1)
        table.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,0),BLUE),("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.white,PALE]),
             ("VALIGN",(0,0),(-1,-1),"TOP"),("LEFTPADDING",(0,0),(-1,-1),7),("RIGHTPADDING",(0,0),(-1,-1),7),
             ("TOPPADDING",(0,0),(-1,-1),7),("BOTTOMPADDING",(0,0),(-1,-1),7),
             ("LINEBELOW",(0,0),(-1,-1),.35,LINE)]))
        story += [heading, table]
    if not rows:
        story += [Spacer(1,10*mm),para("No oversight visits have been submitted for this reporting week.", body)]
    def page(canvas, doc):
        canvas.setFillColor(NAVY)
        x = margin
        if LOGO.exists():
            canvas.drawImage(str(LOGO), x, PAGE[1]-15*mm, width=9*mm, height=11*mm, preserveAspectRatio=True, mask="auto")
            x += 12*mm
        canvas.setFont("Helvetica-Bold",11)
        canvas.drawString(x, PAGE[1]-10*mm, "DEMOCRATIC ALLIANCE  |  NTSIKANA CONSTITUENCY")
        canvas.setStrokeColor(LINE); canvas.line(margin,PAGE[1]-16*mm,PAGE[0]-margin,PAGE[1]-16*mm)
        canvas.line(margin,11*mm,PAGE[0]-margin,11*mm)
        canvas.setFillColor(GREY); canvas.setFont("Helvetica",8)
        canvas.drawString(margin,7*mm,"Internal constituency operations  |  Councillor-submitted records")
        canvas.drawRightString(PAGE[0]-margin,7*mm,f"Page {doc.page}")
    doc.build(story, onFirstPage=page, onLaterPages=page)
    return buf.getvalue()
