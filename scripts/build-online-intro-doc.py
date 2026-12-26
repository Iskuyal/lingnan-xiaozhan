"""Build the standalone online-importable Project Introduction Document (DOCX + self-contained HTML + Markdown).

Strictly follows the 7 mandatory submission-form requirements:
  (1) 项目详情及使用方式
  (2) 项目的亮点
  (3) AI测试技术落地使用情况概述
  (4) 项目中涉及的关键技术
  (5) 项目相关的图片/照片
  (6) 项目之前是否发表过或获奖，请说明
  (7) 若项目是在其他项目基础上优化，请说明优化部分

Outputs to: submission-output/national-20261225/作品介绍文档-在线导入版/
"""
from __future__ import annotations

import argparse
import base64
from html import escape
import json
import os
from pathlib import Path
import shutil

import docx
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Inches, Pt, RGBColor
import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / 'submission-output/national-20261225/作品介绍文档-在线导入版'
IMG_DIR = OUT_DIR / 'images'
PDF_TECH = ROOT / 'submission-output/national-20261225/files/02_岭南小栈技术报告.pdf'
PC_CAP = ROOT / 'artifacts/verify/plancraft-showcase-20261224'
RC1_CAP = ROOT / 'submission-output/rc1-final/capture'
DEFAULT_LIVE_SHOTS = (
    Path(os.environ['LN_LIVE_SHOTS_DIR'])
    if os.environ.get('LN_LIVE_SHOTS_DIR')
    else ROOT / 'artifacts/verify/national-live-shots'
)

RED_HEX = 'C41C23'
TEAL_HEX = '146D63'
INK_HEX = '1D1D1F'
SLATE_HEX = '42474F'
GRAY_HEX = '6E6E73'
LIGHT_HEX = 'F5F5F7'
RED_SOFT_HEX = 'FDF2F2'
TEAL_SOFT_HEX = 'EDF5F3'
CODE_BG_HEX = 'F4F6F9'

COMMIT_FULL = '326415db7a6b9488830f9e075a09e3672c93c94c'
COMMIT_SHORT = COMMIT_FULL[:8]


def extract_diagrams_and_images(live_shots_dir: Path) -> dict[str, Path]:
    """Export 240-DPI vector diagrams from 02_岭南小栈技术报告.pdf and copy 12 native screenshots."""
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    paths: dict[str, Path] = {}

    with pymupdf.open(str(PDF_TECH)) as doc:
        # Page 1: 4-layer architecture diagram (outer box Rect(36, 125.4, 559.3, 371.4))
        p1 = doc[0]
        clip_arch = pymupdf.Rect(32, 121, 563, 376)
        p_arch = IMG_DIR / '00_system_architecture.png'
        p1.get_pixmap(dpi=240, clip=clip_arch).save(str(p_arch))
        paths['arch'] = p_arch

        # Page 2: 3-zone data isolation diagram (outer box Rect(36, 289.0, 559.3, 467.0))
        p2 = doc[1]
        clip_iso = pymupdf.Rect(32, 285, 563, 471)
        p_iso = IMG_DIR / '00_data_isolation.png'
        p2.get_pixmap(dpi=240, clip=clip_iso).save(str(p_iso))
        paths['isolation'] = p_iso

        # Page 3: AI Fail-Closed & cost governance pipeline (outer box Rect(36, 125.4, 559.3, 239.4))
        p3 = doc[2]
        clip_ai = pymupdf.Rect(32, 121, 563, 244)
        p_ai = IMG_DIR / '00_ai_pipeline.png'
        p3.get_pixmap(dpi=240, clip=clip_ai).save(str(p_ai))
        paths['ai_pipe'] = p_ai

    copy_map = {
        'home_search': (PC_CAP / '01b-home-local-search.png', '01_home_local_search.png'),
        'timetable_demo': (live_shots_dir / 'timetable-demo.png', '02_timetable_demo.png'),
        'notice_proposal': (live_shots_dir / 'notice-proposal.png', '03_ai_notice_proposal.png'),
        'tools_slots': (live_shots_dir / 'tools-multi-peer.png', '04_30bit_free_slots.png'),
        'dashboard_kpi': (PC_CAP / '03-dashboard-kpi.png', '05_study_dashboard_heatmap.png'),
        'tasks_quadrant': (PC_CAP / '06-tasks-quadrant.png', '06_tasks_quadrant.png'),
        'notes_convert': (PC_CAP / '09-notes-convert-todo.png', '07_class_notes_convert.png'),
        'poster_rich': (live_shots_dir / 'poster-rich.png', '08_canvas_poster.png'),
        'lost_found': (RC1_CAP / 'lost-found-publish.png', '09_lost_found_layered.png'),
        'ai_trust': (RC1_CAP / 'campus-ai-trust.png', '10_ai_trust_cost_ledger.png'),
        'recycle_bin': (PC_CAP / '12-recycle-bin.png', '11_recycle_bin_30days.png'),
        'ai_privacy': (PC_CAP / '14-ai-privacy.png', '12_ai_privacy_controls.png'),
    }
    for key, (src, dst_name) in copy_map.items():
        dst = IMG_DIR / dst_name
        if src.is_file():
            if src.resolve() != dst.resolve():
                shutil.copy2(src, dst)
        elif not dst.is_file():
            raise FileNotFoundError(f'缺少配图: {src}（可通过 --live-shots 或 LN_LIVE_SHOTS_DIR 指定目录）')
        paths[key] = dst
    return paths


# ===== Structured Content (single source of truth for DOCX, HTML, and Markdown) =====

GALLERY_PAIRS = [
    (
        ('home_search', '图 1  今天首页：0 云调用本机全文检索与智能分诊'),
        ('timetable_demo', '图 2  周课表：零门槛本机演示课表与分节次网格'),
    ),
    (
        ('notice_proposal', '图 3  AI 班群调课：限定第 12 周改地点提案（附原文依据）'),
        ('tools_slots', '图 4  课表工具箱：30 位无隐私空档口令与多人空闲热力'),
    ),
    (
        ('dashboard_kpi', '图 5  学习效率看板：周报环比、连续学习天数与月度热力图'),
        ('tasks_quadrant', '图 6  跨课程作业与四象限：紧急重要分拣与待办统筹'),
    ),
    (
        ('notes_convert', '图 7  轻量课堂笔记：按行拆分要点一键转为课程作业待办'),
        ('poster_rich', '图 8  原生 Canvas 2D 海报：三套品牌配色课表壁纸导出'),
    ),
    (
        ('lost_found', '图 9  失物招领发布：公开线索与私密核验特征双集合隔离'),
        ('ai_trust', '图 10  AI 透明与成本看板：真实月账本 ¥0.04 / ¥50.00 与 Fail-Closed'),
    ),
    (
        ('recycle_bin', '图 11  30 天本机回收站：六类数据防误删与一键恢复'),
        ('ai_privacy', '图 12  本机 AI 隐私控制：全局一键关断（0 云调用）与上下文开关'),
    ),
]

CODE_SNIPPETS = [
    (
        '关键代码 1：云数据库限定周次原子拆周事务与幂等撤销（cloudfunctions/timetable/scoped.ts）',
        """const result = await context.db.runTransaction(async (tx) => {
  const receiptDoc = tx.collection(context.collection).doc('notice-receipt-' + key);
  const previous = await maybe(receiptDoc);
  if (previous !== null) { // 幂等重试：校验操作指纹、撤销态与批次一致
    const receipt = receiptOf(previous, owner);
    if (receipt.fingerprint !== fingerprint) throw new Error('操作编号对应另一份提案');
    await checkBatch(tx, context, owner, receipt.batch);
    await unchanged(tx, context, receipt);
    return { ok: true, id, operationId: token, repeated: true };
  }
  const kept = all.filter((week) => !weeks.includes(week)); // 保留其余未变动周次
  const after = kept.length === 0 ? { ...before, ...target, updatedAt: now }
    : { ...before, weeks: kept, weeksRecognized: true, weekText: weekText(kept), updatedAt: now };
  const created = kept.length > 0 ? { ...before, ...target, id: 'tc_' + key.slice(0, 24) } : null;
  if (head !== null) await tx.collection(col).doc(headId).set({ data: { ...clean(head), scopedRevision: token } });
  await originalDoc.set({ data: after });
  if (created !== null) await tx.collection(col).doc('notice-course-' + key).set({ data: created });
  await receiptDoc.set({ data: { kind: 'scoped-change', fingerprint, before, after, created, reverted: false } });
  return { ok: true, id, operationId: token, repeated: false };
});""",
    ),
    (
        '关键代码 2：零课名泄露的 30 位工作日忙闲位掩码编码（miniprogram/services/timetable/tools.ts）',
        """export function encodeBusyMask(courses: Course[], week: number): number {
  let mask = 0;
  for (const course of coursesForWeek(courses, clampWeek(week))) {
    if (course.weekday < 1 || course.weekday > 5) continue;
    for (const range of course.sectionRanges) {
      const firstSlot = Math.ceil(Math.max(1, Math.min(12, range.start)) / 2);
      const lastSlot = Math.ceil(Math.max(range.start, Math.min(12, range.end)) / 2);
      for (let slot = firstSlot; slot <= lastSlot; slot += 1) {
        mask = (mask | (1 << ((course.weekday - 1) * 6 + (slot - 1)))) >>> 0;
      }
    }
  }
  return (mask & 0x3fffffff) >>> 0; // 仅保留 30 位忙闲布尔位，不含姓名、课名或教室
}""",
    ),
    (
        '关键代码 3：纯前端认证加密备份与 AI 隐私零云拦截（miniprogram/services/crypto.ts & ai.ts）',
        """// crypto.ts：零外部依赖 PBKDF2-HMAC-SHA256 (4000轮) + SHA-256 CTR + Encrypt-then-MAC
const dk = pbkdf2Sha256(utf8ToBytes(pwd), salt, 4000, 64);
const cipherB64 = bytesToBase64(xorKeystream(utf8ToBytes(plainText), dk.subarray(0, 32), iv));
const macInput = utf8ToBytes(`ln-enc-v1|4000|${saltB64}|${ivB64}|${cipherB64}`);
const macB64 = bytesToBase64(hmacSha256(dk.subarray(32, 64), macInput));

// ai.ts：本机 AI 隐私总开关关闭时直接前端拦截，严格保持 0 云调用（保留只读透明看板）
if (action !== 'transparency' && action !== 'usage' && !isAiEnabled()) {
  return { ok: false, failureClass: 'invalid_request', message: AI_PRIVACY_DISABLED_MESSAGE,
    detail: 'client_ai_privacy_disabled', stage: 'privacy_disabled', warnings: ['privacy_disabled'], ... };
}""",
    ),
]


