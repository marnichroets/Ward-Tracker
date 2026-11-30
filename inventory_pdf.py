"""Print-ready inventory report using the same snapshot as the register."""
from datetime import datetime, timezone, timedelta
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle

NAVY = colors.HexColor("#153859")
BLUE = colors.HexColor("#2066A5")
MUTED = colors.HexColor("#526477")
LINE = colors.HexColor("#DCE4EC")
SAST = timezone(timedelta(hours=2))


def inventory_pdf(holders, totals, *, demo=False, now=None):
    now = (now or datetime.now(timezone.utc)).astimezone(SAST)
    output = BytesIO()
    width, height = landscape(A4)
    margin = 36
    usable = width - 2 * margin - 12
    doc = SimpleDocTemplate(output, pagesize=(width, height), leftMargin=margin,
                            rightMargin=margin, topMargin=54, bottomMargin=40,
                            title="Ntsikana equipment inventory", author="Ntsikana Ward Tracker")
    body = ParagraphStyle("inventory-body", fontName="Helvetica", fontSize=9, leading=12,
                          textColor=NAVY, splitLongWords=True)
    label = ParagraphStyle("inventory-label", parent=body, fontName="Helvetica-Bold",
                           textColor=colors.white)
    small = ParagraphStyle("inventory-small", parent=body, fontSize=8, leading=10, textColor=MUTED)
    heading = ParagraphStyle("inventory-heading", parent=body, fontName="Helvetica-Bold",
                             fontSize=14, leading=18, spaceBefore=16, spaceAfter=7)
    title = ParagraphStyle("inventory-title", parent=heading, fontSize=24, leading=28, spaceBefore=0)
    metric = ParagraphStyle("inventory-metric", parent=body, fontName="Helvetica-Bold",
                            fontSize=23, leading=27, textColor=BLUE)

    def p(value, style=body):
        return Paragraph(escape(str(value if value is not None else "")).replace("\n", "<br/>"), style)

    def grid(headers, rows, widths):
        data = [[p(x, label) for x in headers]] + [[p(x) for x in row] for row in rows]
        if not rows:
            data.append([p("No records")] + [p("") for _ in headers[1:]])
        table = Table(data, colWidths=widths, repeatRows=1, hAlign="LEFT")
        table.setStyle(TableStyle([
            ("BACKGROUND", (0,0), (-1,0), NAVY),
            ("ROWBACKGROUNDS", (0,1), (-1,-1), [colors.white, colors.HexColor("#F5F8FB")]),
            ("LINEBELOW", (0,0), (-1,-1), .35, LINE),
            ("VALIGN", (0,0), (-1,-1), "TOP"),
            ("LEFTPADDING", (0,0), (-1,-1), 8), ("RIGHTPADDING", (0,0), (-1,-1), 8),
            ("TOPPADDING", (0,0), (-1,-1), 6), ("BOTTOMPADDING", (0,0), (-1,-1), 6),
        ]))
        return table

    def confirm_date(value):
        if not value:
            return "Unconfirmed"
        try:
            return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(SAST).strftime("%d %b %Y, %H:%M")
        except (TypeError, ValueError):
            return "Date unavailable"

    def page(canvas, _doc):
        canvas.setFillColor(NAVY)
        canvas.rect(0, height-7, width, 7, fill=1, stroke=0)
        canvas.setFont("Helvetica-Bold", 9)
        canvas.drawString(margin, height-30, "NTSIKANA  /  EQUIPMENT REGISTER")
        if demo:
            canvas.setFillColor(MUTED)
            canvas.setFont("Helvetica-Bold", 8)
            canvas.drawRightString(width-margin, height-30, "DEMONSTRATION - SYNTHETIC DATA")
        canvas.setStrokeColor(LINE)
        canvas.line(margin, 28, width-margin, 28)
        canvas.setFillColor(MUTED)
        canvas.setFont("Helvetica", 8)
        canvas.drawString(margin, 16, "Internal leadership report  |  " + now.strftime("%d %b %Y, %H:%M SAST"))
        canvas.drawRightString(width-margin, 16, f"Page {_doc.page}")

    metrics = [("Equipment items", totals["total"]), ("Damaged / unusable", totals["damaged"]),
               ("Unconfirmed holders", totals["unconfirmed"]), ("2027 requests", totals["requests"])]
    cards = Table([[p(k, small) for k,v in metrics], [p(v, metric) for k,v in metrics]],
                  colWidths=[usable/4]*4)
    cards.setStyle(TableStyle([("BACKGROUND",(0,0),(-1,-1),colors.HexColor("#EEF3F8")),
                               ("VALIGN",(0,0),(-1,-1),"TOP"),("TOPPADDING",(0,0),(-1,-1),8),
                               ("BOTTOMPADDING",(0,0),(-1,-1),8),("LEFTPADDING",(0,0),(-1,-1),12)]))
    story = [p("Equipment inventory", title), p("Current recorded allocations and confirmation status. Quantities are self-reported unless separately checked.", small), Spacer(1,12), cards,
             p("Equipment by category", heading),
             grid(["Category","Quantity"], sorted(totals["categories"].items()), [usable*.78,usable*.22]),
             p("Holder confirmations and 2027 requirements", heading)]
    ordered = sorted(holders, key=lambda h: h["name"].casefold())
    story.append(grid(["Equipment holder","Items","Confirmation (SAST)","Additional equipment requested"],
                      [[h["name"],sum(i["quantity"] for i in h["items"]),confirm_date(h.get("confirmed_at")),h.get("request_2027") or "-"] for h in ordered],
                      [usable*.25,usable*.10,usable*.25,usable*.40]))
    story += [p("Detailed equipment allocations", heading), grid(
        ["Holder","Equipment","Qty","Condition","Description / branding / accessories"],
        [[h["name"],i["category"],i["quantity"],i["condition"].capitalize(),
          " | ".join(i.get(k,"") for k in ("description","branding","accessories") if i.get(k)) or "-"]
         for h in ordered for i in h["items"]],
        [usable*.22,usable*.23,usable*.07,usable*.14,usable*.34])]
    doc.build(story, onFirstPage=page, onLaterPages=page)
    return output.getvalue()
