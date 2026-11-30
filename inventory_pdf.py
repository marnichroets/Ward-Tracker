"""Printable inventory snapshot using the same holder records as the Excel export."""
from datetime import datetime
from io import BytesIO
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

BLUE = colors.HexColor('#154B7E')
INK = colors.HexColor('#172C41')
MUTED = colors.HexColor('#506477')
LINE = colors.HexColor('#DCE4EC')
PALE = colors.HexColor('#F2F6FA')


def inventory_pdf(holders, summary, generated=None):
    """Return a paginated A4 document. Unknown quantities/confirmations remain explicit."""
    generated = generated or datetime.now(ZoneInfo('Africa/Johannesburg'))
    buffer = BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=A4, leftMargin=18*mm, rightMargin=18*mm,
                            topMargin=22*mm, bottomMargin=20*mm,
                            title='Ntsikana - Equipment Inventory', author='Ward Tracker')
    width = A4[0] - 36*mm
    normal = ParagraphStyle('body', fontName='Helvetica', fontSize=9.5, leading=13, textColor=INK,
                            spaceAfter=0, splitLongWords=True)
    small = ParagraphStyle('small', parent=normal, fontSize=8, leading=11, textColor=MUTED)
    heading = ParagraphStyle('heading', parent=normal, fontName='Helvetica-Bold', fontSize=14,
                             leading=18, textColor=BLUE, spaceBefore=15, spaceAfter=7, keepWithNext=True)
    title = ParagraphStyle('title', parent=heading, fontSize=24, leading=29, spaceBefore=0)
    header = ParagraphStyle('header', parent=normal, fontName='Helvetica-Bold', textColor=colors.white)
    numeric = ParagraphStyle('numeric', parent=normal, alignment=TA_RIGHT)
    def p(value, style=normal):
        return Paragraph(escape(str(value if value is not None else '')).replace('\n', '<br/>'), style)
    def table(headers, rows, fractions, numeric_columns=()):
        data = [[p(v, header) for v in headers]]
        data.extend([[p(v, numeric if j in numeric_columns else normal) for j,v in enumerate(row)] for row in rows])
        t = Table(data, colWidths=[width*f for f in fractions], repeatRows=1, hAlign='LEFT', splitByRow=True, splitInRow=1)
        t.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),BLUE),('VALIGN',(0,0),(-1,-1),'TOP'),
            ('LEFTPADDING',(0,0),(-1,-1),8),('RIGHTPADDING',(0,0),(-1,-1),8),
            ('TOPPADDING',(0,0),(-1,-1),7),('BOTTOMPADDING',(0,0),(-1,-1),7),
            ('ROWBACKGROUNDS',(0,1),(-1,-1),[colors.white,PALE]),('LINEBELOW',(0,0),(-1,0),.5,BLUE),
            ('LINEBELOW',(0,1),(-1,-1),.4,LINE)]))
        return t
    def confirmation(value):
        if not value:
            return 'Unconfirmed'
        try:
            return datetime.fromisoformat(value).astimezone(ZoneInfo('Africa/Johannesburg')).strftime('%d %b %Y, %H:%M')
        except (ValueError, TypeError):
            return 'Confirmation date unavailable'
    story = [p('Equipment inventory',title),p('Ntsikana Constituency | Leadership snapshot',normal),
             p('Generated '+generated.strftime('%d %b %Y, %H:%M SAST')+' | Recorded quantities; not a physical audit.',small),Spacer(1,12)]
    story.append(table(['Recorded items','Unconfirmed holders','Damaged / unusable','2027 requests'],
                       [[summary['total'],summary['unconfirmed'],summary['damaged'],summary['requests']]],
                       [.25,.25,.25,.25],(0,1,2,3)))
    story.extend([p('Equipment totals',heading), table(['Category','Quantity'],sorted(summary['categories'].items()) or [('No equipment recorded',0)],[.79,.21],(1,))])
    story.extend([p('Holder overview',heading),table(['Equipment holder','Items','Confirmation'],
        [(h['name'],sum(i['quantity'] for i in h['items']),confirmation(h.get('confirmed_at'))) for h in holders] or [('No holders',0,'')], [.45,.15,.4],(1,))])
    for holder in holders:
        story.append(p(holder['name'],heading))
        story.append(p('Confirmation: '+confirmation(holder.get('confirmed_at')),small))
        story.append(Spacer(1,5))
        rows = [(i['category'],i['quantity'],i['condition'].capitalize(),
                 ' | '.join(str(i.get(k,'')) for k in ('description','branding','accessories') if i.get(k))) for i in holder['items']]
        story.append(table(['Equipment','Qty','Condition','Details'],rows or [('No equipment recorded',0,'','')],[.31,.10,.20,.39],(1,)))
        if holder.get('request_2027'):
            story.extend([Spacer(1,5),p('2027 equipment request: '+holder['request_2027'])])
    def page(canvas, document):
        w,h = A4
        canvas.setStrokeColor(LINE);canvas.line(18*mm,h-16*mm,w-18*mm,h-16*mm)
        canvas.setFont('Helvetica-Bold',9);canvas.setFillColor(BLUE);canvas.drawString(18*mm,h-12*mm,'WARD TRACKER  /  INVENTORY')
        canvas.setFont('Helvetica',8);canvas.setFillColor(MUTED);canvas.drawString(18*mm,12*mm,'Internal leadership use | Recorded equipment')
        canvas.drawRightString(w-18*mm,12*mm,f'Page {document.page}')
    doc.build(story,onFirstPage=page,onLaterPages=page)
    return buffer.getvalue()
