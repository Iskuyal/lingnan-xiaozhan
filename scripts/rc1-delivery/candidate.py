"""Build and independently check an unsubmitted simulator rehearsal from a fixed Git commit."""
import argparse
from io import BytesIO
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import zipfile

from delivery import (HERE, ROOT, NAMES, VIDEO, INDEX, check_file, check_members,
                      payload, require, sha)

POLICY = runpy.run_path(str(ROOT / 'scripts/build-competition-package.py'))
STAGE = 'RC1 simulator rehearsal'
LIMIT = 300 * 1024 * 1024


def encode(value):
    return json.dumps(value, ensure_ascii=False, indent=2).encode()


def pack(files):
    stream = BytesIO()
    with zipfile.ZipFile(stream, 'w') as archive:
        for name, data in files.items():
            entry = zipfile.ZipInfo(name)
            entry.create_system = 0
            archive.writestr(entry, data, compress_type=zipfile.ZIP_DEFLATED)
    return stream.getvalue()


def allowed(name):
    return POLICY['include_source'](name) and not name.startswith('scripts/rc1-delivery/')


def source(commit):
    # Read Git blobs without checkout filters, CRLF conversion or uncommitted files.
    tree = subprocess.check_output(['git', 'ls-tree', '-rz', commit], cwd=ROOT)
    items = {}
    for line in tree.split(b'\0'):
        if not line:
            continue
        metadata, name = line.decode().split('\t', 1)
        mode, kind, oid = metadata.split()
        if allowed(name):
            require(kind == 'blob' and mode in ('100644', '100755'), '源码含非普通文件 ' + name)
            items[name] = oid
    require(POLICY['PUBLIC_DATA'] <= items.keys(), '缺少公开构建数据')
    data = subprocess.check_output(['git', 'cat-file', '--batch'], cwd=ROOT,
                                   input=''.join(oid + '\n' for oid in items.values()).encode())
    stream = BytesIO(data)
    files = {}
    secret = re.compile(rb'(?:gh[pousr]_[A-Za-z0-9]{25,}|sk-[A-Za-z0-9]{24,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)')
    for name, oid in items.items():
        actual, kind, size = stream.readline().decode().split()
        require(actual == oid and kind == 'blob', 'Git 对象不符')
        files[name] = stream.read(int(size))
        require(stream.read(1) == b'\n' and not secret.search(files[name]), '源码异常或疑含凭据 ' + name)
    pages = len(json.loads(files['miniprogram/app.json'])['pages'])
    functions = sum(bool(re.fullmatch('cloudfunctions/[^/]+/package.json', n)) for n in files)
    files['README.md'] = f"""# 岭南小栈 RC1 模拟器演练源码

固定提交 {commit}，仓库 https://github.com/Iskuyal/lingnan-xiaozhan 。

使用 Node.js 24，依次执行 npm ci --ignore-scripts、npm run typecheck、npm run build。
用微信开发者工具导入 dist。云环境、审核与模型服务需单独配置，构建不会部署云函数。
子包排除完整测试、私人夹具、凭据和交付工具。完整回归请检出上述提交。
""".encode()
    records = [{'path': n, 'bytes': len(d), 'sha256': sha(d),
                'origin': 'generated_source_readme' if n == 'README.md' else 'git_commit'}
               for n, d in sorted(files.items())]
    index = {'sourceCommit': commit, 'sourcePayloadSha256': payload(records), 'files': records}
    members = {'源代码/' + n: d for n, d in sorted(files.items())}
    members[INDEX] = encode(index)
    return pack(members), index, pages, functions