# ===== DOCX Styling Helpers =====

def set_cell_shading(cell, fill_hex: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>')
    tc_pr.append(shd)


def set_cell_margins(cell, top=80, bottom=80, left=120, right=120) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = OxmlElement('w:tcMar')
    for m, val in (('top', top), ('bottom', bottom), ('left', left), ('right', right)):
        node = OxmlElement(f'w:{m}')
        node.set(qn('w:w'), str(val))
        node.set(qn('w:type'), 'dxa')
        tc_mar.append(node)
    tc_pr.append(tc_mar)


def set_table_borders(table, color='DDE1E7', sz='4') -> None:
    tbl_pr = table._tbl.tblPr
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        f'<w:top w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:bottom w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:insideH w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/>'
        f'</w:tblBorders>'
    )
    tbl_pr.append(borders)


def set_table_borderless(table) -> None:
    tbl_pr = table._tbl.tblPr
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        '<w:top w:val="none"/><w:bottom w:val="none"/><w:left w:val="none"/>'
        '<w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>'
        '</w:tblBorders>'
    )
    tbl_pr.append(borders)


def style_run(run, size: float, bold: bool = False, color_hex: str = INK_HEX, font_name: str = '微软雅黑') -> None:
    run.font.name = font_name
    run._element.rPr.rFonts.set(qn('w:eastAsia'), font_name)
    run.font.size = Pt(size)
    run.bold = bold
    run.font.color.rgb = RGBColor.from_string(color_hex)


def add_heading_bar(doc: docx.Document, num: str, title: str) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(16)
    p.paragraph_format.space_after = Pt(6)
    p.paragraph_format.keep_with_next = True
    p_pr = p._p.get_or_add_pPr()
    p_bdr = parse_xml(f'<w:pBdr {nsdecls("w")}><w:bottom w:val="single" w:sz="12" w:space="4" w:color="{RED_HEX}"/></w:pBdr>')
    p_pr.append(p_bdr)
    r1 = p.add_run(f'({num}) ')
    style_run(r1, 14.5, bold=True, color_hex=RED_HEX)
    r2 = p.add_run(title)
    style_run(r2, 14.5, bold=True, color_hex=INK_HEX)


def add_subheading(doc: docx.Document, text: str) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(10)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.keep_with_next = True
    r = p.add_run('▎ ' + text)
    style_run(r, 11.2, bold=True, color_hex=TEAL_HEX)


def add_body(doc: docx.Document, text: str, space_after: float = 5) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = 1.45
    r = p.add_run(text)
    style_run(r, 10.0, color_hex=INK_HEX)


def add_bullet(doc: docx.Document, lead: str, body: str) -> None:
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Inches(0.22)
    p.paragraph_format.first_line_indent = Inches(-0.14)
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(3.5)
    p.paragraph_format.line_spacing = 1.42
    r0 = p.add_run('• ')
    style_run(r0, 10.0, bold=True, color_hex=RED_HEX)
    r1 = p.add_run(lead + '：')
    style_run(r1, 10.0, bold=True, color_hex=INK_HEX)
    r2 = p.add_run(body)
    style_run(r2, 9.8, color_hex=SLATE_HEX)


def add_callout(doc: docx.Document, title: str, body: str, fill_hex: str = TEAL_SOFT_HEX, accent_hex: str = TEAL_HEX) -> None:
    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    cell = tbl.cell(0, 0)
    set_cell_shading(cell, fill_hex)
    set_cell_margins(cell, top=110, bottom=110, left=160, right=150)
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_pr.append(parse_xml(
        f'<w:tcBorders {nsdecls("w")}>'
        f'<w:left w:val="single" w:sz="24" w:space="0" w:color="{accent_hex}"/>'
        '<w:top w:val="none"/><w:right w:val="none"/><w:bottom w:val="none"/>'
        '</w:tcBorders>'
    ))
    p = cell.paragraphs[0]
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.line_spacing = 1.42
    r1 = p.add_run(title + '\n')
    style_run(r1, 10.2, bold=True, color_hex=accent_hex)
    r2 = p.add_run(body)
    style_run(r2, 9.5, color_hex=INK_HEX)
    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(4)


def add_styled_table(doc: docx.Document, headers: list[str], rows: list[list[str]], col_widths_in: list[float]) -> None:
    tbl = doc.add_table(rows=1 + len(rows), cols=len(headers))
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(tbl)
    for j, h in enumerate(headers):
        cell = tbl.cell(0, j)
        cell.width = Inches(col_widths_in[j])
        set_cell_shading(cell, INK_HEX)
        set_cell_margins(cell, top=90, bottom=90, left=100, right=100)
        p = cell.paragraphs[0]
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        r = p.add_run(h)
        style_run(r, 9.0, bold=True, color_hex='FFFFFF')
    for i, row in enumerate(rows, 1):
        bg = LIGHT_HEX if i % 2 == 0 else 'FFFFFF'
        for j, val in enumerate(row):
            cell = tbl.cell(i, j)
            cell.width = Inches(col_widths_in[j])
            set_cell_shading(cell, bg)
            set_cell_margins(cell, top=75, bottom=75, left=100, right=100)
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.35
            r = p.add_run(val)
            style_run(r, 8.8, bold=(j == 0), color_hex=INK_HEX if j == 0 else SLATE_HEX)
    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(4)


def add_code_block(doc: docx.Document, caption: str, code: str) -> None:
    p_cap = doc.add_paragraph()
    p_cap.paragraph_format.space_before = Pt(6)
    p_cap.paragraph_format.space_after = Pt(2)
    p_cap.paragraph_format.keep_with_next = True
    rc = p_cap.add_run(caption)
    style_run(rc, 9.2, bold=True, color_hex=RED_HEX)

    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    cell = tbl.cell(0, 0)
    set_cell_shading(cell, CODE_BG_HEX)
    set_cell_margins(cell, top=90, bottom=90, left=130, right=130)
    tc_pr = cell._tc.get_or_add_tcPr()
    tc_pr.append(parse_xml(
        f'<w:tcBorders {nsdecls("w")}>'
        '<w:top w:val="single" w:sz="4" w:space="0" w:color="D6DCE5"/>'
        '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D6DCE5"/>'
        f'<w:left w:val="single" w:sz="18" w:space="0" w:color="{INK_HEX}"/>'
        '<w:right w:val="single" w:sz="4" w:space="0" w:color="D6DCE5"/>'
        '</w:tcBorders>'
    ))
    p = cell.paragraphs[0]
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = 1.25
    r = p.add_run(code)
    style_run(r, 8.0, color_hex=INK_HEX, font_name='Consolas')
    r._element.rPr.rFonts.set(qn('w:eastAsia'), '微软雅黑')
    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(4)


def add_full_image(doc: docx.Document, img_path: Path, caption: str, width_in: float = 6.2) -> None:
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(6)
    p.paragraph_format.space_after = Pt(3)
    p.paragraph_format.keep_with_next = True
    p.add_run().add_picture(str(img_path), width=Inches(width_in))
    pc = doc.add_paragraph()
    pc.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pc.paragraph_format.space_before = Pt(0)
    pc.paragraph_format.space_after = Pt(8)
    rc = pc.add_run(caption)
    style_run(rc, 8.6, color_hex=GRAY_HEX)


def add_screenshot_pair(doc: docx.Document, left: tuple[Path, str], right: tuple[Path, str]) -> None:
    tbl = doc.add_table(rows=1, cols=2)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borderless(tbl)
    for idx, (img_p, cap) in enumerate((left, right)):
        cell = tbl.cell(0, idx)
        cell.width = Inches(3.2)
        cell.vertical_alignment = WD_ALIGN_VERTICAL.TOP
        set_cell_margins(cell, top=60, bottom=60, left=80, right=80)
        p = cell.paragraphs[0]
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(4)
        p.add_run().add_picture(str(img_p), width=Inches(2.55))
        pc = cell.add_paragraph()
        pc.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pc.paragraph_format.space_before = Pt(0)
        pc.paragraph_format.space_after = Pt(0)
        rc = pc.add_run(cap)
        style_run(rc, 8.4, bold=True, color_hex=SLATE_HEX)
    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(4)


