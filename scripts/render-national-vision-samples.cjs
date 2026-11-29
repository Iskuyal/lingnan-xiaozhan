/**
 * `.xls` 课表 → 脱敏多版式截图 + 逐字段真值标注。
 *
 * 用法：
 *   node scripts/render-national-vision-samples.cjs --source "<课表 .xls 路径>"
 *   node scripts/render-national-vision-samples.cjs --source "<路径>" --out artifacts/national-vision-samples
 *
 * ## 为什么脚本里没有硬编码源路径
 *
 * 真实课表含教师姓名、班级、学院等个人信息，**原表与渲染图绝不入库**（`.gitignore` 已忽略
 * `artifacts/`）。源路径只由命令行传入，脚本本身只抵押解后的脱敏结果与哈希。
 *
 * ## 脱敏规则（全部替换为虚构值，映射表固定可复现）
 *
 * - 教师姓名 → `师A`…`师AD`（按出现顺序编号）
 * - 楼宇 + 房号 → `教学楼NN-MMM` 形态的虚构编号
 * - 校区 / 学院 / 专业 / 班级 / 人数 / 学分 → 统一写虚构值或直接不渲染
 * - **课程名保留原值**：计划要求的脱敏对象是「学院/专业/班级/姓名/教师」，
 *   课程名（如「高等数学」「大学美育」）属通用课程目录，不指向个人。保留原值才能让
 *   「课程名」这一字段的判分有真实难度——换成 `课程01` 会把全角括号、多字长名这些
 *   真实识别难点一起抹掉，测出来的准确率会虚高。
 *
 * 做这层「换名」而不是直接打码，是因为评测要比对**字段值是否被识别出来**；
 * 打了码就没有真值可比。换名后真值表里的期望值仍是可核对的字符串。
 *
 * ## 三张图的版式差异（对应评测计划要求的「不同版式 / 清晰度」）
 *
 * 1. `01-grid-large`：表格网格版，390 宽度、单列宽、字号大、白底 —— 最易识别的基线。
 * 2. `02-grid-compact`：紧凑表格，字号小、有交替底色、整表一屏 —— 检验小字与底色干扰。
 * 3. `03-card-list`：卡片列表版（非表格），课程按「星期 + 节次」成卡片 —— 检验非表格版式。
 *
 * 每张都另存一份 `@lowres` 低分辨率变体（缩放 0.55 + JPEG 质量压缩后转回 PNG），
 * 作为「清晰度」维度的第四、五、六张。所有图都写进 `artifacts/national-vision-samples/`。
 *
 * ## 产出
 *
 * - `NN-name.png`：渲染图
 * - `NN-name@lowres.png`：低清晰度变体
 * - `truth.json`：逐字段真值（`images[].truth.courses[]`，字段与 vision 提示词同名）
 * - `manifest.json`：源文件哈希、每张图的 SHA256、脱敏映射表、生成时间
 *
 * **只写文件名与哈希进仓库**：本脚本产物落在 `artifacts/`（gitignore），
 * 评测记录（`docs/evidence/national-2026-12/vision-first-eval.md`）只引用文件名与 SHA256。
 */

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { tmpdir } = require('node:os');
const XLSX = require('xlsx');

const ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(ROOT, 'artifacts/national-vision-samples');

/** `.xls` 里节次行 → 节次区间。行号来自实际表结构（第 6/7/10/11/13/14 行）。 */
const SECTION_ROWS = new Map([
  [5, { start: 1, end: 2, period: '上午' }],
  [6, { start: 3, end: 4, period: '上午' }],
  [9, { start: 5, end: 6, period: '下午' }],
  [10, { start: 7, end: 8, period: '下午' }],
  [12, { start: 9, end: 10, period: '晚上' }],
  [13, { start: 11, end: 12, period: '晚上' }],
]);

/** 列 2..8 对应星期一到星期日。 */
const WEEKDAY_COLUMNS = new Map([[2, 1], [3, 2], [4, 3], [5, 4], [6, 5], [7, 6], [8, 7]]);

const CELL_LINE = /^(.*?)\s+([\d.]+)\s+(\S+?)\s+\[([^\]]+)\]周\s+(\d+)-(\d+)节\s+(.*)$/u;

