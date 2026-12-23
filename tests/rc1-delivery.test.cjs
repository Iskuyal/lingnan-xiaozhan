const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

const tool = path.resolve('scripts/rc1-delivery/delivery.py');
function run(...args) {
  const result = spawnSync(process.platform === 'win32' ? 'python' : 'python3',
    ['-X', 'utf8', tool, ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}
function temp(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'rc1-delivery-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

test('RC1 演练包：错误视频在生成前被拒绝，不创建输出', t => {
  const dir = temp(t);
  const video = path.join(dir, '03_岭南小栈演示视频.mp4');
  fs.writeFileSync(video, 'wrong historical video');
  const out = path.join(dir, 'output');
  const r = run('build', '--video', video, '--out', out);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /视频摘要/);
  assert.equal(fs.existsSync(out), false);
});

test('RC1 演练包：拒绝已有目录并保留其中的产物', t => {
  const dir = temp(t);
  const old = path.join(dir, 'SHA256.txt');
  fs.writeFileSync(old, 'keep');
  const r = run('build', '--video', old, '--out', dir);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /输出目录已存在/);
  assert.equal(fs.readFileSync(old, 'utf8'), 'keep');
});

test('RC1 演练包：不能用声明已提交的伪清单替代固定摘要', t => {
  const file = path.join(temp(t), 'RC1.zip');
  fs.writeFileSync(file, JSON.stringify({ submitted: true, stage: 'release' }));
  const r = run('verify', file);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /外包摘要/);
});

test('RC1 演练包：不提供把旧视频转为正式提交的开关', () => {
  const r = run('build', '--out', 'unused', '--video', 'unused', '--release');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /unrecognized arguments: --release/);
});

test('RC1 演练包：固定验证记录仅能引用未提交的八项演练清单', () => {
  const r = run('check-inputs');
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.sourceCommit, '8fbb9a71d60af76ad85f949a5bb8f27a822ab3e6');
  assert.equal(data.stage, 'RC1 rehearsal');
  assert.equal(data.sourceFiles, 409);
  assert.equal(data.submitted, false);
  assert.equal(data.files.length, 7);
});

test('RC1 演练包：原记录中的单份 PDF 摘要被改写时拒绝继续', t => {
  const root = temp(t);
  const toolCopy = path.join(root, 'scripts/rc1-delivery/delivery.py');
  const validation = 'docs/evidence/rc1-20261218/validation.json';
  for (const file of ['scripts/rc1-delivery/delivery.py', validation,
    'docs/competition/submission-latest/video-validation.json']) {
    const copy = path.join(root, file);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(file, copy);
  }
  const data = JSON.parse(fs.readFileSync(validation, 'utf8'));
  data.package.manifest.files[0].sha256 = '0'.repeat(64);
  fs.writeFileSync(path.join(root, validation), JSON.stringify(data));
  const r = spawnSync(process.platform === 'win32' ? 'python' : 'python3',
    ['-X', 'utf8', toolCopy, 'check-inputs'], { encoding: 'utf8' });
  assert.ifError(r.error);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /07 清单摘要/);
});

const candidate = path.resolve('scripts/rc1-delivery/candidate.py');
function candidateRun(...args) {
  const r = spawnSync(process.platform === 'win32' ? 'python' : 'python3',
    ['-X', 'utf8', candidate, ...args], { encoding: 'utf8' });
  assert.ifError(r.error);
  return r;
}

test('候选包：拒绝浮动分支，要求完整源码 SHA', t => {
  const d = temp(t);
  const r = candidateRun('build', '--commit', 'main', '--out', path.join(d, 'out'),
    '--video', 'unused', '--evidence', d);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /40 位/);
});

test('候选包：拒绝把历史视频或文本冒充本轮模拟器演练', t => {
  const d = temp(t);
  const file = path.join(d, 'bad.mp4');
  fs.writeFileSync(file, 'not a video');
  const r = candidateRun('build', '--commit', '1'.repeat(40), '--out', path.join(d, 'out'),
    '--video', file, '--evidence', d);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /MP4/);
  assert.equal(fs.existsSync(path.join(d, 'out')), false);
});

test('候选包：外部摘要不匹配时拒绝打开 ZIP', t => {
  const file = path.join(temp(t), 'bad.zip');
  fs.writeFileSync(file, 'bad');
  const r = candidateRun('verify', file, '--sha256', '0'.repeat(64));
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /外包摘要/);
});

test('候选包：即使外包摘要正确也不能混入多余成员', t => {
  const file = path.join(temp(t), 'unexpected.zip');
  const result = spawnSync(process.platform === 'win32' ? 'python' : 'python3',
    ['-c', 'import sys, zipfile; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("extra","data"); z.close()', file]);
  assert.equal(result.status, 0);
  const digest = require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const r = candidateRun('verify', file, '--sha256', digest);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /ZIP 目录/);
});