def build_docx(img_paths: dict[str, Path]) -> Path:
    doc = docx.Document()
    for s in doc.sections:
        s.page_width = Inches(8.27)   # A4
        s.page_height = Inches(11.69)
        s.top_margin = Inches(0.75)
        s.bottom_margin = Inches(0.75)
        s.left_margin = Inches(0.78)
        s.right_margin = Inches(0.78)

    # Cover Header Banner
    p_kicker = doc.add_paragraph()
    p_kicker.paragraph_format.space_after = Pt(4)
    rk = p_kicker.add_run('第九届传智杯 · AI微信小程序开发挑战赛（全国总决赛）· 作品介绍文档')
    style_run(rk, 9.6, bold=True, color_hex=RED_HEX)

    p_title = doc.add_paragraph()
    p_title.paragraph_format.space_after = Pt(4)
    rt = p_title.add_run('岭南小栈：面向高职院校的 AI 校园课表与学习效率小程序')
    style_run(rt, 20.0, bold=True, color_hex=INK_HEX)

    p_sub = doc.add_paragraph()
    p_sub.paragraph_format.space_after = Pt(10)
    rs = p_sub.add_run(
        f'参赛团队：Inlux  |  所属院校：广东岭南职业技术学院  |  参赛组别：C 组（高职高专）  |  固定源码提交：{COMMIT_SHORT}  |  编制日期：2026-12-26'
    )
    style_run(rs, 9.0, color_hex=GRAY_HEX)

    add_styled_table(
        doc,
        ['核心指标', '实测规模 / 状态', '核验依据'],
        [
            ['产品规模', '32 个微信原生页面 · 4 大底栏入口 · 4 个独立云函数', 'miniprogram/app.json 与 cloudfunctions/*'],
            ['AI 能力融合', '8 项校园 AI 融合能力 + 全链路 Fail-Closed 双向内容安全', 'ai 云函数 22/22 根文件部署回读一致'],
            ['AI 测试与自动化', '4 套冻结题集真实云评测 + 1873/1873 全量自动化单测通过', 'docs/evidence/national-2026-12/ 与 npm test'],
            ['运行成本与隔离', '2026-12 月累计 172 次仅花 ¥0.0436 / ¥50.00；失物 8 集合 8/8 拒访', '真实云账本与 -502003 权限实测'],
            ['演示视频与源码包', '30fps 4 分 20 秒连续实操录屏（无 PPT 动画）+ 空目录复现构建通过', '第九届传智杯-AI小程序赛道-岭南小栈.zip'],
        ],
        [1.35, 3.05, 2.3],
    )

    # ===== (1) 描述项目详情及使用方式 =====
    add_heading_bar(doc, '1', '项目详情及使用方式')
    add_subheading(doc, '1.1 项目背景与定位')
    add_body(
        doc,
        '岭南小栈是面向广东岭南职业技术学院广清双校区在校生的原生微信小程序（TypeScript + WXML + WXSS + 微信云开发）。'
        '针对高职学生日常查课不便、班群临时调课易改乱整学期安排、约自习不愿泄露整张课表、备考与作业分散、校内组织及专升本信息难核实、失物发布易暴露个人隐私等真实痛点，'
        '作品坚持「免教务密码导入制 + LLM 语义理解 + 确定性规则引擎 + Fail-Closed 安全治理」核心架构，在微信生态内打通看课、调课、协作、规划、效率复盘、校园服务与数据自主完整闭环。',
    )

    add_subheading(doc, '1.2 四大底栏入口与 32 个原生页面全景')
    add_styled_table(
        doc,
        ['主导航入口', '包含页面与核心模块', '解决的学生高频需求'],
        [
            ['今天（首页）', '今日课程卡与下节课倒计时、12+4 意图分诊「问岭南」、0 云全文检索、自然语言快捷提案卡', '抬手看下节课；一句话搜课表/作业/笔记/黄页或秒建待确认目标日与作业'],
            ['课表（核心）', '周/日课表、Excel 与 12 门课清晰截图导入、AI 班群限定周次调课与 10 秒撤销、课表工具箱（30 位空档口令/5.0 绩点/.ics 日历）', '免教务代登导入课表；只改指定周不破坏原表；无隐私约自习与日历导出'],
            ['学习（效率）', '目标日与考试周考场卡、AI 约束解析加零冲突排程、防注水专注计时、学习效率看板与月度热力图、习惯打卡补签、跨课程作业四象限、轻量课堂笔记一键转待办、Canvas 2D 海报、答辩三轮陪练', '以课表为底座串起任务统筹、专注执行、热力图复盘与海报分享闭环'],
            ['校园（服务）', '5 个校级学生组织与问答、4 份广东专升本官方原文问答、官网资讯、广清双校区 10 条核实黄页、体测估算、校历、受控失物招领、30 天回收站、Markdown/纯文本导出、口令加密备份、AI 透明与隐私总开关', '资料标注核查日期与来源、拒绝编造；保护个人数据主权与内容安全'],
        ],
        [1.1, 2.8, 2.8],
    )

    add_subheading(doc, '1.3 使用方式（评委 3 分钟零门槛体验 + 本地构建复现）')
    add_bullet(doc, '方式一（零门槛快速体验）', '打开小程序后无需绑定教务账号或导入个人课表，进入「课表」页点击「先用本机演示课表体验（不上传云端）」，即刻加载 9 门高职实训示范课，可完整体验今日视图、全文检索、30 位空档口令、目标绩点、防注水专注计时、效率热力图、作业四象限、课堂笔记一键转待办、Canvas 2D 海报、30 天回收站、口令加密备份与本机 AI 隐私开关；支持随时一键退出清除，导入真实课表后自动替换。')
    add_bullet(doc, '方式二（真实课表日常使用）', '在教务系统导出课表 Excel 发至微信文件传输助手后，在小程序「导入课表」通过 wx.chooseMessageFile 选择文件解析，或上传 12 门课清晰截图由多模态识别生成草稿；人工核对周次、节次与教室后保存。遇班群临时换教室通知，直接粘贴进「课表助手」生成带原文依据的提案，确认后事务拆分生效且 10 秒内可整项撤销。')
    add_bullet(doc, '方式三（源码本地复现构建）', '解压同提交包内 04_岭南小栈完整源码.zip 至全新空目录，进入「源代码」目录使用 Node.js 24（最低 Node.js 22）依次执行 npm ci --ignore-scripts、npm run typecheck、npm run build，随后用微信开发者工具导入生成的 dist/ 目录即可预览运行。云函数与模型环境变量配置说明见随包 05_运行与提交说明.md。')

    # ===== (2) 描述项目的亮点 =====
    add_heading_bar(doc, '2', '项目的亮点')
    add_bullet(doc, '亮点一：AI 限定周次非破坏性调课 + 10 秒整项无损撤销', '常规工具直接改课表容易误改整学期安排。岭南小栈先由模型提取带原文依据的变更提案，取消不改原表；确认后在云数据库事务内拆分指定周次并保留其余周次原课，同步写入 SHA-256 幂等重试凭据，支持 10 秒内一键整项无损恢复。')
    add_bullet(doc, '亮点二：LLM 语义解耦 + 确定性规则引擎 + 逐句出处防幻觉', '大模型只做自然语言抽取、多模态识图与基于语料的归纳，周次计算、冲突排程、空档聚合、绩点反推与加密校验全部交给确定性规则引擎。升学与部门问答由服务端注入官方核查语料，升学回答与段落编号逐句核验，对不上自动退回官方原文；问及未收录分数线等越界数据时本地守门 0 云调用直接拦截。')
    add_bullet(doc, '亮点三：30 位零隐私空档位掩码协作，天然适配微信群裂变', '把工作日 30 个大节压缩为 LN-W周次-8位十六进制短口令，完全不含姓名、课名与教室。支持最多 8 人空闲热力聚合，粘贴跨周口令自动标记「待更新」绝不混算，并一键带入首个共同空档进入专注计时。')
    add_bullet(doc, '亮点四：从课表工具跃升为个人学习效率闭环', '2026-12-24 零云函数漂移升级补齐学习效率看板与月度热力图、自定义习惯打卡与近 30 天漏签补签、跨课程作业与四象限紧急重要分拣、轻量课堂笔记一键按行转作业待办、首页 0 云全文检索与快捷提案卡，实现课前课中课后与备考全周期管理。')
    add_bullet(doc, '亮点五：数据主权可控、零依赖认证加密与 30 天防误删回收站', '12 键本机数据备份纯前端零外部依赖实现 PBKDF2-HMAC-SHA256 + CTR + HMAC-SHA256 口令认证加密与原子回滚；6 类高频数据删除先进入 30 天本机回收站，支持单条与批量恢复及 Markdown/纯文本复盘导出；首设本机 AI 隐私总开关与单次课表上下文胶囊，关闭总开关后严格 0 云调用。')
    add_bullet(doc, '亮点六：极低边际成本治理与克制无障碍视觉体验', '90%+ 高频功能由零云本机引擎承接，叠加记账闸门、日限额 60 次与 50 元月熔断，2026-12 实测 172 次账面调用仅花 0.0436 元；全站采用 Liquid Glass 双层界面秩序，坚守 WCAG AA 对比度与最低 12px 字号，支持深色模式、减少透明度与手动省电降级。')

    # ===== (3) AI测试技术落地使用情况概述 =====
    add_heading_bar(doc, '3', 'AI测试技术落地使用情况概述')
    add_body(
        doc,
        '项目没有停留在“调用一次大模型演示跑通”，而是针对 AI 输出不确定性、幻觉越界、审核误拒、延迟超时与成本失控五大工程风险，落地了一套「冻结基准题集 + 自动化评测执行器 + 离线守卫重放 + 真实云端验证 + 1873 项全量回归门禁」的完整 AI 测试与质量保障体系。',
    )

    add_subheading(doc, '3.1 AI 测试体系与自动化验证工具链落地')
    add_bullet(doc, '多场景冻结测试集与静态预检门禁', '在 docs/evidence/national-2026-12/ 冻结 4 套评测基准（课表截图原图 3 张 + 0.55× 低清降采样 3 张共 6 张脱敏样本、部门问答 14 题、升学 10 事实 + 4 守门题、课表助手 12 题及 13 门课冻结快照），通过 npm run check:national:static 静态预检锁死题号、预算上限、出处段落存在性与快照完整性，防止评测口径漂移或改题刷分。')
    add_bullet(doc, '预算止损与分层耗时评测执行器', '自研 scripts/eval-national-vision.cjs、eval-national-questions.cjs 与 eval-lost-found.cjs：执行前先探针登记当日与当月账本快照，触发传输失败、未知费用或未检测内容自动止损；同步记录服务端 timings（审核/模型分拆）、客户端端到端耗时、P50/P95 分位数、截断标记（truncated）与失物检索 Recall@1/3/5。')
    add_bullet(doc, '协议机判、防幻觉守卫离线重放与 TDD 缺陷闭环', '针对部门问答、升学引用与课表助手 JSON 协议建立自动化机判器与离线守卫重放测试；实测暴露的第三方审核将系统提示词误判为注入、视觉模型将数组返回为分号字符串、相对时间问法编造日期与微信 45009 日配额错误，均遵循「先写复现红测 → 修复 → 绿测锁定」闭环彻底消除。')
    add_bullet(doc, '全量单元测试、端上模拟自动化与云函数部署回读', '在 Node.js 24 原生测试框架下实现 1873/1873 自动化单元测试全绿（0 失败、0 跳过）；通过 miniprogram-automator 执行 5 组核心用户旅程验证与 28 页×3 档（320/390/430px）共 84 项 + 12-24 新增 4 屏布局零横向溢出复排；每次云函数部署后通过 download 拉回线上包做逐字节 SHA-256 与生产依赖锁文件比对。')

    add_subheading(doc, '3.2 真实生产云端 AI 评测实测数据（2026-11-29 至 12-03，保留失败样本）')
    add_styled_table(
        doc,
        ['测试场景与冻结样本', '核心质量与安全实测指标', '实测时延', '单批费用', '测试结论与工程落地动作'],
        [
            ['课表截图识别（原图 3 张 / 12 门课）', '3/3 成功；字段正确 252/252（100.00%）', 'P50 38.2s\nP95 38.8s', '¥0.008030', '达标（>=90%）；因云函数 60s 硬顶，产品明确界定 12 门课清晰截图边界，整学期引导 Excel'],
            ['课表截图识别（低清 0.55x 3 张）', '2/3 成功；正确 135/168（80.36%，0 编造）；1 张 59.9s 超时', 'P50 36.8s\n超时 59.9s', '¥0.008153', '未达 90% 线如实记录；反向验证强制人工草稿校对与清晰度提示不可或缺'],
            ['学生部门问答（冻结 14 题）', '14/14 成功；上屏未支持事实 0/14', '端到端 P50 16.9s\nP95 26.5s', '¥0.002474+', '0 编造达标；修复 f04/f11/f14 后全准确上屏（f07/f12 表述口径留待负责人人工签字）'],
            ['升学政策问答（10 事实 + 4 守门）', '事实 9/10（90%）；守门第 1 轮 4/4 本地零云拦截', '12.0s–24.1s\n(<=8s 线 0/9)', '计入月账本', '事实达标；保留 f09 分数线越界拦截与历史 8s 线未过记录，采用原文先行+取消+降级平衡安全与时延'],
            ['课表助手协议（冻结 12 题）', '修复审核劫持后 12/12 机判全过（0 劫持/0 超时）', '端到端 P50 15.6s\nP95 28.9s', '计入月账本', '协议与真云限定周次变更+撤销（原 51 门课无损）闭环通过；t07 删除按契约走 out_of_scope'],
            ['失物 AI 双链路冒烟（起草+重排）', '2/2 真云通；safety.checked=true；Recall@1/3/5 均为 3/3', '起草 19.9s\n匹配 14.0s', '¥0.000542', '临时云图 deleted=1 零残留；高/低相关区分清晰、0 私密泄露，当场修复字符串返回兼容缺陷'],
            ['权限安全、成本账本与工程门禁', 'lost_found_* 8/8 集合直读返回 -502003；月累计 172 次仅 ¥0.0436', '1873/1873 单测\n84/84 布局', '月限 ¥50.00\n占比 0.087%', 'ai 22/22 与 lost-found 16/16 回读逐字节一致；12-23 部署审计 0 漏洞，12-25 复验 0 高危/严重'],
        ],
        [1.3, 1.45, 0.85, 0.7, 2.4],
    )

    add_callout(
        doc,
        '测试诚实边界声明',
        '所有云端评测与失败样本均原样归档于仓库 docs/evidence/national-2026-12/，绝不删改低清超时或历史时延记录；双端真机实拍、多微信号并发交接、部门 14 题人工签字单与 3–5 名本校学生体验版试用表尚未执行，均如实标注为待推进项，不伪造任何未实测数据。',
        fill_hex=RED_SOFT_HEX,
        accent_hex=RED_HEX,
    )

    # ===== (4) 描述项目中涉及的关键技术 =====
    add_heading_bar(doc, '4', '项目中涉及的关键技术')
    add_subheading(doc, '4.1 四层解耦架构与三域数据安全隔离')
    add_body(
        doc,
        '系统采用「表现层（32 原生页面）— 客户端领域层（零云规则与纯前端加密）— 微信云开发层（4 独立云函数与隔离集合）— 安全治理与外部 AI 接入层」四层架构，小程序端不引用云函数代码、不驻留任何密钥。',
    )
    add_full_image(doc, img_paths['arch'], '系统架构图  四层解耦设计与 4 个独立云函数职责拓扑', width_in=6.4)
    add_full_image(doc, img_paths['isolation'], '数据隔离图  本机隐私域、OPENID 本人隔离域与失物双集合受控域边界', width_in=6.4)

    add_subheading(doc, '4.2 AI 接入管道与 Fail-Closed 双向安全治理')
    add_body(
        doc,
        '遵循赛道允许接入外部大模型 API 规范，统一经 ai 云函数代理 8 项模型能力（第三方兼容中转接入 DeepSeek V4.1 Flash / Qwen 3.8 Flash），构建客户端隐私拦截、并发短等记账闸门（AI_GATE_WAIT_MS）、单日 60 次限额与 50 元月熔断、输入输出双向 Fail-Closed 内容安全（支持微信 msgSecCheck/imgSecCheck 与第三方审核无缝切换，独立捕获微信 45009 日配额）以及升学/部门语料构建时服务端注入机制。',
    )
    add_full_image(doc, img_paths['ai_pipe'], '安全治理图  AI 请求全生命周期 Fail-Closed 双向审核与三级成本熔断流水线', width_in=6.4)

    add_subheading(doc, '4.3 核心难点解决方案与真实关键代码片段')
    for cap, code in CODE_SNIPPETS:
        add_code_block(doc, cap, code)

    # ===== (5) 项目相关的图片/照片 =====
    add_heading_bar(doc, '5', '项目相关的图片 / 照片')
    add_body(
        doc,
        '以下 12 幅核心运行画面均采自微信开发者工具模拟器实时运行状态（符合官网「无真机时可使用微信开发者工具模拟器联调与预览」规则），覆盖课表导入与 AI 调课、30 位空档协作、学习效率看板热力图、跨课程作业四象限、课堂笔记一键转待办、Canvas 2D 海报、失物招领双集合分层、AI 透明账本、30 天回收站与本机 AI 隐私开关。完整 30fps 动态交互可查看同提交包 03_岭南小栈演示视频.mp4（4 分 20 秒，一镜到底实操录屏）。',
    )
    for (lk, lc), (rk, rc) in GALLERY_PAIRS:
        add_screenshot_pair(doc, (img_paths[lk], lc), (img_paths[rk], rc))

    # ===== (6) 项目之前是否发表过或获奖，请说明 =====
    add_heading_bar(doc, '6', '项目之前是否发表过或获奖，请说明')
    add_callout(
        doc,
        '明确声明：否（无往届发表或获奖记录）',
        '本项目「岭南小栈」系广东岭南职业技术学院 Inlux 团队面向第九届传智杯（2026 年）「AI 微信小程序开发挑战赛」全新原创构思、从零设计并研发的微信小程序作品。'
        '项目此前从未在任何往届学科竞赛、学术期刊、会议论文、开源榜单或商业应用商店公开发表或获得任何奖项。'
        '本届赛事期间，团队于 2026 年 11 月 17 日完成省赛阶段作品提交并晋级全国总决赛，本次提交为本届国赛完整升级终版。',
        fill_hex=TEAL_SOFT_HEX,
        accent_hex=TEAL_HEX,
    )

    # ===== (7) 若项目是在其他项目基础上优化，请说明优化部分 =====
    add_heading_bar(doc, '7', '若项目是在其他项目基础上优化，请说明优化部分')
    add_body(
        doc,
        '本项目核心业务代码、界面设计与云函数逻辑全部由团队原创自研，并非在他人开源成品或往届既有项目基础上二次修改。'
        '开发过程合规引用 TypeScript 5.9、wx-server-sdk 4.0、SheetJS xlsx 0.20.3（仅用于云函数侧教务 Excel 解析）等标准基础库；学校公开资料均取自广东岭南职业技术学院官网公开页与广东省教育考试院公开通知，逐条标注核查日期与原文链接，不抓取转载微信公众号正文。',
    )
    add_subheading(doc, '本届省赛版（2026-11-17）至国赛终版（2026-12-26）团队内部核心优化对照')
    add_styled_table(
        doc,
        ['优化维度', '省赛提交版（2026-11-17 · 0bc5742）', f'国赛提交终版（2026-12-26 · {COMMIT_SHORT}）核心优化内容'],
        [
            ['产品功能与页面规模', '4 个主入口基础版，聚焦课表导入、通知调课、基础学习计划与校园资料', '扩展至 32 个原生页面：新增受控失物招领、课表工具箱（30 位空档/绩点/.ics）、防注水专注计时、Canvas 2D 海报、学习效率看板与月度热力图、自定义习惯补签、跨课程作业四象限、轻量课堂笔记一键转待办、首页 0 云全文检索与快捷提案卡、30 天回收站与可读导出'],
            ['AI 融合与测试实测', '3 个基础 AI 落点，尚缺系统化真云评测与审核配额治理', '升级为 8 项校园 AI 融合矩阵；落地 4 套冻结题集真实云端评测、失物拍照脱敏与跨帖匹配真云双通、AI 透明与月度成本看板（¥0.0436 / ¥50.00）及本机 AI 隐私总开关'],
            ['数据安全与可靠性', '基础 OPENID 隔离与单键本机存储', '验证失物 8 集合客户端直读 8/8 返回 -502003；修复审核误拒与 45009 日配额独立映射；新增 12 键白名单原子回滚备份、纯前端 PBKDF2+CTR+HMAC 口令认证加密与 30 天软删除回收站'],
            ['视觉体验与无障碍', '初代红白界面，未做多宽防溢出与降级适配', '完成 Apple HIG 去 AI 味与 Liquid Glass 双层视觉重构、WCAG AA 对比度门禁、深色/减少透明度/省电三档降级，28 页×3 档 84 项 + 12-24 新 4 屏零横向溢出'],
            ['自动化工程与演示', '1025 项测试；旧版短视频', '扩充至 1873/1873 全量测试通过（净增 848 项）；ai 与 lost-found 云函数逐字节部署回读一致；重录 30fps 4 分 20 秒 32 页十章连续实操视频（无 PPT 动画）并通过源码空目录干净复现构建'],
        ],
        [1.15, 1.85, 3.7],
    )

    out_docx = OUT_DIR / '岭南小栈-作品介绍文档.docx'
    doc.save(str(out_docx))
    return out_docx


