"""Build the three illustrated competition PDFs from archived native evidence.

No model, cloud, video or publishing operations. Coordinates use points from the
top of A4; text and image placements are recorded for reproducible layout checks.
"""
from pathlib import Path
import argparse
import hashlib
import json
from html import escape

from PIL import Image
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor, white
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / 'docs/competition/submission-latest'
EVIDENCE = ROOT / 'docs/evidence/lingnan-ui-implementation/integration-2026-11-14'
SCRATCH = ROOT / '.scratch/illustrated-pdf-review'
SCRATCH.mkdir(parents=True, exist_ok=True)
W, H = 595.2756, 841.8898
L, R, CW = 36, 559, 523
RED, INK, GRAY = '#BE1E2D', '#1F3038', '#58666E'
TEAL, LINE, LIGHT = '#18776D', '#DCE3E7', '#F3F6F7'
pdfmetrics.registerFont(TTFont('CN', 'C:/Windows/Fonts/msyh.ttc', subfontIndex=0))
pdfmetrics.registerFont(TTFont('CNB', 'C:/Windows/Fonts/msyhbd.ttc', subfontIndex=0))

ASSETS = {
    'home': 'native/01-home.png',
    'import': 'b-regression/10-import-review.png',
    'guide': 'b-regression/09-import-guide.png',
    'notice': 'b-regression/05-notice-proposal.png',
    'changed': 'b-regression/07-week-11-changed.png',
    'undo': 'b-regression/08-undo-result.png',
    'partial': 'b-regression/08b-partial-result.png',
    'locked': 'native/10-notice-input-locked.png',
    'week': 'b-regression/01-week-390.png',
    'day': 'b-regression/03-day-agenda.png',
    'edit': 'b-regression/13-field-error.png',
    'input': 'c-regression/14-plan-input.png',
    'constraints': 'c-regression/15-ai-draft.png',
    'preview': 'c-regression/16-preview.png',
    'rule': 'native/05-rule-preview.png',
    'answer': 'c-regression/30-answer.png',
    'department': 'a-regression/12-department-qa.png',
    'campus': 'a-regression/08-campus.png',
    'material': 'c-regression/31-defense.png',
    'pending': 'c-regression/33-pending.png',
    'feedback': 'c-regression/34-feedback.png',
    'recap': 'c-regression/35-recap.png',
    'unavailable': 'c-regression/43-ai-unavailable.png',
    'error': 'b-regression/18-error.png',
}


