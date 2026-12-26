/**
 * 课表 .xlsx 零依赖纯前端生成器（设计稿 timetable-v2-fusion-2026-12 / 05 屏）。
 *
 * 权衡与约束：
 * - 不在小程序主包引入 SheetJS（节省 ~860KB 包体积），也不走云存储往返；
 * - 用纯 TypeScript 生成标准 OpenXML（未压缩 STORE ZIP + inlineStr sheet1.xml），
 *   产出与 `cloudfunctions/timetable/parse.ts` 完全兼容的教务网格课表 .xlsx，
 *   经微信聊天转发后，对方走既有「文件导入」管线即可无损回环解析。
 */
import { Course, SectionRange } from './types';
import { condenseWeeks } from './weeks';

const WEEKDAY_HEADERS = ['节次', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
const BIG_ROW_LABELS = ['一', '二', '三', '四', '五', '六'];
const COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    let code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i += 1;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeU16(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
}

function writeU32(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/** 构造未压缩（STORE，method=0）的标准 ZIP 二进制包。 */
function buildZip(entries: ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encodeUtf8(entry.name);
    const data = entry.data;
    const sum = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length + data.length);
    writeU32(local, 0, 0x04034b50);
    writeU16(local, 4, 20);
    writeU16(local, 6, 0x0800); // UTF-8 filename
    writeU16(local, 8, 0); // STORE
    writeU16(local, 10, 0);
    writeU16(local, 12, 0);
    writeU32(local, 14, sum);
    writeU32(local, 18, data.length);
    writeU32(local, 22, data.length);
    writeU16(local, 26, nameBytes.length);
    writeU16(local, 28, 0);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    writeU32(central, 0, 0x02014b50);
    writeU16(central, 4, 20);
    writeU16(central, 6, 20);
    writeU16(central, 8, 0x0800);
    writeU16(central, 10, 0);
    writeU16(central, 12, 0);
    writeU16(central, 14, 0);
    writeU32(central, 16, sum);
    writeU32(central, 20, data.length);
    writeU32(central, 24, data.length);
    writeU16(central, 28, nameBytes.length);
    writeU16(central, 30, 0);
    writeU16(central, 32, 0);
    writeU16(central, 34, 0);
    writeU16(central, 36, 0);
    writeU32(central, 38, 0);
    writeU32(central, 42, offset);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = new Uint8Array(22);
  writeU32(eocd, 0, 0x06054b50);
  writeU16(eocd, 4, 0);
  writeU16(eocd, 6, 0);
  writeU16(eocd, 8, entries.length);
  writeU16(eocd, 10, entries.length);
  writeU32(eocd, 12, centralSize);
  writeU32(eocd, 16, offset);
  writeU16(eocd, 20, 0);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

/** 把单条课程 + 节次区间格式化为 `parse.ts` 可无损回环解析的单元格条目文本。 */
export function formatCourseCellEntry(course: Course, range: SectionRange, totalWeeks = 20): string {
  const tokens: string[] = [];
  const name = course.name.trim().replace(/[\r\n\t]+/g, '').replace(/\s+/g, '_');
  tokens.push(name || '未命名课程');
  if (course.credits.trim() !== '') tokens.push(course.credits.trim());
  if (course.teacher.trim() !== '') tokens.push(course.teacher.trim().replace(/\s+/g, ''));

  const span = Number.isInteger(totalWeeks) && totalWeeks >= 1 && totalWeeks <= 30 ? totalWeeks : 20;
  const weekToken = course.weeksRecognized && course.weeks.length > 0
    ? `[${condenseWeeks(course.weeks).replace(/、/g, ',')}]周`
    : (course.weekText.trim() !== '' ? course.weekText.trim() : `[1-${span}]周`);
  tokens.push(weekToken);
  tokens.push(`${range.start}-${range.end}节`);

  if (course.location.trim() !== '') tokens.push(course.location.trim().replace(/\s+/g, ''));
  if (course.campus.trim() !== '') tokens.push(course.campus.trim().replace(/\s+/g, ''));
  if (course.siteNumber.trim() !== '') tokens.push(course.siteNumber.trim().replace(/\s+/g, ''));
  return tokens.join(' ');
}

/** 把课程列表排成 8×8 网格二维数组（元信息行 + 星期表头行 + 六大节行）。 */
export function buildExportRows(courses: Course[], semesterName: string, totalWeeks = 20): string[][] {
  const term = semesterName.trim() !== '' ? semesterName.trim() : '2026-2027学年第一学期';
  const rows: string[][] = [
    [`广东岭南职业技术学院${term} 班级课表`],
    [...WEEKDAY_HEADERS],
  ];
  const grid: string[][][] = BIG_ROW_LABELS.map(() =>
    Array.from({ length: 7 }, () => [] as string[]),
  );

  for (const course of courses) {
    if (course.weekday < 1 || course.weekday > 7) continue;
    const ranges = course.sectionRanges.length > 0
      ? course.sectionRanges
      : (course.startSection >= 1 && course.endSection >= course.startSection
        ? [{ start: course.startSection, end: course.endSection }]
        : []);
    for (const range of ranges) {
      const firstRow = Math.max(1, Math.min(6, Math.ceil(range.start / 2)));
      const lastRow = Math.max(firstRow, Math.min(6, Math.ceil(range.end / 2)));
      const entry = formatCourseCellEntry(course, range, totalWeeks);
      for (let r = firstRow; r <= lastRow; r += 1) {
        const bucket = grid[r - 1][course.weekday - 1];
        if (!bucket.includes(entry)) bucket.push(entry);
      }
    }
  }

  for (let r = 0; r < BIG_ROW_LABELS.length; r += 1) {
    const line = [BIG_ROW_LABELS[r]];
    for (let d = 0; d < 7; d += 1) {
      line.push(grid[r][d].join('\n\n'));
    }
    rows.push(line);
  }
  return rows;
}

function buildSheetXml(rows: string[][]): string {
  const rowXml: string[] = [];
  for (let r = 0; r < rows.length; r += 1) {
    const cells: string[] = [];
    const row = rows[r];
    for (let c = 0; c < row.length; c += 1) {
      const val = row[c] ?? '';
      if (val === '') continue;
      const ref = `${COL_LETTERS[c] ?? 'A'}${r + 1}`;
      cells.push(`<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`);
    }
    rowXml.push(`<row r="${r + 1}">${cells.join('')}</row>`);
  }
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + `<sheetData>${rowXml.join('')}</sheetData>`
    + '</worksheet>';
}

/** 生成标准 .xlsx 文件字节流，可直接写入本地文件并经微信转发。 */
export function buildTimetableWorkbookBytes(courses: Course[], semesterName: string, totalWeeks = 20): Uint8Array {
  const rows = buildExportRows(courses, semesterName, totalWeeks);
  const contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
    + '</Types>';
  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '</Relationships>';
  const workbook = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<sheets><sheet name="课程表" sheetId="1" r:id="rId1"/></sheets>'
    + '</workbook>';
  const wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
    + '</Relationships>';
  const sheet1 = buildSheetXml(rows);

  return buildZip([
    { name: '[Content_Types].xml', data: encodeUtf8(contentTypes) },
    { name: '_rels/.rels', data: encodeUtf8(rels) },
    { name: 'xl/workbook.xml', data: encodeUtf8(workbook) },
    { name: 'xl/_rels/workbook.xml.rels', data: encodeUtf8(wbRels) },
    { name: 'xl/worksheets/sheet1.xml', data: encodeUtf8(sheet1) },
  ]);
}

/** 将 .xlsx 写入本机用户目录并返回路径与推荐文件名。 */
export function writeTimetableWorkbookFile(courses: Course[], semesterName: string, totalWeeks = 20): { filePath: string; fileName: string } {
  if (courses.length === 0) throw new Error('当前学期还没有可分享的课程');
  const bytes = buildTimetableWorkbookBytes(courses, semesterName, totalWeeks);
  const safeTerm = (semesterName.trim() || '我的课表').replace(/[\\/:*?"<>|\s]+/g, '-').slice(0, 24);
  const fileName = `${safeTerm}.xlsx`;
  if (typeof wx === 'undefined' || typeof wx.getFileSystemManager !== 'function') {
    throw new Error('当前环境不支持导出课表文件');
  }
  const userDir = (wx as unknown as { env?: { USER_DATA_PATH?: string } }).env?.USER_DATA_PATH ?? '';
  if (userDir === '') throw new Error('无法定位本机文件目录');
  const filePath = `${userDir}/${fileName}`;
  const fs = wx.getFileSystemManager();
  const ab = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(ab).set(bytes);
  fs.writeFileSync(filePath, ab);
  return { filePath, fileName };
}