def img_to_data_uri(p: Path) -> str:
    b64 = base64.b64encode(p.read_bytes()).decode('ascii')
    return f'data:image/png;base64,{b64}'


def build_markdown(img_paths: dict[str, Path]) -> Path:
    lines = [
        '# 岭南小栈：面向高职院校的 AI 校园课表与学习效率小程序',
        '',
        '> 第九届传智杯 · AI微信小程序开发挑战赛（全国总决赛）· 作品介绍文档',
        f'> 参赛团队：Inlux ｜ 所属院校：广东岭南职业技术学院 ｜ 参赛组别：C 组（高职高专） ｜ 固定源码提交：`{COMMIT_SHORT}` ｜ 日期：2026-12-26',
        '',
        '| 核心指标 | 实测规模 / 状态 | 核验依据 |',
        '| --- | --- | --- |',
        '| 产品规模 | 32 个微信原生页面 · 4 大底栏入口 · 4 个独立云函数 | `miniprogram/app.json`、`cloudfunctions/*` |',
        '| AI 能力融合 | 8 项校园 AI 融合能力 + 全链路 Fail-Closed 双向内容安全 | `ai` 云函数 22/22 根文件部署回读一致 |',
        '| AI 测试与自动化 | 4 套冻结题集真实云评测 + 1873/1873 全量自动化单测通过 | `docs/evidence/national-2026-12/`、`npm test` |',
        '| 运行成本与隔离 | 2026-12 月累计 172 次仅花 ¥0.0436 / ¥50.00；失物 8 集合 8/8 拒访 | 真实云账本、`-502003` 权限实测 |',
        '| 演示视频与源码包 | 30fps 4 分 20 秒连续实操录屏（无 PPT 动画）+ 空目录复现构建通过 | `第九届传智杯-AI小程序赛道-岭南小栈.zip` |',
        '',
        '## (1) 描述项目详情及使用方式',
        '',
        '### 1.1 项目背景与定位',
        '岭南小栈是面向广东岭南职业技术学院广清双校区在校生的原生微信小程序（TypeScript + WXML + WXSS + 微信云开发）。针对高职学生日常查课不便、班群临时调课易改乱整学期安排、约自习不愿泄露整张课表、备考与作业分散、校内组织及专升本信息难核实、失物发布易暴露个人隐私等真实痛点，作品坚持「免教务密码导入制 + LLM 语义理解 + 确定性规则引擎 + Fail-Closed 安全治理」核心架构，在微信生态内打通看课、调课、协作、规划、效率复盘、校园服务与数据自主完整闭环。',
        '',
        '### 1.2 四大底栏入口与 32 个原生页面全景',
        '| 主导航入口 | 包含页面与核心模块 | 解决的学生高频需求 |',
        '| --- | --- | --- |',
        '| 今天（首页） | 今日课程卡与下节课倒计时、12+4 意图分诊「问岭南」、0 云全文检索、自然语言快捷提案卡 | 抬手看下节课；一句话搜课表/作业/笔记/黄页或秒建待确认目标日与作业 |',
        '| 课表（核心） | 周/日课表、Excel 与 12 门课清晰截图导入、AI 班群限定周次调课与 10 秒撤销、课表工具箱（30 位空档口令/5.0 绩点/.ics 日历） | 免教务代登导入课表；只改指定周不破坏原表；无隐私约自习与日历导出 |',
        '| 学习（效率） | 目标日与考场卡、AI 约束解析加零冲突排程、防注水专注计时、效率看板与月度热力图、习惯补签、跨课程作业四象限、课堂笔记一键转待办、Canvas 2D 海报、答辩三轮陪练 | 以课表为底座串起任务统筹、专注执行、热力图复盘与海报分享闭环 |',
        '| 校园（服务） | 5 个校级学生组织与问答、4 份广东专升本原文问答、官网资讯、广清双校区 10 条核实黄页、体测、校历、受控失物招领、30 天回收站、Markdown/纯文本导出、口令加密备份、AI 透明与隐私总开关 | 资料标注核查日期与来源、拒绝编造；保护个人数据主权与内容安全 |',
        '',
        '### 1.3 使用方式',
        '- **零门槛快速体验**：进入「课表」页点击「先用本机演示课表体验（不上传云端）」，即刻加载 9 门示范课，无需导入个人课表或云密钥即可体验全部纯客户端功能，支持随时一键退出清除。',
        '- **真实课表日常使用**：通过 `wx.chooseMessageFile` 导入教务导出的 Excel，或上传 12 门课清晰截图识别并人工校对保存；粘贴班群调课通知生成带原文依据的提案，确认后事务拆分生效且 10 秒内可整项撤销。',
        '- **源码本地复现构建**：解压同包 `04_岭南小栈完整源码.zip` 至全新空目录，使用 Node.js 24 在「源代码」目录执行 `npm ci --ignore-scripts` → `npm run typecheck` → `npm run build`，用微信开发者工具导入生成的 `dist/` 目录即可预览。',
        '',
        '## (2) 描述项目的亮点',
        '- **AI 限定周次非破坏性调课 + 10 秒整项无损撤销**：先出带原文依据提案，取消不动原表；确认后在云数据库事务内拆分指定周次并保留其余周次，附 SHA-256 幂等重试凭据，10 秒内一键整项无损还原。',
        '- **LLM 语义解耦 + 确定性规则引擎 + 逐句出处防幻觉**：模型仅承担语义解析、多模态识别与语料归纳，计算排程交由规则引擎；升学与部门问答由服务端注入官方核查语料，升学逐句核验出处失败退回原文，未收录分数线由本地守门 0 云调用直接拦截。',
        '- **30 位零隐私空档位掩码协作**：把工作日 30 个大节压缩为 `LN-W周次-8位十六进制` 短口令，不含姓名、课名与教室，支持最多 8 人空闲热力比对、跨周标「待更新」防混算并一键直达专注计时。',
        '- **全周期个人学习效率闭环**：2026-12-24 纯客户端升级补齐学习效率看板与月度热力图、自定义习惯打卡与近 30 天补签、跨课程作业四象限、课堂笔记一键按行转待办、首页 0 云全文检索与快捷提案卡。',
        '- **数据主权可控与零依赖认证加密**：12 键本机备份内置纯前端 PBKDF2-HMAC-SHA256 + CTR + HMAC 认证加密与原子回滚；6 类数据删后先入 30 天回收站，支持 Markdown/纯文本复盘导出；首设本机 AI 隐私总开关与单次上下文开关，关断后严格 0 云调用。',
        '- **极低边际成本治理与无障碍视觉体验**：90%+ 高频操作零云本机运行，叠加记账闸门与 50 元月熔断（2026-12 实测 172 次仅 ¥0.0436）；全站采用 Liquid Glass 双层秩序、WCAG AA 对比度及深色/减透明/省电三档降级。',
        '',
        '## (3) AI测试技术落地使用情况概述',
        '针对大模型幻觉、审核误拒、延迟波动与成本失控风险，项目落地了「冻结基准题集 + 自动化评测执行器 + 离线守卫重放 + 真实云端验证 + 1873 项全量回归门禁」的完整 AI 测试体系：',
        '- **冻结测试集与静态预检**：冻结 4 套基准（课表原图 3 张 + 0.55× 低清 3 张、部门 14 题、升学 10 事实 + 4 守门、课表助手 12 题与 13 门课快照），通过 `npm run check:national:static` 防止改题刷分与口径漂移。',
        '- **预算止损与分层耗时执行器**：自研 `eval-national-vision.cjs`、`eval-national-questions.cjs`、`eval-lost-found.cjs`，执行前探针登记用量快照，记录服务端审核/模型分拆耗时、端到端 P50/P95、截断标记及失物检索 Recall@1/3/5，异常自动止损。',
        '- **TDD 缺陷闭环与端上自动化**：对实测暴露的第三方审核误把系统提示词判为注入、视觉模型数组退化为字符串、相对时间编造日期与微信 `45009` 配额错误均先写红测再修复锁定；落地 **1873/1873 自动化单测**、5 组 `miniprogram-automator` 核心旅程、28 页×3 档 84 项 + 新 4 屏布局零溢出复排与云函数逐字节 SHA-256 部署回读。',
        '',
        '| 测试场景与冻结样本 | 核心质量与安全实测指标 | 实测时延 | 单批费用 | 测试结论与工程落地动作 |',
        '| --- | --- | --- | --- | --- |',
        '| 课表截图识别（原图 3 张 / 12 门课） | 3/3 成功；字段正确 252/252（100.00%） | P50 38.2s / P95 38.8s | ¥0.008030 | 达标（>=90%）；明确 12 门课清晰截图边界，整学期引导 Excel |',
        '| 课表截图识别（低清 0.55x 3 张） | 2/3 成功；正确 135/168（80.36%，0 编造）；1 张 59.9s 超时 | P50 36.8s / 超时 59.9s | ¥0.008153 | 如实留档未达 90% 线；实证人工草稿校对不可或缺 |',
        '| 学生部门问答（冻结 14 题） | 14/14 成功；上屏未支持事实 0/14 | 端到端 P50 16.9s / P95 26.5s | ¥0.002474+ | 0 编造达标；f04/f11/f14 修复全准确上屏（f07/f12 待人工签字） |',
        '| 升学政策问答（10 事实 + 4 守门） | 事实 9/10（90%）；守门第 1 轮 4/4 本地零云拦截 | 12.0s–24.1s（<=8s 线 0/9） | 计入月账本 | 事实达标；保留 f09 越界拦截与历史 8s 未过记录，原文先行+取消+降级 |',
        '| 课表助手协议（冻结 12 题） | 修复审核劫持后 12/12 机判全过（0 劫持/0 超时） | 端到端 P50 15.6s / P95 28.9s | 计入月账本 | 协议与真云限定周次变更+撤销（原 51 门课无损）闭环通过 |',
        '| 失物 AI 双链路冒烟（起草+重排） | 2/2 真云通；`safety.checked=true`；Recall@1/3/5 均 3/3 | 起草 19.9s / 匹配 14.0s | ¥0.000542 | 临时云图 `deleted=1` 无残留；0 私密泄露，当场修复字符串解析兼容 |',
        '| 权限、成本与门禁 | `lost_found_*` 8/8 集合直读返回 `-502003`；172 次仅 ¥0.0436 | 1873/1873 单测；84/84 布局 | 月限 ¥50（0.087%） | `ai` 22/22 与 `lost-found` 16/16 回读一致；12-23 审计 0 漏洞，12-25 复验 0 高危/严重 |',
        '',
        '> 诚实边界：部门 14 题人工签字、双端真机实拍、多微信号并发交接与 3–5 名本校学生体验版试用表尚未执行，均如实列为待推进项，绝不伪造数据。',
        '',
        '## (4) 描述项目中涉及的关键技术',
        '',
        f'![系统四层解耦架构图](images/{img_paths["arch"].name})',
        '',
        f'![三域数据所有权与隐私隔离图](images/{img_paths["isolation"].name})',
        '',
        f'![AI Fail-Closed 双向安全与成本治理流水线](images/{img_paths["ai_pipe"].name})',
        '',
    ]
    for cap, code in CODE_SNIPPETS:
        lines += [f'### {cap}', '', '```ts', code, '```', '']
    lines += [
        '## (5) 项目相关的图片 / 照片',
        '',
        '以下 12 幅运行画面均采自微信开发者工具模拟器实时运行状态（符合官网无真机时接受模拟器联调与预览的要求）；完整 30fps 连续实操演示见同提交包 `03_岭南小栈演示视频.mp4`（4 分 20 秒，无 PPT 动画）。',
        '',
    ]
    for (lk, lc), (rk, rc) in GALLERY_PAIRS:
        lines += [
            f'![{lc}](images/{img_paths[lk].name})',
            f'*{lc}*',
            '',
            f'![{rc}](images/{img_paths[rk].name})',
            f'*{rc}*',
            '',
        ]
    lines += [
        '## (6) 项目之前是否发表过或获奖，请说明',
        '**否（无往届发表或获奖记录）。** 本项目「岭南小栈」系广东岭南职业技术学院 Inlux 团队面向第九届传智杯（2026 年）「AI 微信小程序开发挑战赛」全新原创构思并从零研发的作品，此前从未在往届赛事、论文或商业平台发表或获奖。本届内于 2026-11-17 完成省赛提交并晋级全国总决赛。',
        '',
        '## (7) 若项目是在其他项目基础上优化，请说明优化部分',
        '本项目核心业务代码、界面设计与云函数逻辑全部原创自研，**非在其他开源成品或往届项目基础上二次修改**（合规引用 TypeScript、wx-server-sdk、SheetJS 等标准开源库；校内公开资料均取自学校与省教育考试院官网并标注核查日期与链接，不抓取转载公众号正文）。',
        '',
        '### 本届省赛版（2026-11-17）至国赛终版（2026-12-26）内部核心优化对照',
        '| 优化维度 | 省赛提交版（2026-11-17 · 0bc5742） | 国赛提交终版（2026-12-26 · ' + COMMIT_SHORT + '）核心优化内容 |',
        '| --- | --- | --- |',
        '| 产品功能与页面规模 | 4 主入口基础版 | 扩展至 32 个原生页面：补齐失物招领、课表工具箱、专注计时、Canvas 2D 海报、效率看板热力图、习惯补签、作业四象限、课堂笔记转待办、首页全文检索、30 天回收站与可读导出 |',
        '| AI 融合与测试实测 | 3 个基础落点，缺系统真云评测 | 扩至 8 项 AI 矩阵；完成 4 套冻结题集真云评测、失物 AI 双链路冒烟、真实成本看板与本机 AI 隐私总开关 |',
        '| 数据安全与可靠性 | 基础 OPENID 隔离与单键本机存储 | 失物 8 集合直读 8/8 返回 `-502003`；修复审核误拒与 `45009` 配额映射；新增 12 键原子回滚备份、PBKDF2+CTR+HMAC 认证加密与 30 天回收站 |',
        '| 视觉体验与无障碍 | 初代红白界面 | Apple HIG 去 AI 味 + Liquid Glass 双层升级、AA 对比度门禁、深色/减透明/省电降级，84 档 + 新 4 屏零溢出 |',
        '| 自动化工程与演示 | 1025 项测试；旧版视频 | 扩至 1873/1873 单测通过；云函数部署逐字节回读一致；重录 30fps 4 分 20 秒 32 页连续实操视频（无 PPT 动画）并过空目录构建 |',
    ]
    out_md = OUT_DIR / '岭南小栈-作品介绍文档.md'
    out_md.write_text('\n'.join(lines) + '\n', encoding='utf-8')
    return out_md


