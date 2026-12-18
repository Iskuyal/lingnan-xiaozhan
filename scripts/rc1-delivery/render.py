"""Render the approved 14 pages. Historical PDF dates and document IDs are archive metadata."""
from io import BytesIO
import json
from pathlib import Path
import re

import pymupdf
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

WIDTH, HEIGHT = A4
RED, INK, TEAL, GRAY = '#B42230', '#192930', '#146D63', '#526368'
# The original PDF writer generated a time-based ID. Reuse these IDs only for this
# exact snapshot. The caller also compares the complete PDF to its independent hash.
IDS = {
    '01': b'e77c3697c405ab699b81922ccdefefd8',
    '02': b'8c2611a623716c8ab28c580c77937f42',
    '08': b'559c5a81b963a5517aad04b1886f2626',
}


def page(doc, content, source, number, count, label, shot_dir, edition):
    def text(x, y, value, size=11, font='R', color=INK):
        doc.setFillColor(HexColor(color))
        doc.setFont(font, size)
        doc.drawString(x, HEIGHT - y, value)

    def rect(x, y, width, height, color, radius=0):
        doc.setFillColor(HexColor(color))
        doc.roundRect(x, HEIGHT-y-height, width, height, radius, fill=1, stroke=0)

    def paragraph(x, y, value, width, size=11, step=20, color=INK):
        line = ''
        for character in value:
            if pdfmetrics.stringWidth(line + character, 'R', size) > width:
                text(x, y, line, size, 'R', color)
                y += step
                line = ''
            line += character
        if line:
            text(x, y, line, size, 'R', color)
        return y + step

    rect(0, 0, WIDTH, 6, RED)
    text(38, 39, '岭南小栈', 15, 'B', RED)
    text(124, 39, 'INLUX    /    ' + label, 10, 'B', GRAY)
    text(454, 39, edition, 9, 'R', GRAY)
    rect(38, 55, 519, 1, '#D7DFDE')
    text(38, 86, content['section'], 11, 'B', TEAL)
    title = content['title']
    if pdfmetrics.stringWidth(title, 'B', 24) >= 520:
        raise ValueError('标题过长 ' + title)
    text(38, 124, title, 24, 'B')
    if paragraph(38, 154, content['lead'], 507, 12, 21, GRAY) > 202:
        raise ValueError('导语过长 ' + title)

    rect(365, 206, 192, 399, '#F2F4F5', 14)
    shot = ImageReader(str(shot_dir / (content['asset'] + '.png')))
    iw, ih = shot.getSize()
    scale = min(170/iw, 363/ih)
    doc.drawImage(shot, 461-iw*scale/2, HEIGHT-390-ih*scale/2,
                  iw*scale, ih*scale, mask='auto')
    text(378, 588, content['caption'], 9, 'B', GRAY)
    y = 228
    for index, (sub, body) in enumerate(content['blocks'], 1):
        text(38, y, f'{index:02d}', 11, 'B', RED)
        text(66, y, sub, 14, 'B')
        y = paragraph(66, y+25, body, 273, 11, 19) + 25
    if y >= 665:
        raise ValueError('正文过长 ' + title)
    rect(38, 649, 519, 105, '#EFF5F3', 12)
    rect(38, 660, 4, 82, TEAL, 2)
    text(56, 677, content['mark'], 13, 'B', TEAL)
    if paragraph(56, 701, content['description'], 478, 10.5, 18) >= 767:
        raise ValueError('注释过长 ' + title)
    rect(38, 779, 519, 1, '#D7DFDE')
    text(38, 799, '微信开发者工具截图   /   非真机实拍      ·      源码 ' + source[:8], 8.8, 'R', GRAY)
    text(505, 799, f'{number:02d}  /  {count:02d}', 9, 'B', RED)
    doc.showPage()


def render(font_dir, shot_dir, source, *, layout=None):
    for filename, name in [('msyh.ttc', 'R'), ('msyhbd.ttc', 'B')]:
        pdfmetrics.registerFont(TTFont(name, str(font_dir / filename), subfontIndex=0))
    historical = layout is None
    if historical:
        layout = json.loads(Path(__file__).with_name('pages.json').read_text(encoding='utf8'))
    edition = 'RC1   ·   2026.12.18' if historical else 'RC1   ·   模拟器演练'
    for key, book in layout.items():
        stream = BytesIO()
        doc = canvas.Canvas(stream, pagesize=A4, invariant=1)
        doc.setTitle('岭南小栈｜' + book['name'])
        doc.setAuthor('Inlux')
        if historical:
            second = 17 if key == '01' else 18
            doc.setDateFormatter(lambda *_: f"D:202612181309{second}+08'00'")
        pages = book['pages']
        for index, content in enumerate(pages, 1):
            page(doc, content, source, index, len(pages), book['name'], shot_dir, edition)
        doc.save()
        raw = stream.getvalue()
        if historical:
            body, trailer = raw.rsplit(b'trailer\n', 1)
            trailer = re.sub(rb'<[0-9a-f]{32}>', b'<' + IDS[key] + b'>', trailer, count=2)
            raw = body + b'trailer\n' + trailer
        with pymupdf.open(stream=raw, filetype='pdf') as pdf:
            if len(pdf) != len(pages):
                raise ValueError('PDF 页数不符 ' + key)
            for sheet in pdf:
                if '岭南小栈' not in sheet.get_text() or not sheet.get_images():
                    raise ValueError('PDF 缺图或中文 ' + key)
                if any(b[0] < 0 or b[2] > WIDTH+1 or b[3] > HEIGHT+1 for b in sheet.get_text('blocks')):
                    raise ValueError('PDF 内容越界 ' + key)
        yield key, raw