def layout(pages, functions, count):
    books = json.loads((HERE / 'pages.json').read_text(encoding='utf8'))
    intro, tech, guide = [b['pages'] for b in books.values()]
    intro[0]['caption'] = '图 1    今天与课程安排'
    intro[1]['caption'] = '图 2    课表工具箱'
    intro[2]['description'] = (f'本次源码注册 {pages} 个原生页面，含 {functions} 个云函数。'
                               '截图与视频来自开发者工具。跨设备交接、真实学生反馈和真机视频需另行核验。')
    tech[1]['caption'] = '图 2    首页课程视图'
    tech[1]['lead'] = '以下为 2026 年 11 月至 12 月的历史云端记录。脱敏样本按字段核对，失败图片一并保留。候选提交未据此重新计分。'
    tech[2]['blocks'][0][1] = '历史选样 14 题，端到端中位数 16.9 秒，P95 为 26.5 秒。答全与有据分开核对，尤其关注第 7、12 题。未取得负责人签字。'
    tech[4]['blocks'] = [
        ['源码范围', f'共 {count} 个清单文件。解压 04，按 README 安装并构建。比对 SOURCE-MANIFEST 中的逐文件摘要，核对来源。'],
        ['本地回归', '检出页脚标识对应的完整提交，依次执行类型检查、测试和构建。以该提交实际日志为准，旧版分数不沿用。'],
        ['模拟器演练', '打开 03，观察界面与操作。按图进入对应工具，区分本地计算、受控响应和真实云服务，单独记录失败和等待。'],
    ]
    tech[4]['description'] = '本包用于内部演练。真实学生试用、双端系统日历导入、真机深色外观和跨账号交接均需单独记录。'
    guide[2]['description'] = '先取消一次改教室提案，再确认同一项变更，最后检查前后两周。受控响应可以验证流程，真实模型响应时间需另测。'
    guide[4]['description'] = '本册截图与 03 视频均来自微信开发者工具。模拟器演练仅展示选取的场景，真机演示与真实学生试用记录需另行采集。'
    guide[5]['blocks'][1][1] = '按月观察模型失败率、响应时间和用量，按实际账单核对成本。样本量有限时，不用单轮评测推算大规模上线费用。'
    guide[5]['caption'] = '图 6    校历与目标日期'
    return books


def video_check(video):
    require(len(video) > 12 and video[4:8] == b'ftyp' and sha(video) != VIDEO, '需要新版模拟器 MP4')
    info = subprocess.check_output(['ffprobe', '-v', 'error', '-select_streams', 'v:0',
                                    '-show_entries', 'stream=codec_type,width,height:format=duration',
                                    '-of', 'json', '-i', 'pipe:0'], input=video)
    meta = json.loads(info)
    require(meta['streams'] and float(meta['format']['duration']) > 0, 'MP4 缺少视频流或时长')


def verify(raw, expected, *, commit_ref=None, evidence=None):
    require(sha(raw) == expected and len(raw) < LIMIT, '外包摘要或大小不符')
    with zipfile.ZipFile(BytesIO(raw)) as archive:
        check_members(archive, NAMES)
        m = json.loads(archive.read(NAMES[6]))
        commit = m['sourceCommit']
        if commit_ref is not None:
            require(commit == commit_ref and re.fullmatch('[0-9a-f]{40}', commit_ref), '候选提交不符')
            require(source(commit_ref)[1]['sourcePayloadSha256'] == m['sourcePayloadSha256'],
                    '源码与本地 Git 提交不符')
        if evidence is not None:
            shots = {p['asset'] + '.png' for b in layout(0, 0, 0).values() for p in b['pages']}
            require(m['screenshots'] == {n: sha((evidence / n).read_bytes()) for n in shots},
                    '截图与本地证据不符')
        require(m['submitted'] is False and m['stage'] == STAGE and re.fullmatch('[0-9a-f]{40}', commit)
                and m['video'] == 'WeChat DevTools simulator' and
                [r['name'] for r in m['files']] == NAMES[:6] + NAMES[7:], '演练状态或清单不符')
        for r in m['files']:
            check_file(archive.read(r['name']), r)
        video_check(archive.read(NAMES[2]))
        require(commit in archive.read(NAMES[4]).decode(), '说明版本不符')
        nested = archive.read(NAMES[3])
        require(sha(nested) == m['sourceZipSha256'], '源码包摘要不符')
        with zipfile.ZipFile(BytesIO(nested)) as archive2:
            index = json.loads(archive2.read(INDEX))
            records = index['files']
            names = [r['path'] for r in records]
            require(index['sourceCommit'] == commit and len(records) == m['sourceFiles']
                    and payload(records) == index['sourcePayloadSha256'] == m['sourcePayloadSha256']
                    and names == sorted(set(names)) and POLICY['PUBLIC_DATA'] <= set(names)
                    and all(n == 'README.md' or allowed(n) for n in names), '源码清单不符')
            check_members(archive2, ['源代码/' + n for n in names] + [INDEX])
            for record in records:
                check_file(archive2.read('源代码/' + record['path']), record)
            require(commit in archive2.read('源代码/README.md').decode(), '源码说明版本不符')
    return {'sha256': expected, 'bytes': len(raw), 'sourceCommit': commit, 'sourceFiles': len(records),
            'members': 8, 'submitted': False, 'stage': STAGE}