class Book:
    def __init__(self, filename, label, total):
        self.path = DOCS / filename
        self.label, self.total, self.page_no = label, total, 0
        self.c = canvas.Canvas(str(self.path), pagesize=(W, H), pageCompression=1, invariant=1)
        self.c.setTitle('岭南小栈｜' + label)
        self.c.setAuthor('Inlux｜广东岭南职业技术学院')
        self.c.setSubject('第九届传智杯 AI小程序赛道 C组｜2026-11-17 图文版')
        self.pages, self.current = [], None

    def rect(self, x, y, w, h, fill=LIGHT, stroke=None, radius=0):
        c = self.c
        c.setFillColor(HexColor(fill))
        c.setStrokeColor(HexColor(stroke or fill))
        if radius:
            c.roundRect(x, H-y-h, w, h, radius, fill=1, stroke=bool(stroke))
        else:
            c.rect(x, H-y-h, w, h, fill=1, stroke=bool(stroke))

    def text(self, s, x, y, w, size=10.2, leading=None, color=INK,
             bold=False, max_h=None, tag='body'):
        leading = leading or size * 1.6
        style = ParagraphStyle('x', fontName='CNB' if bold else 'CN',
            fontSize=size, leading=leading, textColor=HexColor(color), wordWrap='CJK',
            spaceAfter=0, allowWidows=0, allowOrphans=0, splitLongWords=True)
        # The writing source is plain text; only explicit line breaks become markup.
        p = Paragraph(escape(s).replace('\n', '<br/>'), style)
        _, h = p.wrap(w, H)
        if max_h is not None and h > max_h + .2:
            raise ValueError(f'{self.label} p{self.page_no}: text overflow {h:.1f}>{max_h}: {s[:38]}')
        if y + h > 778 and tag not in ('footer', 'header'):
            raise ValueError(f'{self.label} p{self.page_no}: below body: {s[:38]}')
        p.drawOn(self.c, x, H-y-h)
        if self.current is not None:
            self.current['text'].append({'text': s, 'box': [x, y, w, h], 'kind': tag})
        return y + h

    def title(self, s, x, y, w, size=12.2):
        return self.text(s, x, y, w, size=size, bold=True, leading=size*1.4)

    def paragraph(self, title, s, x, y, w, size=10.1):
        y = self.title(title, x, y, w, size=11.6) + 6
        return self.text(s, x, y, w, size=size) + 12

    def page(self, kicker, title, subtitle):
        if self.current is not None:
            self.c.showPage()
        self.page_no += 1
        self.current = {'page': self.page_no, 'title': title, 'images': [], 'diagrams': [], 'text': []}
        self.pages.append(self.current)
        self.rect(0, 0, W, 8, RED)
        self.text('LINGNAN XIAOZHAN  /  岭南小栈', L, 26, 360, 8, color=GRAY, tag='header')
        self.text(f'{self.label}  ·  {kicker}', L, 50, CW, 9, color=RED, bold=True, tag='header')
        self.text(title, L, 70, CW, 24, 33, bold=True, max_h=36, tag='header')
        self.text(subtitle, L, 113, CW, 9.3, 14, color=GRAY, max_h=29, tag='header')
        self.rect(L, 779, CW, .65, LINE)
        self.text('图源：2026-11-14 微信开发者工具模拟器；虚构数据 / 固定响应；流程、架构及状态图为机制示意。',
                  L, 786, CW, 6.6, 10, color=GRAY, tag='footer')
        self.text('Inlux  /  广东岭南职业技术学院  /  C组  /  2026.11.17', L, 809, 425, 7, tag='footer')
        self.text(f'{self.page_no:02d} / {self.total:02d}', 505, 807, 54, 9, bold=True, color=RED, tag='footer')

    def band(self, title, s, y=724, color=TEAL):
        self.rect(L, y, CW, 47, '#EBF4F2' if color == TEAL else '#FFF1F0', radius=6)
        self.text(title, L+12, y+7, 110, 10, bold=True, color=color)
        self.text(s, L+126, y+7, CW-138, 9.2, 14, max_h=34)

    def step(self, n, title, body, x, y, w, size=9.8):
        self.rect(x, y+1, 21, 21, RED, radius=10)
        self.text(str(n), x+5, y+3, 15, 10, color='#FFFFFF', bold=True)
        self.title(title, x+31, y, w-31, 11.3)
        end = self.text(body, x+31, y+24, w-31, size=size)
        return end + 13

    def screen(self, key, x, y, w, caption, crop=None):
        path = EVIDENCE / ASSETS[key]
        im = Image.open(path).convert('RGB')
        original = list(im.size)
        if crop:
            im = im.crop(tuple(int(v*d) for v, d in zip(crop, (im.width, im.height, im.width, im.height))))
            path = SCRATCH / ('crop-' + key + '-' + '-'.join(str(int(v*100)) for v in crop) + '.png')
            im.save(path)
        h = w*im.height/im.width
        if y+h+14 > 777:
            raise ValueError(f'{self.label} p{self.page_no} image overflow {key}: {y+h}')
        self.rect(x-1, y-1, w+2, h+2, '#FFFFFF', LINE, radius=5)
        self.c.drawImage(str(path), x, H-y-h, width=w, height=h, mask='auto')
        end = self.text(caption, x, y+h+7, w, 8.1, 12, color=GRAY)
        self.current['images'].append({'source': ASSETS[key], 'caption': caption,
            'crop': crop, 'originalPixels': original, 'box': [x, y, w, h]})
        return end

    def arrow(self, x1, y1, x2, y2, color=GRAY):
        from math import atan2, sin, cos, pi
        c = self.c; c.setStrokeColor(HexColor(color)); c.setLineWidth(1)
        c.line(x1, H-y1, x2, H-y2)
        a = atan2(y2-y1, x2-x1)
        for d in (-pi/6, pi/6):
            c.line(x2, H-y2, x2-5*cos(a+d), H-y2+5*sin(a+d))

    def flow(self, labels, x=L, y=150, w=CW, h=54, title=None):
        if title:
            self.title(title, x, y, w, 11.5); y += 26
        gap=16; cell=(w-gap*(len(labels)-1))/len(labels)
        for i, label in enumerate(labels):
            xx=x+i*(cell+gap)
            self.rect(xx, y, cell, h, '#EDF4F3' if i%2==0 else LIGHT, radius=5)
            self.text(label, xx+8, y+10, cell-16, 9.2, 14, bold=True, max_h=h-14)
            if i<len(labels)-1:
                self.arrow(xx+cell+3,y+h/2,xx+cell+gap-3,y+h/2)
        self.current['diagrams'].append({'kind': 'flow', 'labels': labels, 'box': [x, y, w, h]})
        return y+h

    def table(self, headers, rows, x=L, y=150, widths=None, font=9.2):
        widths = widths or [CW/len(headers)]*len(headers)
        for ri, row in enumerate([headers]+rows):
            heights=[]
            for s, width in zip(row,widths):
                style=ParagraphStyle('measure',fontName='CNB' if ri==0 else 'CN',fontSize=font,leading=font*1.55,wordWrap='CJK')
                heights.append(Paragraph(escape(str(s)).replace('\n','<br/>'),style).wrap(width-16,H)[1])
            hh=max(heights)+17
            self.rect(x,y,sum(widths),hh,INK if ri==0 else ('#F0F4F5' if ri%2 else '#FFFFFF'))
            xx=x
            for s,width in zip(row,widths):
                self.text(str(s),xx+8,y+8,width-16,font,font*1.55,color='#FFFFFF' if ri==0 else INK,bold=ri==0,max_h=hh-15)
                xx+=width
            self.rect(x,y+hh-.5,sum(widths),.5,LINE)
            y+=hh
        return y

    def diagram(self, name):
        self.current['diagrams'].append({'kind': name})

    def finish(self):
        if self.page_no != self.total:
            raise ValueError((self.label, self.page_no, self.total))
        self.c.save()
        return {'pdf': self.path.name, 'pages': self.total,
            'pdfSha256': hashlib.sha256(self.path.read_bytes()).hexdigest(),
            'screenshotPlacements': sum(len(p['images']) for p in self.pages),
            'uniqueScreenshots': len({im['source'] for p in self.pages for im in p['images']}),
            'mechanismDiagrams': sum(len(p['diagrams']) for p in self.pages),
            'pageDetails': self.pages}