function parseArgs(argv) {
  const options = { source: '', out: DEFAULT_OUT, scale: 2, maxCourses: 0 };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--source') options.source = argv[(index += 1)] ?? '';
    else if (arg.startsWith('--source=')) options.source = arg.slice('--source='.length);
    else if (arg === '--out') options.out = path.resolve(argv[(index += 1)] ?? '');
    else if (arg.startsWith('--out=')) options.out = path.resolve(arg.slice('--out='.length));
    else if (arg === '--scale') options.scale = Number(argv[(index += 1)] ?? 2);
    else if (arg.startsWith('--scale=')) options.scale = Number(arg.slice('--scale='.length));
    // `--max-courses=N`：只保留前 N 门课（按星期与节次排序后取）。
    // 为什么需要：`ai` 云函数的 `AI_MAX_TOKENS` 硬钳在 8192，而当前模型每门课约 900 完成 token，
    // 72 门课（约 64800 token）单次调用根本装不下；实测纯模型跑整表要 88.3 秒且输出被截断。
    // 想拿到真实字段准确率，样本规模必须落在模型能力内，并在证据里写明降规模的理由。
    else if (arg === '--max-courses') options.maxCourses = Number(argv[(index += 1)] ?? 0);
    else if (arg.startsWith('--max-courses=')) options.maxCourses = Number(arg.slice('--max-courses='.length));
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`未知参数：${arg}`);
  }
  return options;
}

function expandWeeks(raw) {
  const weeks = new Set();
  for (const part of String(raw).split(/[,，]/u)) {
    const piece = part.trim();
    if (piece === '') continue;
    const range = piece.match(/^(\d+)\s*-\s*(\d+)$/u);
    if (range) {
      for (let week = Number(range[1]); week <= Number(range[2]); week += 1) weeks.add(week);
      continue;
    }
    if (/^\d+$/u.test(piece)) weeks.add(Number(piece));
  }
  return [...weeks].sort((a, b) => a - b);
}

/**
 * 解析源表为结构化课程记录（含真实姓名，仅在内存里）。
 * 返回 `{ meta, courses }`；任何一行解析不出都记进 `unparsed` 让调用方看见，不静默丢弃。
 */
function parseSchedule(sourceFile) {
  const workbook = XLSX.readFile(sourceFile);
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: '' });
  const courses = [];
  const unparsed = [];

  for (const [rowIndex, section] of SECTION_ROWS) {
    const row = rows[rowIndex];
    if (!row) continue;
    for (const [columnIndex, weekday] of WEEKDAY_COLUMNS) {
      const cell = String(row[columnIndex] ?? '').trim();
      if (cell === '') continue;
      for (const line of cell.split('\n')) {
        const text = line.trim();
        if (text === '') continue;
        const match = text.match(CELL_LINE);
        if (!match) {
          unparsed.push({ row: rowIndex, weekday, text });
          continue;
        }
        const weeks = expandWeeks(match[4]);
        if (weeks.length === 0) {
          unparsed.push({ row: rowIndex, weekday, text });
          continue;
        }
        courses.push({
          rawName: match[1].trim(),
          credits: match[2],
          rawTeacher: match[3],
          weekText: `[${match[4]}]周`,
          weeks,
          weekday,
          startSection: Number(match[5]),
          endSection: Number(match[6]),
          rawLocation: match[7].trim(),
          period: section.period,
          rowSection: [section.start, section.end],
        });
      }
    }
  }
  return { courses, unparsed, meta: { sheetNames: workbook.SheetNames } };
}

/**
 * 生成确定性的脱敏映射：同名的真实值永远映射到同一个虚构值。
 * `teachingBuilding` 从地点里取第一段（楼宇），房号取第二段。
 */