def build(args):
    require(not args.out.exists(), '输出目录已存在')
    require(re.fullmatch('[0-9a-f]{40}', args.commit), '请提供完整 40 位 Git 提交 SHA')
    video = args.video.read_bytes()
    video_check(video)
    nested, index, pages, functions = source(args.commit)
    count = len(index['files'])
    books = layout(pages, functions, count)
    shots = sorted({p['asset'] + '.png' for b in books.values() for p in b['pages']})
    captures = {n: sha((args.evidence / n).read_bytes()) for n in shots}
    from render import render
    files = dict(render(args.font_dir, args.evidence, args.commit, layout=books))
    files['03'], files['04'] = video, nested
    files['05'] = f"""# 岭南小栈 RC1 模拟器演练

Inlux · 未正式提交 · 固定源码 {args.commit}

1. 解压 04，在源代码目录使用 Node.js 24，执行 npm ci --ignore-scripts、npm run typecheck 和 npm run build。首次安装需要访问 npm 和 SheetJS。
2. 微信开发者工具导入 dist。AppID、云环境、数据库权限、审核和模型服务需单独配置。构建不会部署云函数。
3. 可先体验示例课表。完整测试需检出 https://github.com/Iskuyal/lingnan-xiaozhan 的上述提交。子包不带个人课表夹具。
4. 07 记录其余七个文件的 SHA-256。04 内的 SOURCE-MANIFEST.json 列出 {count} 个文件。请从包外取得外层 ZIP 摘要独立比对。

03 为微信开发者工具模拟器演练。真实手机操作、体验版链接、学生反馈、负责人确认与赛事回执均需独立核验。正式提交前须核对赛事要求及截止时间。
""".encode()
    files['06'] = (HERE / 'candidate-review.txt').read_text(encoding='utf8').encode()
    manifest = {'stage': STAGE, 'submitted': False, 'sourceCommit': args.commit,
                'sourcePayloadSha256': index['sourcePayloadSha256'], 'sourceFiles': count,
                'sourceZipSha256': sha(nested), 'video': 'WeChat DevTools simulator',
                'screenshots': captures, 'files': [
                    {'name': n, 'bytes': len(files[n[:2]]), 'sha256': sha(files[n[:2]])}
                    for n in NAMES if n != NAMES[6]]}
    files['07'] = encode(manifest)
    raw = pack({n: files[n[:2]] for n in NAMES})
    result = verify(raw, sha(raw))
    filename = f'第九届传智杯-AI小程序赛道-岭南小栈-RC1模拟器演练-{args.commit[:8]}.zip'
    args.out.mkdir(parents=True, exist_ok=False)
    (args.out / filename).write_bytes(raw)
    (args.out / 'SHA256.txt').write_bytes(f'{sha(raw)}  {filename}\n'.encode())
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest='command', required=True)
    builder = commands.add_parser('build')
    builder.add_argument('--commit', required=True)
    for name in ('video', 'out', 'evidence'):
        builder.add_argument('--' + name, type=Path, required=True)
    builder.add_argument('--font-dir', type=Path, default=Path(os.environ.get('WINDIR', '.')) / 'Fonts')
    checker = commands.add_parser('verify')
    checker.add_argument('archive', type=Path)
    checker.add_argument('--sha256', required=True)
    checker.add_argument('--commit')
    checker.add_argument('--evidence', type=Path)
    args = cli.parse_args()
    try:
        result = build(args) if args.command == 'build' else verify(
            args.archive.read_bytes(), args.sha256.lower(), commit_ref=args.commit, evidence=args.evidence)
        print(json.dumps(result, ensure_ascii=False))
    except (OSError, ValueError, ImportError, KeyError, subprocess.CalledProcessError, zipfile.BadZipFile) as exc:
        cli.error(str(exc))


if __name__ == '__main__':
    main()