def introduction():
    b=Book('岭南小栈-作品介绍.pdf','作品介绍',4)
    b.page('01  项目与使用场景','把散落的安排，带回微信核对。',
        '微信原生校园助手｜个人课表是主线，班群通知与学习安排接在同一条使用路径上。')
    b.screen('home',L,153,183,'图1  今天页：下一节课、今日安排与常用入口。')
    x,w=242,317
    y=b.paragraph('面向谁，解决什么',
        '面向需要查看课表、处理班群调课和安排学习的在校学生。学生要找通知，也要确认受影响的课程与周次。岭南小栈把这些核对动作集中在微信内完成。',x,153,w)
    y=b.paragraph('四个入口，各有任务',
        '今天：看下一节和当天安排。\n课表：导入、校对、周／日视图和课程维护。\n学习：目标、计划、升学问答和讲解练习。\n校园：有出处的部门、校历和资讯。',x,y,w)
    y=b.paragraph('学生始终掌握确认权',
        '从微信聊天选Excel或上传截图，先改草稿，再保存。粘贴调课通知后先看逐项差异，确认后才写课程。不要求提供教务系统账号或密码。',x,y,w)
    b.paragraph('为什么放在微信里',
        '从聊天把文件带进来，用原生入口查看安排；一次通知核对结束后，能够回到对应周继续使用，而不是停留在一条聊天回复里。',x,452,w)
    b.flow(['导入或粘贴\n保留原始输入','核对草稿\n确认适用范围','主动确认\n再查看结果'],y=601,h=56)
    b.text('团队 Inlux · 广东岭南职业技术学院 · C组三人团队。当前为学生参赛原型；尚无新增真实学生试用、留存、付费或学习效果数据，不据此推断全校需求。',L,676,CW,9.4,15)
    b.band('阅读提示','本册看项目价值与亮点；02技术报告解释机制；08作品说明书逐步说明操作。')

    b.page('02  核心流程','导入要校对，调课要看清周次。',
        '两条最常用的路径：先把个人课表带进来，再把临时通知准确落到课程与周次。')
    b.screen('import',L,151,174,'图2  导入草稿：可以修正或删除，底部明确提示整表替换。')
    b.screen('notice',226,151,174,'图3  通知提案：展示原文、前后差异及“仅第11周”。')
    b.text('先看字段',418,166,141,11.5,bold=True,color=RED)
    b.text('课程、教师、星期、节次、周次、地点逐项核对。识别不清的内容不自动补齐。',418,192,141,9.6,16)
    b.text('再看范围',418,301,141,11.5,bold=True,color=RED)
    b.text('“仅第11周”不扩成整学期。其他周次继续保留原安排。',418,327,141,9.6,16)
    b.text('最后确认',418,420,141,11.5,bold=True,color=RED)
    b.text('导入确认会替换整张课表；调课确认只应用选中提案。两种操作分开。',418,446,141,9.6,16)
    y=b.paragraph('调课后，结果要能回查',
        '保存结果提供对应周入口，变化课程带标记；部分成功时只重试未完成项，避免重复拆课。撤销在有效窗口内按整项处理，并检查课程是否已被后续修改。',L,588,CW)
    b.text('图中Java课程及第11周为集成验证用例，用于解释交互与限定范围，不是学生个人课表或本次云端写入记录。',L,y,CW,9.3,15,color=GRAY)
    b.band('亮点一','把“模型理解了什么”和“最终写入什么”分开展示，便于学生核对和恢复。')

    b.page('03  AI与规则的分工','AI理解情况，规则安排时间。',
        '适合模型的部分交给语义理解；日期、可用空档、课程冲突与保存由程序处理。')
    b.screen('constraints',L,151,177,'图4  约束草稿：每条限制保留原话依据，可先修改。')
    b.screen('preview',230,151,177,'图5  规则预览：安排次数、总时长与已知冲突分开展示。')
    b.text('01  说情况',425,162,134,10.8,bold=True,color=TEAL)
    b.text('说明目标、频次、弱项和不可用时段。该落点不发送整份课表。',425,187,134,9.5,15.8)
    b.text('02  核约束',425,292,134,10.8,bold=True,color=TEAL)
    b.text('AI附原话，学生核对。无法理解的限制先澄清，不静默放宽。',425,317,134,9.5,15.8)
    b.text('03  看预览',425,423,134,10.8,bold=True,color=TEAL)
    b.text('换排不重复请求模型；保存后本机重开，并在课表中独立列出。',425,448,134,9.5,15.8)
    b.flow(['AI提取\n自然语言约束','学生核对\n保留原话依据','规则检查\n日期与冲突','本机保存\n计划快照'],y=599,h=55)
    b.text('计划不计正式课程数；课程变化或目标删除时保留快照与提示，不自动重排。今日简报、目标日、校历、体测计算和规则排程属于规则工具，不计作模型能力。',L,674,CW,9.5,15.5)
    b.band('亮点二','换排复用已核对约束，减少重复调用；预览不等于已保存，结果与正式课程分开。')

    b.page('04  问答、技术与成果','能回到出处，也能看清边界。',
        '问答服务于核查，练习服务于表达；材料中的技术记录与模型效果分别说明。')
    b.screen('answer',L,151,174,'图6  升学问答：年份、适用地区、解释与原文出处分层显示。')
    x,w=233,326
    y=b.paragraph('资料问答与讲解练习',
        '部门与升学问答限定已收录资料，展示来源、年份和范围；资料不足时明确缺失，不判断录取资格。讲解练习支持三轮与一次重答，复制只含原答和已返回反馈。',x,151,w)
    y=b.paragraph('关键技术怎样落地',
        '原生TypeScript / WXML / WXSS承载交互；微信云开发负责本人课程与公开资讯；调课采用限定周次事务和幂等；AI网关处理模型适配、审核、限流、预算与记账。第三方模型及审核是外部依赖。',x,y,w)
    y=b.paragraph('现有成果，按证据读',
        '历史完整仓库1025项回归及类型检查有记录。源码子包独立安装、类型检查与构建已有验证；演示视频采用负责人确认的原文件。模拟器固定响应不代替真实模型或真机验收。',x,y,w)
    b.paragraph('图6应该怎么看',
        '先看范围卡中的年份和地区，再核查解释所引用的原文。固定响应截图用来展示核查路径，不能据此认定政策已更新或回答已经过独立效果验收。',x,455,w)
    b.table(['需要说明的项目','本版如实列示'],[
        ['历史与基础项目','无往届参赛、正式发表或获奖记录；2026年10月至11月为内部迭代。非现成作品改包装，通用依赖与第三方服务不算原创。'],
        ['尚待验证','独立AI质量和8秒时延门槛历史未通过；320独立复跑、真机及部分键盘、分享、安全区交互未全面覆盖。'],
    ],y=588,widths=[111,412],font=9.1)
    b.band('本版状态','仅完成本地材料准备；无新增真实AI或云写入，未上传网盘、发布视频或提交赛事。')
    return b.finish()