def build_html(img_paths: dict[str, Path]) -> Path:
    """Self-contained single-file HTML with embedded base64 images for browser preview or direct rich-text paste."""
    gallery_html = []
    for (lk, lc), (rk, rc) in GALLERY_PAIRS:
        gallery_html.append(
            f'<div class="pair">'
            f'<figure><img src="{img_to_data_uri(img_paths[lk])}" alt="{escape(lc)}"><figcaption>{escape(lc)}</figcaption></figure>'
            f'<figure><img src="{img_to_data_uri(img_paths[rk])}" alt="{escape(rc)}"><figcaption>{escape(rc)}</figcaption></figure>'
            f'</div>'
        )
    code_html = '\n'.join(
        f'<h3>{escape(cap)}</h3><pre><code>{escape(code)}</code></pre>'
        for cap, code in CODE_SNIPPETS
    )
    html = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>岭南小栈 · 第九届传智杯国赛作品介绍文档</title>
<style>
  :root {{ --red:#C41C23; --teal:#146D63; --ink:#1D1D1F; --slate:#42474F; --gray:#6E6E73; --bg:#F5F5F7; --line:#E2E5EA; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; background:var(--bg); color:var(--ink); font:15px/1.7 "Microsoft YaHei","PingFang SC",system-ui,sans-serif; }}
  .wrap {{ max-width:960px; margin:28px auto 64px; background:#fff; border:1px solid var(--line); border-radius:16px; padding:40px 44px; box-shadow:0 8px 30px rgba(0,0,0,.04); }}
  .kicker {{ color:var(--red); font-weight:700; font-size:13px; letter-spacing:.03em; }}
  h1 {{ margin:8px 0 6px; font-size:28px; line-height:1.3; }}
  .meta {{ color:var(--gray); font-size:13px; margin-bottom:20px; }}
  h2 {{ margin:32px 0 12px; padding-bottom:8px; border-bottom:2px solid var(--red); font-size:20px; }}
  h2 .num {{ color:var(--red); margin-right:6px; }}
  h3 {{ margin:18px 0 8px; font-size:15.5px; color:var(--teal); }}
  p {{ margin:0 0 10px; color:var(--slate); }}
  ul {{ margin:6px 0 14px; padding-left:22px; }}
  li {{ margin:6px 0; color:var(--slate); }}
  li strong {{ color:var(--ink); }}
  table {{ width:100%; border-collapse:collapse; margin:12px 0 18px; font-size:13.5px; }}
  th {{ background:var(--ink); color:#fff; text-align:left; padding:9px 11px; font-weight:600; }}
  td {{ padding:8px 11px; border-bottom:1px solid var(--line); vertical-align:top; color:var(--slate); }}
  tr:nth-child(even) td {{ background:#FAFAFC; }}
  td:first-child {{ color:var(--ink); font-weight:600; }}
  .callout {{ border-left:4px solid var(--teal); background:#EDF5F3; padding:14px 16px; border-radius:8px; margin:14px 0; }}
  .callout.red {{ border-left-color:var(--red); background:#FDF2F2; }}
  .callout .ct {{ font-weight:700; color:var(--teal); margin-bottom:4px; }}
  .callout.red .ct {{ color:var(--red); }}
  figure.full {{ margin:14px 0 20px; text-align:center; background:#FAFBFC; border:1px solid var(--line); border-radius:10px; padding:12px; }}
  figure.full img {{ max-width:100%; height:auto; border-radius:6px; }}
  figcaption {{ margin-top:8px; font-size:12.5px; color:var(--gray); font-weight:600; }}
  .pair {{ display:grid; grid-template-columns:1fr 1fr; gap:16px; margin:14px 0; }}
  .pair figure {{ margin:0; text-align:center; background:#F8F9FB; border:1px solid var(--line); border-radius:12px; padding:14px; }}
  .pair img {{ max-width:290px; width:100%; height:auto; border-radius:10px; box-shadow:0 4px 16px rgba(0,0,0,.08); }}
  pre {{ background:#1B1F26; color:#E8EDF5; padding:14px 16px; border-radius:10px; overflow-x:auto; font:12.5px/1.55 Consolas,"Microsoft YaHei",monospace; margin:8px 0 16px; }}
  @media (max-width:720px) {{ .wrap {{ padding:22px 18px; margin:12px; }} .pair {{ grid-template-columns:1fr; }} }}
</style>
</head>
<body>
<main class="wrap">
  <div class="kicker">第九届传智杯 · AI微信小程序开发挑战赛（全国总决赛）· 作品介绍文档</div>
  <h1>岭南小栈：面向高职院校的 AI 校园课表与学习效率小程序</h1>
  <div class="meta">参赛团队：Inlux ｜ 所属院校：广东岭南职业技术学院 ｜ 参赛组别：C 组（高职高专） ｜ 固定源码提交：{COMMIT_SHORT} ｜ 日期：2026-12-26</div>

  <table>
    <tr><th>核心指标</th><th>实测规模 / 状态</th><th>核验依据</th></tr>
    <tr><td>产品规模</td><td>32 个微信原生页面 · 4 大底栏入口 · 4 个独立云函数</td><td>miniprogram/app.json、cloudfunctions/*</td></tr>
    <tr><td>AI 能力融合</td><td>8 项校园 AI 融合能力 + 全链路 Fail-Closed 双向内容安全</td><td>ai 云函数 22/22 根文件部署回读一致</td></tr>
    <tr><td>AI 测试与自动化</td><td>4 套冻结题集真实云评测 + 1873/1873 全量自动化单测通过</td><td>docs/evidence/national-2026-12/、npm test</td></tr>
    <tr><td>运行成本与隔离</td><td>2026-12 月累计 172 次仅花 ¥0.0436 / ¥50.00；失物 8 集合 8/8 拒访</td><td>真实云账本、-502003 权限实测</td></tr>
    <tr><td>演示视频与源码包</td><td>30fps 4 分 20 秒连续实操录屏（无 PPT 动画）+ 空目录复现构建通过</td><td>第九届传智杯-AI小程序赛道-岭南小栈.zip</td></tr>
  </table>

  <h2><span class="num">(1)</span>描述项目详情及使用方式</h2>
  <h3>1.1 项目背景与定位</h3>
  <p>岭南小栈是面向广东岭南职业技术学院广清双校区在校生的原生微信小程序（TypeScript + WXML + WXSS + 微信云开发）。针对高职学生日常查课不便、班群临时调课易改乱整学期安排、约自习不愿泄露整张课表、备考与作业分散、校内组织及专升本信息难核实、失物发布易暴露个人隐私等真实痛点，作品坚持「免教务密码导入制 + LLM 语义理解 + 确定性规则引擎 + Fail-Closed 安全治理」核心架构，在微信生态内打通看课、调课、协作、规划、效率复盘、校园服务与数据自主完整闭环。</p>

  <h3>1.2 四大底栏入口与 32 个原生页面全景</h3>
  <table>
    <tr><th>主导航入口</th><th>包含页面与核心模块</th><th>解决的学生高频需求</th></tr>
    <tr><td>今天（首页）</td><td>今日课程卡与下节课倒计时、12+4 意图分诊「问岭南」、0 云全文检索、自然语言快捷提案卡</td><td>抬手看下节课；一句话搜课表/作业/笔记/黄页或秒建待确认目标日与作业</td></tr>
    <tr><td>课表（核心）</td><td>周/日课表、Excel 与 12 门课清晰截图导入、AI 班群限定周次调课与 10 秒撤销、课表工具箱（30 位空档口令/5.0 绩点/.ics 日历）</td><td>免教务代登导入课表；只改指定周不破坏原表；无隐私约自习与日历导出</td></tr>
    <tr><td>学习（效率）</td><td>目标日与考场卡、AI 约束解析加零冲突排程、防注水专注计时、效率看板与月度热力图、习惯补签、跨课程作业四象限、课堂笔记一键转待办、Canvas 2D 海报、答辩三轮陪练</td><td>以课表为底座串起任务统筹、专注执行、热力图复盘与海报分享闭环</td></tr>
    <tr><td>校园（服务）</td><td>5 个校级学生组织与问答、4 份广东专升本官方原文问答、官网资讯、广清双校区 10 条核实黄页、体测、校历、受控失物招领、30 天回收站、Markdown/纯文本导出、口令加密备份、AI 透明与隐私总开关</td><td>资料标注核查日期与来源、拒绝编造；保护个人数据主权与内容安全</td></tr>
  </table>

  <h3>1.3 使用方式（3 分钟快速体验 + 源码复现构建）</h3>
  <ul>
    <li><strong>零门槛快速体验</strong>：打开小程序无需绑定教务账号，进入「课表」页点击「先用本机演示课表体验（不上传云端）」，即刻加载 9 门示范课，零云写入完整体验全部纯客户端功能，支持一键退出清除。</li>
    <li><strong>真实课表日常使用</strong>：通过 wx.chooseMessageFile 从微信聊天导入教务 Excel，或上传 12 门课清晰截图识别并人工校对保存；粘贴班群调课通知先生成带原文依据的提案，确认后事务拆分生效且 10 秒内可整项撤销。</li>
    <li><strong>源码本地复现构建</strong>：解压同包 04_岭南小栈完整源码.zip 至全新空目录，使用 Node.js 24 在「源代码」目录执行 npm ci --ignore-scripts → npm run typecheck → npm run build，用微信开发者工具导入生成的 dist/ 目录即可运行预览。</li>
  </ul>

  <h2><span class="num">(2)</span>描述项目的亮点</h2>
  <ul>
    <li><strong>AI 限定周次非破坏性调课 + 10 秒整项无损撤销</strong>：先出带原文依据提案，取消不动原表；确认后在云数据库事务内拆分指定周次并保留其余周次，附 SHA-256 幂等重试凭据，10 秒内一键整项无损还原。</li>
    <li><strong>LLM 语义解耦 + 确定性规则引擎 + 逐句出处防幻觉</strong>：模型仅承担语义解析、多模态识别与语料归纳，计算排程交由规则引擎；升学与部门问答由服务端注入官方核查语料，升学逐句核验出处失败退回原文，未收录分数线由本地守门 0 云调用直接拦截。</li>
    <li><strong>30 位零隐私空档位掩码协作</strong>：把工作日 30 个大节压缩为 LN-W周次-8位十六进制短口令，不含姓名、课名与教室，支持最多 8 人空闲热力比对、跨周标「待更新」防混算并一键直达专注计时。</li>
    <li><strong>全周期个人学习效率闭环</strong>：2026-12-24 纯客户端升级补齐学习效率看板与月度热力图、自定义习惯打卡与近 30 天补签、跨课程作业四象限、课堂笔记一键按行转待办、首页 0 云全文检索与快捷提案卡。</li>
    <li><strong>数据主权可控与零依赖认证加密</strong>：12 键本机备份内置纯前端 PBKDF2-HMAC-SHA256 + CTR + HMAC 认证加密与原子回滚；6 类数据删后先入 30 天回收站，支持 Markdown/纯文本复盘导出；首设本机 AI 隐私总开关与单次上下文开关，关断后严格 0 云调用。</li>
    <li><strong>极低边际成本治理与无障碍视觉体验</strong>：90%+ 高频操作零云本机运行，叠加记账闸门与 50 元月熔断（2026-12 实测 172 次仅 ¥0.0436）；全站采用 Liquid Glass 双层秩序、WCAG AA 对比度及深色/减透明/省电三档降级。</li>
  </ul>

  <h2><span class="num">(3)</span>AI测试技术落地使用情况概述</h2>
  <p>针对大模型输出不确定性、幻觉越界、审核误拒、延迟超时与成本失控五大工程风险，项目落地了「冻结基准题集 + 自动化评测执行器 + 离线守卫重放 + 真实云端验证 + 1873 项全量回归门禁」的完整 AI 测试与质量保障体系。</p>
  <ul>
    <li><strong>多场景冻结测试集与静态预检</strong>：冻结 4 套基准（课表原图 3 张 + 0.55× 低清 3 张、部门 14 题、升学 10 事实 + 4 守门、课表助手 12 题及 13 门课快照），通过 npm run check:national:static 锁定题号、预算与段落引用，杜绝改题刷分。</li>
    <li><strong>预算止损与分层耗时评测执行器</strong>：自研 eval-national-vision.cjs、eval-national-questions.cjs 与 eval-lost-found.cjs，执行前探针登记账本快照，记录服务端审核/模型分拆耗时、端到端 P50/P95、截断标记及失物 Recall@1/3/5，异常自动止损。</li>
    <li><strong>TDD 缺陷闭环与端上多宽复排</strong>：实测暴露的第三方审核将系统提示词误判为注入、视觉模型数组字段退化为字符串、相对时间编造日期与微信 45009 日配额错误均以先红后绿 TDD 彻底修复；落地 1873/1873 自动化单测、5 组 miniprogram-automator 核心旅程、28 页×3 档 84 项 + 新 4 屏零横向溢出复排与云函数逐字节 SHA-256 部署回读。</li>
  </ul>
  <table>
    <tr><th>测试场景与冻结样本</th><th>核心质量与安全实测指标</th><th>实测时延</th><th>单批费用</th><th>测试结论与工程落地动作</th></tr>
    <tr><td>课表截图识别（原图 3 张 / 12 门课）</td><td>3/3 成功；字段正确 252/252（100.00%）</td><td>P50 38.2s / P95 38.8s</td><td>¥0.008030</td><td>达标（&gt;=90%）；明确 12 门课清晰截图边界，整学期引导 Excel</td></tr>
    <tr><td>课表截图识别（低清 0.55x 3 张）</td><td>2/3 成功；正确 135/168（80.36%，0 编造）；1 张 59.9s 超时</td><td>P50 36.8s / 超时 59.9s</td><td>¥0.008153</td><td>未达 90% 线如实记录；实证人工草稿校对不可或缺</td></tr>
    <tr><td>学生部门问答（冻结 14 题）</td><td>14/14 成功；上屏未支持事实 0/14</td><td>端到端 P50 16.9s / P95 26.5s</td><td>¥0.002474+</td><td>0 编造达标；f04/f11/f14 修复全准确上屏（f07/f12 待人工签字）</td></tr>
    <tr><td>升学政策问答（10 事实 + 4 守门）</td><td>事实 9/10（90%）；守门第 1 轮 4/4 本地零云拦截</td><td>12.0s–24.1s（&lt;=8s 线 0/9）</td><td>计入月账本</td><td>事实达标；保留 f09 越界拦截与历史 8s 未过记录，原文先行+取消+降级</td></tr>
    <tr><td>课表助手协议（冻结 12 题）</td><td>修复审核劫持后 12/12 机判全过（0 劫持/0 超时）</td><td>端到端 P50 15.6s / P95 28.9s</td><td>计入月账本</td><td>协议与真云限定周次变更+撤销（原 51 门课无损）闭环通过</td></tr>
    <tr><td>失物 AI 双链路冒烟（起草+重排）</td><td>2/2 真云通；safety.checked=true；Recall@1/3/5 均 3/3</td><td>起草 19.9s / 匹配 14.0s</td><td>¥0.000542</td><td>临时云图 deleted=1 零残留；0 私密泄露，当场修复字符串解析兼容</td></tr>
    <tr><td>权限、成本与门禁</td><td>lost_found_* 8/8 集合直读返回 -502003；172 次仅 ¥0.0436</td><td>1873/1873 单测；84/84 布局</td><td>月限 ¥50（0.087%）</td><td>ai 22/22 与 lost-found 16/16 回读一致；12-23 审计 0 漏洞，12-25 复验 0 高危/严重</td></tr>
  </table>
  <div class="callout red"><div class="ct">测试诚实边界声明</div>所有云端评测与失败样本均原样归档于仓库 docs/evidence/national-2026-12/；双端真机实拍、多微信号并发交接、部门 14 题人工签字单与 3–5 名本校学生体验版试用表尚未执行，均如实列为待推进项，不伪造任何未实测数据。</div>

  <h2><span class="num">(4)</span>描述项目中涉及的关键技术</h2>
  <figure class="full"><img src="{img_to_data_uri(img_paths['arch'])}" alt="系统四层解耦架构图"><figcaption>系统架构图  四层解耦设计与 4 个独立云函数职责拓扑</figcaption></figure>
  <figure class="full"><img src="{img_to_data_uri(img_paths['isolation'])}" alt="三域数据所有权与隐私隔离图"><figcaption>数据隔离图  本机隐私域、OPENID 本人隔离域与失物双集合受控域边界</figcaption></figure>
  <figure class="full"><img src="{img_to_data_uri(img_paths['ai_pipe'])}" alt="AI Fail-Closed 双向安全与成本治理流水线"><figcaption>安全治理图  AI 请求全生命周期 Fail-Closed 双向审核与三级成本熔断流水线</figcaption></figure>
  {code_html}

  <h2><span class="num">(5)</span>项目相关的图片 / 照片</h2>
  <p>以下 12 幅运行画面均采自微信开发者工具模拟器实时运行状态（符合官网无真机时接受模拟器联调与预览规则）；完整 30fps 连续实操演示见同提交包 03_岭南小栈演示视频.mp4（4 分 20 秒，无 PPT 动画）。</p>
  {''.join(gallery_html)}

  <h2><span class="num">(6)</span>项目之前是否发表过或获奖，请说明</h2>
  <div class="callout"><div class="ct">明确声明：否（无往届发表或获奖记录）</div>本项目「岭南小栈」系广东岭南职业技术学院 Inlux 团队面向第九届传智杯（2026 年）「AI 微信小程序开发挑战赛」全新原创构思、从零设计并研发的微信小程序作品，此前从未在任何往届竞赛、论文或商业平台发表或获奖。本届内于 2026 年 11 月 17 日完成省赛提交并晋级全国总决赛，本次提交为本届国赛完整升级终版。</div>

  <h2><span class="num">(7)</span>若项目是在其他项目基础上优化，请说明优化部分</h2>
  <p>本项目核心业务代码、界面设计与云函数逻辑全部由团队原创自研，<strong>并非在他人开源成品或往届既有项目基础上二次修改</strong>（合规引用 TypeScript 5.9、wx-server-sdk 4.0、SheetJS xlsx 0.20.3 等基础开源库；学校与升学公开资料均取自官方公开页并标注核查日期与原文链接，不抓取转载微信公众号正文）。</p>
  <h3>本届省赛版（2026-11-17）至国赛终版（2026-12-26）团队内部核心优化对照</h3>
  <table>
    <tr><th>优化维度</th><th>省赛提交版（2026-11-17 · 0bc5742）</th><th>国赛提交终版（2026-12-26 · {COMMIT_SHORT}）核心优化内容</th></tr>
    <tr><td>产品功能与页面规模</td><td>4 个主入口基础版</td><td>扩展至 32 个原生页面：补齐失物招领、课表工具箱（30 位空档/绩点/.ics）、防注水专注计时、Canvas 2D 海报、效率看板热力图、习惯补签、作业四象限、课堂笔记转待办、首页 0 云全文检索、30 天回收站与可读导出</td></tr>
    <tr><td>AI 融合与测试实测</td><td>3 个基础落点，缺系统真云评测</td><td>扩至 8 项 AI 矩阵；完成 4 套冻结题集真云评测、失物 AI 双链路冒烟、真实月度成本看板与本机 AI 隐私总开关</td></tr>
    <tr><td>数据安全与可靠性</td><td>基础 OPENID 隔离与单键本机存储</td><td>验证失物 8 集合直读 8/8 返回 -502003；修复审核误拒与 45009 日配额独立映射；新增 12 键原子回滚备份、纯前端 PBKDF2+CTR+HMAC 口令认证加密与 30 天回收站</td></tr>
    <tr><td>视觉体验与无障碍</td><td>初代红白界面</td><td>完成 Apple HIG 去 AI 味 + Liquid Glass 双层重构、WCAG AA 对比度门禁、深色/减透明/省电三档降级，28 页×3 档 84 项 + 新 4 屏零横向溢出</td></tr>
    <tr><td>自动化工程与演示</td><td>1025 项测试；旧版短视频</td><td>扩至 1873/1873 全量测试通过；ai 与 lost-found 云函数逐字节部署回读一致；重录 30fps 4 分 20 秒 32 页十章连续实操视频（无 PPT 动画）并通过源码空目录干净复现构建</td></tr>
  </table>
</main>
</body>
</html>
"""
    out_html = OUT_DIR / '岭南小栈-作品介绍文档.html'
    out_html.write_text(html, encoding='utf-8')
    return out_html


def verify_docx(path: Path) -> dict:
    d = docx.Document(str(path))
    full_text = '\n'.join(p.text for p in d.paragraphs)
    for idx in range(1, 8):
        if f'({idx}) ' not in full_text:
            raise ValueError(f'DOCX 缺少第 ({idx}) 节标题')
    media = [r for r in d.part.package.parts if '/media/' in str(r.partname)]
    return {
        'docx': str(path),
        'bytes': path.stat().st_size,
        'paragraphs': len(d.paragraphs),
        'tables': len(d.tables),
        'embeddedImages': len(media),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description='Generate standalone online-importable intro doc (DOCX/HTML/MD).')
    parser.add_argument(
        '--live-shots',
        type=Path,
        default=DEFAULT_LIVE_SHOTS,
        help='Directory containing live simulator screenshots (timetable-demo.png, etc.).',
    )
    args = parser.parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    img_paths = extract_diagrams_and_images(args.live_shots)
    out_docx = build_docx(img_paths)
    out_md = build_markdown(img_paths)
    out_html = build_html(img_paths)
    report = {
        'docx': verify_docx(out_docx),
        'html': {'path': str(out_html), 'bytes': out_html.stat().st_size},
        'markdown': {'path': str(out_md), 'bytes': out_md.stat().st_size},
        'images': len(img_paths),
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