function buildAnonymizer(courses) {
  const teachers = new Map();
  const names = new Map();
  const buildings = new Map();
  const rooms = new Map();

  const label = (index) => {
    let remaining = index;
    let text = '';
    do {
      text = String.fromCharCode(65 + (remaining % 26)) + text;
      remaining = Math.floor(remaining / 26) - 1;
    } while (remaining >= 0);
    return text;
  };

  // 先过一遍楼宇，保证房号前缀用的是稳定的楼宇序号。
  for (const course of courses) {
    if (!teachers.has(course.rawTeacher)) teachers.set(course.rawTeacher, `师${label(teachers.size)}`);
    const building = course.rawLocation.split('-')[0] ?? course.rawLocation;
    if (!buildings.has(building)) buildings.set(building, `教学楼${String(buildings.size + 1).padStart(2, '0')}`);
  }
  // 再给房号编号：同一楼宇内按首次出现顺序，前缀取楼宇序号，避免跨楼撞号。
  const roomIndexByBuilding = new Map();
  for (const course of courses) {
    const segments = course.rawLocation.split('-');
    const building = segments[0] ?? course.rawLocation;
    const room = segments[1] ?? '';
    if (room === '') continue;
    const key = `${building}|${room}`;
    if (rooms.has(key)) continue;
    const buildingIndex = [...buildings.keys()].indexOf(building) + 1;
    const next = (roomIndexByBuilding.get(building) ?? 0) + 1;
    roomIndexByBuilding.set(building, next);
    rooms.set(key, `${buildingIndex}${String(next).padStart(2, '0')}`);
  }

  return {
    teachers,
    names,
    buildings,
    rooms,
    maps: {
      teachers: Object.fromEntries(teachers),
      buildings: Object.fromEntries(buildings),
    },
  };
}

/** 脱敏后的课程：字段名与 `VISION_SYSTEM` 的 JSON 结构一致，方便直接当真值。 */
function anonymizeCourse(course, anonymizer) {
  const segments = course.rawLocation.split('-').map((item) => item.trim()).filter((item) => item !== '');
  const building = segments[0] ?? course.rawLocation;
  const room = segments[1] ?? '';
  const safeBuilding = anonymizer.buildings.get(building) ?? '教学楼00';
  const safeRoom = room === '' ? '' : (anonymizer.rooms.get(`${building}|${room}`) ?? '000');
  return {
    name: course.rawName,
    teacher: anonymizer.teachers.get(course.rawTeacher),
    weekday: course.weekday,
    startSection: course.startSection,
    endSection: course.endSection,
    weekText: course.weekText,
    weeks: course.weeks,
    location: safeRoom === '' ? safeBuilding : `${safeBuilding}-${safeRoom}`,
    campus: '示例校区',
    credits: course.credits,
    period: course.period,
  };
}

const WEEKDAY_LABEL = ['', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];
const PERIOD_ROWS = [
  { period: '上午', sections: [[1, 2], [3, 4]] },
  { period: '下午', sections: [[5, 6], [7, 8]] },
  { period: '晚上', sections: [[9, 10], [11, 12]] },
];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;');
}

/** 某格（星期 + 节次区间）里的全部课程。 */
/**
 * 某格（星期 + 节次区间）里的全部课程。
 *
 * **按起始节归行，一门课只出现一次**：源表里有一批跨节的大块课（周六的 `1-4`、`5-8`、`9-12`）。
 * 1. 用 `startSection===start && endSection===end` 精确匹配会让它们在每行都落空——
 *    图上不显示、真值却计入分母，2026-11-29 首评把周六 16 门判成「模型漏识别」；
 * 2. 改成「起始节落在本行」后又能匹配多行，同一课在 1-2 与 3-4 行各画一次，模型会重复识别。
 * 现在收窄为首行渲染：只在这一门课**起始节所属的那一行**出现，块内另标完整节次范围。
 */
function cellCourses(courses, weekday, start, end) {
  return courses.filter((course) => course.weekday === weekday
    && course.startSection >= start && course.startSection <= end
    // 每门课只画在起始节所属的那一行：跨节块课（1-4/5-8/9-12）若按区间匹配会在多行各画一次。
    && course.startSection === start);
}

function courseBlock(course, variant) {
  // 跨节块课（start≠end）要标出完整范围：否则同一门课在多行里长得一样，模型与人工都无法判断归属。
  const span = course.startSection === course.endSection
    ? ''
    : `<span class="s">第${course.startSection}-${course.endSection}节</span>`;
  if (variant === 'card') {
    return `<div class="card">
      <div class="card-name">${escapeHtml(course.name)}</div>
      <div class="card-meta">${escapeHtml(course.teacher)}</div>
      <div class="card-meta">${escapeHtml(course.weekText)}</div>
      ${span === '' ? '' : `<div class="card-meta">${span}</div>`}
      <div class="card-meta">${escapeHtml(course.location)}</div>
    </div>`;
  }
  return `<div class="course">
    <span class="n">${escapeHtml(course.name)}</span>
    <span class="t">${escapeHtml(course.teacher)}</span>
    <span class="w">${escapeHtml(course.weekText)}</span>
    ${span}
    <span class="l">${escapeHtml(course.location)}</span>
  </div>`;
}