def technical():
    b=Book('岭南小栈-技术报告.pdf','技术报告',6)
    b.page('01  系统架构','确认边界，贯穿输入到写入。',
        '架构图为机制示意：四个页面入口共用业务规则，三类云函数承担不同职责。')
    layers=[
        ('原生客户端','今天 / 课表 / 学习 / 校园','TypeScript · WXML · WXSS；输入、草稿、确认与状态反馈'),
        ('确定性规则','日期 · 周次 · 节次 · 空档 · 冲突','规则排程与本机快照；一次性导航意图不触发自动AI请求'),
        ('微信云函数','timetable  /  ai  /  newsSync','本人课程事务 / 审核与模型网关 / 公开资讯同步'),
        ('数据与外部依赖','本人课程与设置 / 来源资料 / 第三方服务','微信上下文确定身份；模型、审核及资料来源分别管理'),
    ]
    for i,(head,sub,desc) in enumerate(layers):
        yy=151+i*82
        b.rect(L,yy,111,64,INK if i==0 else TEAL,radius=4)
        b.text(head,L+12,yy+20,90,11.2,color='#FFFFFF',bold=True)
        b.rect(156,yy,403,64,LIGHT,radius=4)
        b.text(sub,169,yy+8,378,11.2,bold=True)
        b.text(desc,169,yy+32,378,9.3,15)
        if i<3:b.arrow(355,yy+66,355,yy+79,TEAL)
    b.diagram('layered system architecture')
    b.table(['模块','输入与输出','责任边界'],[
        ['timetable','导入文件 / 课程变更 → 草稿、课程与事务结果','校验本人身份、原快照与操作编号'],
        ['ai','非结构化输入 / 有限资料 → 带约束或出处的草稿','审核、限流、预算、记账、输出守门'],
        ['newsSync','已配置公开栏目 → 来源、日期、同步状态','不等同已完成全站或实时采集'],
    ],y=506,widths=[91,228,204],font=9.1)
    b.band('关键约束','客户端不能指定他人归属；密钥仅在云端。第三方模型与审核的数据流不能写成“全留微信”。')

    b.page('02  导入数据路径','草稿可修改，替换必须再确认。',
        'Excel与截图走不同解析入口，最终统一到同一套课程字段与人工核对边界。')
    b.flow(['微信聊天Excel\n或学生上传截图','解析 / 识别\n形成课程草稿','逐项修改核对\n允许删除与放弃','明确覆盖范围\n再确认整表替换'],y=151,h=58)
    b.screen('import',L,237,180,'图1  导入正文局部：解析完成与保存成功是两个状态。',crop=(0,.09,1,1))
    x,w=239,320
    y=b.paragraph('字段统一，但不补猜',
        '课程名、教师、星期、节次、周次、地点进入可编辑草稿。无法识别的内容留给学生核对；不能把推测值直接当成已确认课表。',x,237,w)
    y=b.paragraph('覆盖范围必须可见',
        '确认导入会替换已有课程，包括手工新增或修改。学生可在草稿阶段继续修正、删除或放弃；解析阶段不写入课程。',x,y,w)
    y=b.paragraph('服务端再做身份校验',
        'timetable从微信上下文获取openid，按本人范围读写，不信任客户端传入的归属字段。云环境、集合权限和服务配置需要单独部署与验证。',x,y,w)
    b.screen('import',250,480,290,'同图局部放大：确认前说明会覆盖已有课程。',crop=(.045,.80,.955,.965))
    b.table(['检查层','应确认什么'],[
        ['草稿与写入','字段合法且可修正；用户确认替换后，按本人身份保存'],
        ['独立复现','历史虚构13条课程解析成功，不代表真实识别准确率或云保存已验收'],
    ],y=638,widths=[100,423],font=8.7)

    b.page('03  限定周次事务','第11周改变，其他周保持原样。',
        '以下使用截图中的虚构Java课程演示拆分机制；示意数据不表示本轮进行了真实写入。')
    b.text('机制示意：原课程包含第1至18周，本次仅修改第11周。',L,151,CW,10.2,bold=True)
    rows=[('变更前原课',set(range(1,19)),TEAL),('变更后原课',set(range(1,19))-{11},TEAL),('新增拆课',{11},RED)]
    xx0=144;cell=22;gap=1
    for ri,(label,weeks,col) in enumerate(rows):
        yy=189+ri*43
        b.text(label,L,yy+6,100,9.4,bold=True)
        for week in range(1,19):
            xx=xx0+(week-1)*(cell+gap)
            b.rect(xx,yy,cell,26,col if week in weeks else LIGHT,radius=2)
            b.text(str(week),xx+3,yy+6,20,8.4,color='#FFFFFF' if week in weeks else '#9BA7AD')
    b.diagram('week-scoped course split, weeks 1-18')
    b.text('原课保留其余周的周三3-4节 / B604；拆课仅第11周，周五5-6节 / A302。全周覆盖时原位修改。',L,327,CW,9.5,15)
    b.screen('notice',L,379,175,'图2  确认前：原文、差异和周次均可核对。',crop=(0.035,0.20,0.965,0.735))
    x,w=234,325
    y=b.paragraph('一起提交，避免半套状态',
        '课程变更与重试凭据事务保存，服务端核对微信身份、原始快照和稳定操作编号。重复请求不重复拆课。',x,379,w)
    y=b.paragraph('部分成功，只重试未完成项',
        '成功结果保留，重试范围限定未完成项，不能重新对全部课程执行；撤销在有效窗口内按整项处理，并检查是否被后续修改。',x,y,w)
    b.flow(['校验身份\n快照与编号','事务保存\n课程与凭据','返回逐项结果\n定位对应周'],x=L,y=649,w=CW,h=54)
    b.band('为什么这样做','限制影响范围并保护重试和撤销；模型解析仍可能出错，因此确认前保留原文与差异。')

    b.page('04  计划与异步状态','语义约束先确认，再做确定性排程。',
        '用可重复计算的规则处理时间；用明确的请求状态保护学生刚修改的输入。')
    b.flow(['情况与目标\n发送语义输入','AI约束草稿\n附连续原话','学生核对\n修正或澄清','规则排程\n读取当前课表'],y=151,h=54)
    b.screen('constraints',L,234,169,'图3  约束的原话依据。整份课表不随此请求发送。')
    x,w=230,329
    y=b.paragraph('确定性检查项',
        '规则检查日期、过去时段、课程冲突、不可用时段与时长。理解不清时先澄清；换排复用已核对约束，不再请求模型。',x,234,w)
    y=b.paragraph('保存的是本机计划快照',
        '计划与正式课程分开展示、不计课程数。目标删除、计划过期、新课程冲突或无法对应学期时保留快照与提示，不自动重排。',x,y,w)
    y=b.paragraph('旧响应失效，写入时锁定',
        '修改通知或放弃提案后使旧请求失效，迟到响应不能恢复旧提案。应用变更期间锁定原文与重新识别入口，避免解析与写入交错。',x,y,w)
    b.table(['事件','对应的状态保护'],[
        ['输入新通知','旧提案失效，等待重新识别'],
        ['正在应用','锁定原文与重新识别入口'],
        ['迟到响应返回','忽略失效响应，不恢复旧提案'],
    ],x=x,y=483,widths=[103,226],font=8.7)
    b.flow(['输入A → 请求A','修改为输入B\n使A失效','A迟到返回\n不得回填B'],y=652,h=54)
    b.band('故障处理','模型不可用时保留原输入，可手动使用基础规则；不静默放宽限制，也不自动重新请求。')

    b.page('05  AI网关与出处','回答有来源，调用有统一入口。',
        '有限资料检索不能消除误答；资料范围、审核、额度和失败分类需要同时可解释。')
    b.flow(['用户问题','输入审核\n限流 / 额度','有限资料检索\n模型适配','输出审核\n引用与范围守门'],y=151,h=54)
    b.screen('answer',L,232,174,'图4  适用年份、解释与原文依据。截图中的内容仅作界面展示。')
    x,w=232,327
    y=b.paragraph('答案必须能回到已收录资料',
        '部门与升学问答展示来源、年份和适用范围。缺少报名时间、联系方式或进度时直接说明缺失，无法核对时退回原文，不判断录取资格。',x,232,w)
    y=b.paragraph('失败分类与草稿恢复',
        '模型不可用、内容拒绝、额度不足、内部错误分别反馈。保留已输入内容或重试入口；练习反馈未返回时保留原答，复制不补造评价。',x,y,w)
    y=b.paragraph('成本和接收方要区分',
        'AI网关统一做限流、月预算、用量记账和失败分类。第三方模型及审核服务由服务端连接；内部预算或估算不能代替服务商账单。',x,y,w)
    b.text('今日简报、目标日、校历、体测和规则排程不是新增AI能力；AI辅助编程也不算产品内AI效果。',x,y,w,9.2,15,color=GRAY)
    b.table(['核查点','输出应能回答的问题'],[
        ['范围','年份、地区与问题背景是否匹配'],
        ['原文','引用条目是否支持这条解释'],
        ['缺失','无依据部分是否明确说明缺失'],
    ],x=x,y=500,widths=[78,249],font=8.7)
    b.table(['依赖','配置责任与边界'],[
        ['云资源','AppID权限、云函数、数据库集合及规则，由维护者配置'],
        ['外部模型 / 审核','密钥仅放服务端环境变量；不写入客户端、Git、截图或提交包'],
    ],y=653,widths=[113,410],font=8.8)

    b.page('06  验证与复现','每一种证据，只回答对应的问题。',
        '源码冻结 0bc57424f149704131ed316e972df228e6c63900；本轮只制作材料，没有新业务调用。')
    end=b.table(['证据层级','已有记录','不能扩写成'],[
        ['历史仓库回归','1025项回归与类型检查通过记录','本轮重新跑完全套，或子包带完整tests'],
        ['源码子包','337个载荷文件；独立干净安装、类型检查与构建','云端部署、模型质量或真机验收'],
        ['原生集成截图','2026-11-14；基础库3.17.2；iPhone模拟器；虚构数据、固定响应','手机真机、真实模型效果、真实云写入'],
        ['视频与校验','负责人确认原视频；07绑定其余七项SHA256','本轮重新审查视频内容或形成新评测'],
        ['尚待完成','独立质量 / 8秒门槛历史未通过；320与真机等未全覆盖','通过调整材料或删除失败样本变为通过'],
    ],y=151,widths=[98,224,201],font=9.0)
    y=b.title('独立安装与构建：在解压的源码根目录执行',L,end+20,CW,12)
    b.rect(L,y+9,CW,76,INK,radius=5)
    b.text('Node.js 22或以上\nnpm ci --ignore-scripts\nnpm run typecheck  →  npm run build',L+14,y+18,CW-28,10,17,color='#FFFFFF')
    y=y+102
    b.text('在微信开发者工具导入dist。本地构建不部署云函数；真实能力还需维护者的AppID、云资源及服务端配置。源码子包排除了真实学生课表夹具、完整tests、私人配置、密钥、依赖和缓存。',L,y,CW,9.4,15)
    b.text('核查入口：docs/review/lingnan-ui-integration-2026-11-14.md；原生证据目录及其README；docs/competition/submission-latest/package-validation.json；源码ZIP内SOURCE-MANIFEST.json。仓库地址 github.com/Iskuyal/lingnan-xiaozhan，访问权限以维护者设置为准。',L,y+66,CW,8.6,14)
    b.flow(['07外层校验\n核对七项文件','源码内部清单\n核对载荷哈希','源码来源\n固定提交与生成说明'],y=648,h=53)
    b.band('后续验证','冻结未调参新题，分别观察正确性、引用支持、降级、耗时及成本；不把材料校验当成效果验证。')
    return b.finish()


