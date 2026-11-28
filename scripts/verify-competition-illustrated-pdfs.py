"""Render and inspect the actual illustrated PDFs; visual review remains explicit."""
from pathlib import Path
import argparse
import hashlib
import json

import pymupdf
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs/competition/submission-latest'
REVIEW = ROOT / '.scratch/illustrated-pdf-review'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def check_page(record, layout, page):
    blocks = layout['text'] + [dict(im, text=im['caption'], kind='image') for im in layout['images']]
    collisions=[]
    for i, a in enumerate(blocks):
        ax, ay, aw, ah = a['box']
        assert ax >= 0 and ax+aw <= 596 and ay >= 0 and ay+ah <= 842
        for b in blocks[i+1:]:
            bx, by, bw, bh = b['box']
            iw = min(ax+aw,bx+bw)-max(ax,bx)
            ih = min(ay+ah,by+bh)-max(ay,by)
            if iw>2 and ih>1.2:
                collisions.append([a['text'][:34],b['text'][:34],round(iw,1),round(ih,1)])
    body_chars=sum(len(t['text']) for t in layout['text'] if t['kind']=='body')
    text=page.get_text()
    assert body_chars>=200, (record['pdf'],layout['page'],'insufficient body content')
    assert '\ufffd' not in text, (record['pdf'],layout['page'],'replacement character')
    assert layout['title'] in text.replace('\n',''), (record['pdf'],layout['page'],'missing title')
    return {'page':layout['page'],'bodyCharacters':body_chars,
        'screenshotPlacements':len(layout['images']), 'mechanismDiagrams':len(layout['diagrams']),
        'textImageCollisions':collisions,'replacementCharacters':0}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reviewed',action='store_true',help='Record only after every rendered page has been visually inspected')
    args=parser.parse_args()
    records=json.loads((REVIEW/'layout-records.json').read_text(encoding='utf-8'))
    documents=[]; changed=[]
    for prefix,record in zip(['intro','technical','manual'],records):
        path=DOCS/record['pdf']
        assert sha(path.read_bytes())==record['pdfSha256'], 'PDF changed since layout build'
        pdf=pymupdf.open(path)
        assert len(pdf)==record['pages']
        checks=[]; pngs=[]
        for i,(page,layout) in enumerate(zip(pdf,record['pageDetails'])):
            checks.append(check_page(record,layout,page))
            target=REVIEW/f'{prefix}-{i+1:02}.png'
            old=sha(target.read_bytes()) if target.exists() else None
            page.get_pixmap(matrix=pymupdf.Matrix(1.7,1.7),alpha=False).save(target)
            if old!=sha(target.read_bytes()):changed.append(f'{prefix}-{i+1:02}')
            pngs.append(target)
        assert all(not p['textImageCollisions'] for p in checks), (record['pdf'], checks)
        for offset in range(0,len(pngs),4):
            sheet=Image.new('RGB',(1500,2170),'#e0e7e9')
            draw=ImageDraw.Draw(sheet)
            font=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',17)
            for j,path in enumerate(pngs[offset:offset+4]):
                im=Image.open(path);im.thumbnail((724,1025))
                x=12+(j%2)*750;y=12+(j//2)*1080
                sheet.paste(im,(x,y+30))
                draw.text((x,y),f'{record["pdf"]}  {offset+j+1}',font=font,fill='#172f34')
            sheet.save(REVIEW/f'{prefix}-contact-{offset//4+1}.png')
        documents.append({k:v for k,v in record.items() if k!='pageDetails'} | {
            'pageChecks':checks, 'renderedPages':len(pdf),
            'renderedPagesVisuallyReviewed':args.reviewed,
            'delivery':'PDF only; older DOCX files are not the authoring source for these rebuilt PDFs',
        })
    screenshots=sorted({im['source'] for r in records for p in r['pageDetails'] for im in p['images']})
    result={
        'date':'2026-11-17','edition':'illustrated-20261117',
        'builder':'scripts/build-competition-illustrated-pdfs.py',
        'renderer':'PyMuPDF 1.28.2 at 1.7x (122.4 dpi), A4, embedded Microsoft YaHei fonts',
        'documents':documents,'totalPages':sum(d['pages'] for d in documents),
        'screenshotPlacements':sum(d['screenshotPlacements'] for d in documents),
        'distinctScreenshotSources':len(screenshots),
        'mechanismDiagrams':sum(d['mechanismDiagrams'] for d in documents),
        'screenshotSources':[{'path':str(Path('docs/evidence/lingnan-ui-implementation/integration-2026-11-14')/s).replace('\\','/'),
            'sha256':sha((ROOT/'docs/evidence/lingnan-ui-implementation/integration-2026-11-14'/s).read_bytes())} for s in screenshots],
        'nativeScreenshotEvidenceDate':'2026-11-14',
        'nativeScreenshotBoundary':'WeChat DevTools simulator, base library 3.17.2; synthetic data and fixed AI responses; zero real business AI and cloud writes in screenshot capture; not physical-device or real-model evaluation evidence',
        'layoutChecksPassed':True,'allPagesVisuallyReviewed':args.reviewed,
        'visualReviewScope':'All 18 pages inspected at full rendered size; changed pages rechecked after final improvements' if args.reviewed else 'Pending final visual review',
        'newBusinessAiRequests':0,'videoContentReviewed':False,'submitted':False,
        'passed':args.reviewed,
    }
    (DOCS/'document-validation.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({'documents':[{k:v for k,v in d.items() if k!='pageChecks'} for d in documents],
        'totalPages':result['totalPages'],'distinctScreenshotSources':len(screenshots),
        'screenshotPlacements':result['screenshotPlacements'],'mechanismDiagrams':result['mechanismDiagrams'],
        'changedRenderedPages':changed,'layoutChecksPassed':True,'visualReviewRecorded':args.reviewed},ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