/** 云函数 `AI_MAX_IMAGE_BYTES` 默认 1MB；样本必须留出余量，否则上传就被拒，评测跑不起来。 */
const SAFE_IMAGE_BYTES = 900 * 1024;

const BASE_CSS = `
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",sans-serif;background:#fff;color:#1a1a1a}
  .sheet{padding:16px}
  h1{font-size:${'{{title}}'}px;font-weight:700;margin-bottom:4px}
  .sub{color:#666;margin-bottom:10px}
  table{width:100%;border-collapse:collapse;table-layout:fixed}
  th,td{border:1px solid #c9c9c9;vertical-align:top;padding:${'{{pad}}'}px}
  th{background:#eef1f5;text-align:center;font-weight:600}
  .period{background:#f6f7f9;text-align:center;font-weight:600;writing-mode:horizontal-tb}
  .sec{background:#fafbfc;text-align:center;color:#555}
  .course{display:flex;flex-direction:column;gap:1px;margin-bottom:3px}
  .course .n{font-weight:600}
  .course .t,.course .w,.course .l{color:#444}
`;

const VARIANTS = {
  grid: {
    title: 20,
    pad: 8,
    fontSize: 15,
    lineHeight: 1.34,
    // 真实课表截图是宽表：7 个星期列挤在 390px 里会把课程名压成竖排单字，
    // 那不是「难样本」而是无效样本（人也读不出）。这里按横屏截图的常见宽度渲染。
    width: 900,
    caption: '表格网格版（横屏宽表，每格列出课程/教师/周次/地点）',
  },
  compact: {
    title: 13,
    pad: 2,
    fontSize: 9,
    lineHeight: 1.18,
    width: 500,
    caption: '紧凑表格版（小字、交替底色、整表一屏）',
  },
  card: {
    title: 16,
    pad: 8,
    fontSize: 13,
    lineHeight: 1.35,
    width: 390,
    caption: '卡片列表版（手机竖屏，按星期分组，非表格）',
  },
};

function buildGridHtml(courses, variant) {
  const config = VARIANTS[variant];
  const head = `<tr><th style="width:8%">时段</th><th style="width:7%">节次</th>${
    WEEKDAY_LABEL.slice(1).map((label) => `<th>${label}</th>`).join('')}</tr>`;
  let rowIndex = 0;
  const body = PERIOD_ROWS.map((periodRow) => periodRow.sections.map(([start, end], indexInPeriod) => {
    const periodCell = indexInPeriod === 0
      ? `<td class="period" rowspan="${periodRow.sections.length}">${periodRow.period}</td>` : '';
    const rowCells = WEEKDAY_LABEL.slice(1).map((_, weekdayIndex) => {
      const inCell = cellCourses(courses, weekdayIndex + 1, start, end);
      return `<td>${inCell.map((course) => courseBlock(course, 'grid')).join('')}</td>`;
    }).join('');
    const shade = variant === 'compact' && rowIndex % 2 === 1 ? ' style="background:#fcfcfd"' : '';
    rowIndex += 1;
    return `<tr${shade}>${periodCell}<td class="sec">${start}-${end}</td>${rowCells}</tr>`;
  }).join('')).join('');

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>脱敏课表（${variant}）</title>
<style>
${BASE_CSS.replace('{{title}}', config.title).replace('{{pad}}', config.pad)}
.sheet{font-size:${config.fontSize}px;line-height:${config.lineHeight}}
.course{font-size:${config.fontSize}px}
</style></head><body><div class="sheet">
<h1>示例学院 2026-2027 学年第一学期班级课表</h1>
<div class="sub">示例专业 · 示例班级 · 脱敏样本（${config.caption}）</div>
<table><thead>${head}</thead><tbody>${body}</tbody></table>
</div></body></html>`;
}

function buildCardHtml(courses, variant) {
  const config = VARIANTS[variant];
  const groups = WEEKDAY_LABEL.slice(1).map((label, index) => {
    const weekday = index + 1;
    const inDay = courses.filter((course) => course.weekday === weekday)
      .sort((a, b) => a.startSection - b.startSection || a.name.localeCompare(b.name));
    const items = inDay.length === 0
      ? '<div class="empty">无课</div>'
      : inDay.map((course) => `<div class="row">
          <div class="slot">${course.startSection}-${course.endSection}节</div>
          ${courseBlock(course, 'card')}
        </div>`).join('');
    return `<section class="day"><h2>${label}</h2>${items}</section>`;
  }).join('');

  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>脱敏课表（card）</title>
<style>
${BASE_CSS.replace('{{title}}', config.title).replace('{{pad}}', config.pad)}
.sheet{font-size:${config.fontSize}px;line-height:${config.lineHeight}}
.day{margin-bottom:10px}
.day h2{font-size:${config.fontSize + 2}px;border-left:3px solid #2f5fd0;padding-left:6px;margin-bottom:4px}
.row{display:flex;gap:6px;border-bottom:1px dashed #ddd;padding:3px 0}
.slot{flex:0 0 58px;color:#555}
.card{flex:1}
.card-name{font-weight:600}
.card-meta{color:#444}
.empty{color:#999;padding-left:6px}
</style></head><body><div class="sheet">
<h1>示例学院 2026-2027 学年第一学期班级课表</h1>
<div class="sub">示例专业 · 示例班级 · 脱敏样本（${config.caption}）</div>
${groups}
</div></body></html>`;
}