def manual():
    b=Book('岭南小栈-作品说明.pdf','作品说明书',8)
    b.page('a  项目说明 · 导航','第一次打开，从今天与课表开始。',
        '面向在校学生的参赛原型；无需教务系统账号密码。以下界面均为原生模拟器记录。')
    b.screen('home',L,151,177,'图1  今天页：先看下一节，再进入课表或常用功能。')
    x,w=236,323
    y=b.step(1,'先看是否已有课表','已导入时看下一节和今日安排；无课表先导入。读取失败与今日无课不同，不要把网络错误当成没有课程。',x,151,w)
    y=b.step(2,'用底部四个入口切换','今天看安排；课表核对与维护；学习管理目标、计划及问答练习；校园查有来源的部门、校历和资讯。',x,y,w)
    y=b.step(3,'先核对，再确认保存','AI识别和解析结果都是草稿。课程写入必须主动确认；不要把预览页、未保存状态或模型回答当成已生效安排。',x,y,w)
    b.paragraph('先确认体验前提',
        '本包不附通用账号、生产密钥或长期体验二维码。云端能力由维护者配置。\n导入演示先用专用或空白账号，避免替换正在使用的个人课表。',x,414,w,size=9.8)
    b.table(['阅读任务','位置'],[
        ['a 项目与操作主线','第1至2页'],['b 微信与AI能力','第3至6页'],
        ['c 创新点 / d 技术实现','第6页 / 第7页'],['e 成果 / f 历史 / g 落地','第8页'],
    ],y=596,widths=[244,279],font=9)

    b.page('a  导入与课程维护','从微信聊天选文件，逐项核对草稿。',
        '选择文件 → 核对课程 → 保存课表。先使用专用或空白体验账号，避免覆盖正在使用的个人课表。')
    b.screen('guide',L,151,174,'图2  文件先发送至微信聊天，再回小程序选择。')
    b.screen('import',226,151,174,'图3  草稿可修正或删除；确认按钮提示整表替换。')
    x,w=418,141
    y=b.step(1,'准备文件','教务系统导出的Excel先发到微信聊天；也可拍照或选择课表截图。',x,156,w,size=9.2)
    y=b.step(2,'核对六类字段','课程、教师、星期、节次、周次、地点。识别不清时修改或删除。',x,y,w,size=9.2)
    y=b.step(3,'看覆盖提示','保存会覆盖已有课，包括手工课程；不合适就放弃本次导入。',x,y,w,size=9.2)
    y=b.table(['后续操作','怎么做与怎么检查'],[
        ['查看课表','切换对应周或日视图，检查完整12节及周次；时刻来自个人作息设置，不用猜测。'],
        ['维护课程','进入课程详情修改，检查必填项和周次；保存后再回课表核查结果。'],
        ['文件 / 字段失败','检查是否已发送到微信聊天；修正具体字段。导入解析不等于已经写课。'],
    ],y=576,widths=[104,419],font=9.2)
    b.text('此操作使用微信文件选择与云端解析能力；没有代登教务系统。',L,y+9,CW,9.3,15,color=GRAY)

    b.page('b  微信与AI · 通知调课','先读差异，只把通知应用到指定周。',
        '示例是第11周Java课程调整；原文、周次、时间与地点都需要学生逐项核对。')
    b.screen('notice',L,151,184,'图4  提案确认前：看原文、仅第11周和前后变化。')
    x,w=244,315
    y=b.step(1,'粘贴通知并识别','打开课表助手，输入班群通知。核对匹配课程和适用周次；范围不明确时先澄清。',x,151,w)
    y=b.step(2,'逐项修改并选择','检查时间、地点和周次，只选择要应用的项目。确认前不写课程。',x,y,w)
    y=b.step(3,'应用后回对应周','查看结果和变化标记；其他周保持原样。部分成功时仅重试未完成项。',x,y,w)
    y=b.step(4,'需要恢复时整项撤销','在有效窗口内撤销，仍需通过后续修改检查；不能把已改过的课程强行回滚。',x,y,w)
    b.screen('undo',L,600,210,'图5  撤销后的课程结果（局部放大）。',crop=(.045,.29,.955,.54))
    b.paragraph('输入变了，旧提案就失效',
        '修改通知后需要重新识别；迟到响应不能回填旧结果。写入期间原文与识别入口锁定，等待逐项结果后再操作。',299,603,260,size=9.5)

    b.page('b  AI约束与规则计划','说清可用时间，核对后再看排程。',
        '目标与情况 → 约束草稿 → 规则预览 → 本机保存。换排复用已核对限制，不重复调用模型。')
    b.screen('constraints',L,151,178,'图6  核对约束：模型草稿附原话，每条可以修改。')
    b.screen('preview',232,151,178,'图7  预览安排：次数、总时长、已知冲突分别检查。')
    x,w=428,131
    y=b.step(1,'输入情况','先选目标，再说明每次时长、频次、弱项和不可用时间。',x,155,w,size=9.1)
    y=b.step(2,'核对原话','提取有误先修改；无法理解的限制先澄清，不自动放宽。',x,y,w,size=9.1)
    y=b.step(3,'确认预览','检查目标、周、安排次数、总时长和冲突；预览尚未保存。',x,y,w,size=9.1)
    b.table(['状态','使用时注意'],[
        ['保存与重开','只存本机；在对应周课表中独立列出，不计入正式课程数。'],
        ['目标删了或课程变了','保留原计划快照和提示，不自动重排；重新核对后再安排。'],
        ['AI未返回 / 不可用','保留情况输入，可稍后主动再试或手动用基础规则；不会自动重发。'],
    ],y=603,widths=[123,400],font=9.1)

    b.page('b  有限资料问答','先看适用范围，再回到原文核查。',
        '部门与升学问答只基于收录资料；年份、地区、出处及未收录范围都影响能否使用答案。')
    b.screen('answer',L,151,188,'图8  回答页：先读年份与地区，再看解释和原文依据。')
    x,w=246,313
    y=b.step(1,'提出具体问题','从校园部门或学习中的升学入口提问；说明要查的事项和适用背景。',x,151,w)
    y=b.step(2,'先核对范围卡','检查年份、地区和已收录范围。截图中2026年内容是归档用例，不代表本次重新核实的报名政策。',x,y,w)
    y=b.step(3,'对照引用与原文','检查解释引用的条目是否支持结论。关键日期、联系方式与报名要求仍应回原文确认。',x,y,w)
    y=b.step(4,'资料缺失就停在缺失','没有来源时不补猜，不把解释当成录取资格判断；可回到原文或相应单位公开渠道。',x,y,w)
    b.flow(['问题与背景','已收录资料\n有年份与范围','回答与引用\n回到原文核对'],y=628,h=55)
    b.band('使用界限','有限资料问答不能保证消除误答；过期资料、缺失信息和模型质量需按实际证据判断。')

    b.page('b  讲解练习 / c  创新点','反馈帮助改表达，原答始终保留。',
        '选择材料并核对 → 三轮作答 → 一次重答 → 复制已有记录；不是学校评分或能力认证。')
    b.screen('feedback',L,151,177,'图9  已返回反馈：引用核对、是否回应和待验证保留。')
    x,w=236,323
    y=b.step(1,'选择材料，先看完整内容','选材料后核对事实、约束与待验证部分；不能把练习材料中的设想当成本项目成果。',x,151,w)
    y=b.step(2,'作答并等待反馈','每轮保留原答，检查引用和反馈是否对应。未返回时可停止等待并保留回答，不补写不存在的评价。',x,y,w)
    y=b.step(3,'复盘与一次重答','按问题修改表达；复制原答、已返回反馈、复盘和重答。未返回的内容不会被补造进记录。',x,y,w)
    b.screen('pending',249,388,288,'图10  等待反馈局部：反馈未返回，原答已保留。',crop=(.04,.35,.96,.57))
    b.table(['c 创新点','落在什么具体动作上'],[
        ['限定周次而非笼统改课','原文、范围和差异可核对；幂等重试与撤销有保护'],
        ['语义理解与规则执行分开','约束附原话，换排不丢约束，计划与课程分开'],
        ['结果可回查，失败留住输入','定位对应周；保留草稿、原答和已经返回的内容'],
        ['资料范围能看到','来源、年份和缺失信息不藏起来；不作首创或效率比例宣称'],
    ],y=578,widths=[167,356],font=9.0)

    b.page('d  技术实现与运行','先完成本地构建，再配置云端能力。',
        '“可安装构建源码子包”与“已部署且有权限体验”是两个需要分别检查的状态。')
    b.flow(['原生页面\n输入 / 校对 / 确认','规则模块\n日期 / 冲突 / 排程','云函数\n本人课程 / AI / 资讯'],y=151,h=56)
    b.table(['组件','职责与数据边界'],[
        ['timetable','Excel解析、本人课程与设置、限定周次事务、幂等重试和撤销。身份来自微信上下文。'],
        ['ai','内容审核、模型适配、有限资料检索与输出守门；统一限流、预算和记账。外部服务独立说明。'],
        ['newsSync / 本机','资讯保留来源日期与同步状态；目标和规则计划存本机，与正式课程分开。'],
    ],y=232,widths=[112,411],font=9.4)
    b.text('先进入解压后含package.json的“源代码”目录，再执行下列命令。外层赛事ZIP和生成后的dist目录都不是安装命令的工作目录。',L,395,CW,9.5,15)
    y=446
    b.title('本地运行：Node.js 22或以上',L,y,CW)
    b.rect(L,y+28,CW,78,INK,radius=5)
    b.text('npm ci --ignore-scripts\nnpm run typecheck\nnpm run build',L+15,y+36,CW-30,10.4,20,color='#FFFFFF')
    y=b.paragraph('用微信开发者工具导入生成的dist',
        '真实云端功能仍需团队AppID权限、timetable / ai / newsSync云函数、数据库集合与规则、模型及审核环境变量。本地构建不执行部署，也不会获得跨账号体验权限。',L,571,CW)
    b.text('04文件名为“完整源码”，实际交付为含337个载荷文件的可安装构建源码子包；排除了真实学生课表夹具、完整tests、密钥、私人配置、依赖、缓存和dist。子包不承诺复现完整仓库1025项测试。',L,y,CW,9.4,15)
    b.band('保护数据','体验先用专用或空白账号；不要向材料或客户端填入生产密钥。源码清单与来源见SOURCE-MANIFEST.json。')

    b.page('e 成果 / f 历史 / g 落地','把已完成与待验证分开看。',
        '本包是本地准备成果；材料更新不代表新增模型效果、真机验收或正式提交回执。')
    end=b.table(['e 成果与验证','记录范围及解释'],[
        ['已有实现','四个原生入口、导入核对、限定周次调课、AI约束与规则计划、有限资料问答及练习记录。'],
        ['技术记录','历史1025项回归与类型检查；子包独立安装、类型检查、构建及虚构13条课程解析记录。'],
        ['界面与视频','本册截图来自2026-11-14模拟器，虚构数据 / 固定响应，真实AI和云写入均0。原视频采用负责人确认文件，不重新审看或转码。'],
        ['待验证限制','独立质量和8秒时延门槛历史未通过；320、真机及部分键盘、分享、安全区未全覆盖；无真实学生效果或增长数据。'],
    ],y=151,widths=[112,411],font=9.0)
    y=b.paragraph('f  历史与资料来源',
        '无往届参赛、正式发表或获奖记录；2026年10月至11月为本项目内部迭代。非现成项目包装参赛。学校、部门、资讯和政策保留来源与日期；第三方模型、审核、云开发与解析依赖不写成团队原创或官方合作。',L,end+20,CW,size=9.5)
    y=b.title('g  落地规划：以下为后续计划',L,y,CW,12)+10
    b.flow(['先确认权限\n告知与删除途径','小范围验证\n校对与失败原因','新题独立评估\n质量 / 耗时 / 成本'],y=y,h=54)
    b.text('试点前明确数据接收方、保留期限、删除方式和学校支持范围；观察校对耗时、修正量与再次使用意愿。没有验证付费模式，推广或收费由实际试点和成本结果决定，不预填增长比例。',L,y+72,CW,9.3,15)
    b.title('常见情况与恢复动作',L,566,CW,11.5)
    b.table(['遇到的情况','下一步'],[
        ['课程读不到','先重试读取；未确认数据前，不判断“今天没课”。'],
        ['AI不可用','保留输入，主动重试或改用基础规则，不自动反复请求。'],
        ['提交链接未填','网盘作品链接与公开视频地址尚待提供，本地包不能替代在线字段。'],
    ],y=590,widths=[114,409],font=8.7)
    b.band('八项交付','01介绍、02技术、03视频、04源码、05运行、06反馈、07校验、08本说明书；无重复DOCX。')
    return b.finish()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--only',choices=['introduction','technical','manual','all'],default='all')
    args=parser.parse_args()
    builders={'introduction':introduction,'technical':technical,'manual':manual}
    records=[]
    for name,build in builders.items():
        if args.only in (name,'all'):
            result=build(); records.append(result)
            print(json.dumps({k:v for k,v in result.items() if k!='pageDetails'},ensure_ascii=False))
    layout=SCRATCH / ('layout-records.json' if args.only=='all' else f'layout-{args.only}.json')
    layout.write_text(json.dumps(records,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')


if __name__=='__main__':
    main()