function chromePath() {
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe') : '',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ];
  const found = candidates.find((candidate) => candidate && fs.existsSync(candidate));
  if (!found) throw new Error('找不到 Chrome/Edge，无法渲染样本图。');
  return found;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function connectCdp(port) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`);
      const info = await response.json();
      if (info.webSocketDebuggerUrl) return info.webSocketDebuggerUrl;
    } catch {
      /* 还没起来 */
    }
    await sleep(250);
  }
  throw new Error('Chrome 调试端口没起来');
}

function openSocket(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let sequence = 0;
    const pending = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      if (message.id && pending.has(message.id)) {
        const { res, rej } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) rej(new Error(`${message.error.message} (${message.error.code})`));
        else res(message.result);
      }
    });
    socket.addEventListener('error', reject);
    socket.addEventListener('open', () => {
      resolve((method, params = {}, sessionId) => new Promise((res, rej) => {
        const id = (sequence += 1);
        pending.set(id, { res, rej });
        socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      }));
    });
  });
}

/** 渲染一张 HTML 为 PNG，返回 PNG 字节与 「逻辑宽 × 内容高」。 */
async function renderHtml(send, htmlFile, { width, scale }) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  try {
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', {
      width, height: 900, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    await send('Page.navigate', { url: `file:///${htmlFile.replace(/\\/gu, '/')}` }, sessionId);
    let size = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      await sleep(120);
      const { result } = await send('Runtime.evaluate', {
        expression: `(() => {
          if (document.readyState !== 'complete') return { ready: false };
          const rect = document.body.getBoundingClientRect();
          return { ready: true, layoutWidth: document.documentElement.clientWidth,
                   scrollWidth: document.documentElement.scrollWidth,
                   height: Math.ceil(rect.height + rect.top) };
        })()`,
        returnByValue: true,
      }, sessionId);
      const value = result.value;
      if (value && value.ready) {
        size = value;
        if (attempt >= 2) break;
      }
    }
    if (size === null || size.height === 0) throw new Error('页面没渲染出高度');
    if (size.scrollWidth > width) throw new Error(`样本横向溢出：${size.scrollWidth}px > ${width}px`);
    await sleep(300);

    // 先按目标倍率出图；超过安全体积就逐档降倍率。降的是 DPR 不是内容宽度，
    // 所以版式与字段一个不少，只是像素密度下降——这正好也是「清晰度」维度要覆盖的。
    const attempts = [scale, scale * 0.8, scale * 0.65, 1];
    let buffer = null;
    let usedScale = scale;
    for (const candidate of attempts) {
      const { data } = await send('Page.captureScreenshot', {
        format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height: size.height, scale: candidate },
      }, sessionId);
      buffer = Buffer.from(data, 'base64');
      usedScale = candidate;
      if (buffer.length <= SAFE_IMAGE_BYTES) break;
    }
    return { buffer, width, height: size.height, scale: usedScale };
  } finally {
    await send('Target.closeTarget', { targetId });
  }
}

/** 低清晰度变体：同一张 PNG 经 CDP 缩到 0.55 倍再截图，模拟远拍/压缩截图。 */
async function renderLowRes(send, pngFile, { width, height, ratio = 0.55 }) {
  const scaledWidth = Math.max(160, Math.round(width * ratio));
  const scaledHeight = Math.max(160, Math.round(height * ratio));
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  try {
    await send('Page.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', {
      width: scaledWidth, height: scaledHeight, deviceScaleFactor: 1, mobile: false,
    }, sessionId);
    const html = `<!doctype html><html><head><meta charset="utf-8"><style>
      *{margin:0;padding:0}body{width:${scaledWidth}px;height:${scaledHeight}px;overflow:hidden}
      img{width:${scaledWidth}px;height:${scaledHeight}px;display:block;image-rendering:auto;filter:blur(0.35px) contrast(0.94)}
    </style></head><body><img src="file:///${pngFile.replace(/\\/gu, '/')}"></body></html>`;
    const htmlFile = path.join(tmpdir(), `lowres-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
    fs.writeFileSync(htmlFile, html, 'utf8');
    try {
      await send('Page.navigate', { url: `file:///${htmlFile.replace(/\\/gu, '/')}` }, sessionId);
      await sleep(700);
      const { data } = await send('Page.captureScreenshot', {
        format: 'png', clip: { x: 0, y: 0, width: scaledWidth, height: scaledHeight, scale: 1 },
      }, sessionId);
      return { buffer: Buffer.from(data, 'base64'), width: scaledWidth, height: scaledHeight };
    } finally {
      fs.rmSync(htmlFile, { force: true });
    }
  } finally {
    await send('Target.closeTarget', { targetId });
  }
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

async function run() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log('用法：node scripts/render-national-vision-samples.cjs --source "<课表 .xls 路径>" [--out <目录>] [--scale 2]');
    return;
  }
  if (options.source === '' || !fs.existsSync(options.source)) {
    console.error('缺少有效的 --source（课表 .xls 路径）。');
    process.exitCode = 1;
    return;
  }

  const { courses, unparsed } = parseSchedule(options.source);
  if (courses.length === 0) {
    console.error('源表解析出 0 条课程，拒绝生成空样本。');
    process.exitCode = 1;
    return;
  }
  if (unparsed.length > 0) {
    console.warn(`有 ${unparsed.length} 行未能解析（已计入报告，不静默丢弃）：`);
    for (const item of unparsed.slice(0, 5)) console.warn(`  行${item.row} 星期${item.weekday}: ${item.text}`);
  }

  const anonymizer = buildAnonymizer(courses);
  let safeCourses = courses.map((course) => anonymizeCourse(course, anonymizer));
  if (options.maxCourses > 0 && safeCourses.length > options.maxCourses) {
    // 按「星期 → 起始节 → 课程名」排序后取前 N 门，保证跨版式选中的是同一批课（图与图可比）。
    safeCourses = safeCourses
      .slice()
      .sort((a, b) => a.weekday - b.weekday || a.startSection - b.startSection || a.name.localeCompare(b.name))
      .slice(0, options.maxCourses)
      .sort((a, b) => a.weekday - b.weekday || a.startSection - b.startSection || a.name.localeCompare(b.name));
    console.log(`按 --max-courses=${options.maxCourses} 截取样本：${courses.length} 门 → ${safeCourses.length} 门`);
    console.log('（原因：AI_MAX_TOKENS 硬钳 8192，当前模型每门课约 900 token，整表装不下）');
  }

  fs.mkdirSync(options.out, { recursive: true });

  const chrome = spawn(chromePath(), [
    '--headless=new', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--allow-file-access-from-files',
    `--user-data-dir=${path.join(tmpdir(), `vision-samples-${Date.now()}`)}`,
    `--remote-debugging-port=${9400 + (process.pid % 300)}`,
    'about:blank',
  ], { stdio: 'ignore' });
  const port = 9400 + (process.pid % 300);

  const images = [];
  try {
    const send = await openSocket(await connectCdp(port));
    for (const [index, variant] of ['grid', 'compact', 'card'].entries()) {
      const config = VARIANTS[variant];
      const html = variant === 'card' ? buildCardHtml(safeCourses, variant) : buildGridHtml(safeCourses, variant);
      const htmlFile = path.join(tmpdir(), `vision-sample-${variant}-${Date.now()}.html`);
      fs.writeFileSync(htmlFile, html, 'utf8');
      const baseName = `${String(index + 1).padStart(2, '0')}-${variant}`;
      try {
        const rendered = await renderHtml(send, htmlFile, { width: config.width, scale: options.scale });
        const pngFile = path.join(options.out, `${baseName}.png`);
        fs.writeFileSync(pngFile, rendered.buffer);
        const lowres = await renderLowRes(send, pngFile, { width: rendered.width, height: rendered.height });
        const lowresFile = path.join(options.out, `${baseName}@lowres.png`);
        fs.writeFileSync(lowresFile, lowres.buffer);

        // 该版式是否渲染出了全部课程：紧凑表格里同格多课会堆叠，不丢课但可能互相挤压。
        images.push({
          file: path.basename(pngFile),
          lowresFile: path.basename(lowresFile),
          variant,
          caption: config.caption,
          width: rendered.width,
          height: rendered.height,
          scale: rendered.scale,
          lowresWidth: lowres.width,
          lowresHeight: lowres.height,
          sha256: sha256(rendered.buffer),
          lowresSha256: sha256(lowres.buffer),
          bytes: rendered.buffer.length,
          truth: { courses: safeCourses.map((course) => ({
            name: course.name,
            teacher: course.teacher,
            weekday: course.weekday,
            startSection: course.startSection,
            endSection: course.endSection,
            weekText: course.weekText,
            location: course.location,
          })) },
        });
        console.log(`ok  ${path.basename(pngFile)}  ${rendered.width}×${rendered.height} @${rendered.scale}x  ${(rendered.buffer.length / 1024).toFixed(0)}KB  ${sha256(rendered.buffer).slice(0, 16)}…`);
      } finally {
        fs.rmSync(htmlFile, { force: true });
      }
    }
  } finally {
    chrome.kill();
  }

  const truthFile = path.join(options.out, 'truth.json');
  fs.writeFileSync(truthFile, `${JSON.stringify({
    note: '逐字段真值：脱敏后的虚构值。字段与 ai 云函数 vision 提示词同名，可直接用于判分。',
    generatedAt: new Date().toISOString(),
    source: { sha256: sha256(fs.readFileSync(options.source)), courseCount: courses.length, unparsedLines: unparsed.length },
    images,
  }, null, 2)}\n`, 'utf8');

  // manifest 里只放脱敏映射与哈希：真实姓名不进任何落盘文件。
  fs.writeFileSync(path.join(options.out, 'manifest.json'), `${JSON.stringify({
    generatedAt: new Date().toISOString(),
    sourceSha256: sha256(fs.readFileSync(options.source)),
    courses: courses.length,
    unparsedLines: unparsed.length,
    anonymized: true,
    mapping: {
      note: '教师与楼宇已换名；课程名保留原值（通用课程目录，不指向个人）。真实教师姓名仅存在于本次执行的内存中，不落盘、不入库。',
      teacherCount: anonymizer.teachers.size,
      buildingCount: anonymizer.buildings.size,
      courseNamesKept: anonymizer.names.size,
    },
    images: images.map((image) => ({
      file: image.file, lowresFile: image.lowresFile, variant: image.variant,
      sha256: image.sha256, lowresSha256: image.lowresSha256,
      width: image.width, height: image.height, bytes: image.bytes,
      courses: image.truth.courses.length,
    })),
    imageByteLimit: { limit: 1048576, safeTarget: SAFE_IMAGE_BYTES, note: '云函数 AI_MAX_IMAGE_BYTES 默认 1MB；超过安全余量会自动降 DPR 重出，不裁内容。' },
  }, null, 2)}\n`, 'utf8');

  console.log('');
  console.log(`已生成 ${images.length} 个版式 × 2（原图 + 低清）= ${images.length * 2} 张 PNG → ${path.relative(ROOT, options.out)}`);
  console.log(`真值：${path.relative(ROOT, truthFile)}（每图 ${safeCourses.length} 条课程 × 7 字段）`);
  console.log('注意：artifacts/ 已 gitignore，这些图与真值不入库；入库的只有哈希与评测记录。');
}

if (require.main === module) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { parseSchedule, buildAnonymizer, anonymizeCourse, expandWeeks, cellCourses, SECTION_ROWS, WEEKDAY_COLUMNS };
