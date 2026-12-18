"""Offline, byte-identical reconstruction of the archived RC1 rehearsal only."""
import argparse
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import runpy
import subprocess
import zipfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
EVIDENCE = ROOT / 'docs/evidence/rc1-20261218'
COMMIT = '8fbb9a71d60af76ad85f949a5bb8f27a822ab3e6'
OUTER = '65ad25e9339d3c4a6327d9b3c7ed9f72fabc564e7afe1de7b2d8392e12b45a63'
PAYLOAD = '230b2a31ba9993aa7077f76dc72f380a07b4e478e7ff732ecee685ffad5ed7d2'
VIDEO = '887d189587b498790b5575fab6b40ab3b4dccc32d2a21682f6d824607584c052'
CHECKSUMS = '04761498b786279161f56e92819ca6ae0b37a21736424dc7e43caae42224c092'
FILENAME = '第九届传智杯-AI小程序赛道-岭南小栈-RC1演练版.zip'
NAMES = ['01_岭南小栈作品介绍.pdf', '02_岭南小栈技术报告.pdf', '03_岭南小栈演示视频.mp4',
         '04_岭南小栈完整源码.zip', '05_运行与提交说明.md', '06_评审意见落实说明.md',
         '07_文件校验.json', '08_岭南小栈作品说明书.pdf']
INDEX = '源代码/SOURCE-MANIFEST.json'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def checksums(manifest):
    return json.dumps(manifest, ensure_ascii=False, indent=2).replace('\n', '\r\n').encode()


def inputs():
    recorded = json.loads((EVIDENCE / 'validation.json').read_text(encoding='utf8'))
    approval = json.loads((ROOT / 'docs/competition/submission-latest/video-validation.json')
                          .read_text(encoding='utf8'))
    package = recorded['package']
    manifest = package['manifest']
    require(sha(checksums(manifest)) == CHECKSUMS, '07 清单摘要不符')
    files = manifest['files']
    require(package['sha256'] == OUTER and package['filename'] == FILENAME
            and package['members'] == 8 and package['bytes'] == 5243142
            and [f['name'] for f in files] == NAMES[:6] + NAMES[7:], '演练包记录不符')
    require(manifest['submitted'] is False and manifest['stage'] == 'RC1 rehearsal'
            and manifest['sourceCommit'] == COMMIT and manifest['sourceFiles'] == 409
            and manifest['sourcePayloadSha256'] == PAYLOAD
            and manifest['sourceZipSha256'] == files[3]['sha256']
            and all(manifest[k] == v for k, v in recorded['source'].items()), '源码或演练状态不符')
    require(approval['ownerApproved'] is True and approval['sha256'] == files[2]['sha256'] == VIDEO
            and approval['bytes'] == files[2]['bytes'] == 2834592, '视频摘要或批准记录不符')
    return manifest


def pack(files, *, inner=False):
    stream = BytesIO()
    with zipfile.ZipFile(stream, 'w') as archive:
        for name, data in files.items():
            early = inner or name in NAMES[2:4]
            stamp = (2026, 12, 18, 13, 3, 22) if early else (2026, 12, 18, 13, 9, 18)
            item = zipfile.ZipInfo(name, stamp)
            item.create_system = 0
            item.external_attr = 0o600 << 16 if inner else 0o100666 << 16
            item.compress_type = zipfile.ZIP_DEFLATED
            if inner:
                archive.writestr(item, data)
            else:
                # Match ZipFile.write's 8 KiB stream. zlib-ng output depends on chunk size.
                with archive.open(item, 'w') as member:
                    for pos in range(0, len(data), 8192):
                        member.write(data[pos:pos + 8192])
    return stream.getvalue()


def payload(records):
    return sha(json.dumps(records, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode())


def source():
    include = runpy.run_path(str(ROOT / 'scripts/build-competition-package.py'))['include_source']
    snapshot = subprocess.check_output(['git', '-c', 'core.autocrlf=true', '-c', 'core.eol=crlf',
                                        'archive', '--format=zip', COMMIT], cwd=ROOT)
    with zipfile.ZipFile(BytesIO(snapshot)) as archive:
        files = {i.filename: archive.read(i) for i in archive.infolist()
                 if not i.is_dir() and include(i.filename)}
    files['README.md'] = (HERE / 'source-readme.txt').read_text(encoding='utf8').encode()
    records = [{'path': name, 'bytes': len(data), 'sha256': sha(data),
                'origin': 'generated_source_readme' if name == 'README.md' else 'git_commit'}
               for name, data in sorted(files.items())]
    require(payload(records) == PAYLOAD, '源码载荷摘要不符，请检查 Git 归档换行与文件范围')
    manifest = {
        'sourceCommit': COMMIT, 'repository': 'https://github.com/Iskuyal/lingnan-xiaozhan',
        'snapshot': 'git_commit_with_generated_source_readme', 'sourcePayloadSha256': PAYLOAD,
        'excluded': ['real student timetable fixtures and complete tests',
                     'credentials and private configuration', 'dependencies caches and generated dist'],
        'validationScope': 'install typecheck build; not all repository tests or real model/device acceptance',
        'files': records,
    }
    members = {'源代码/' + n: d for n, d in sorted(files.items())}
    members[INDEX] = json.dumps(manifest, ensure_ascii=False, indent=2).encode()
    return pack(members, inner=True)


def check_members(archive, names):
    require(archive.namelist() == names and archive.testzip() is None, 'ZIP 目录或 CRC 不符')


def check_file(data, record):
    require(len(data) == record['bytes'] and sha(data) == record['sha256'],
            '文件摘要不符 ' + (record.get('name') or record['path']))


def verify(raw, manifest):
    require(sha(raw) == OUTER, '外包摘要不符')
    with zipfile.ZipFile(BytesIO(raw)) as archive:
        check_members(archive, NAMES)
        require(json.loads(archive.read(NAMES[6])) == manifest, '07 清单不符')
        for record in manifest['files']:
            check_file(archive.read(record['name']), record)
        with zipfile.ZipFile(BytesIO(archive.read(NAMES[3]))) as nested:
            index = json.loads(nested.read(INDEX))
            records = index['files']
            require(index['sourceCommit'] == COMMIT and len(records) == 409
                    and payload(records) == index['sourcePayloadSha256'] == PAYLOAD, '源码清单不符')
            check_members(nested, ['源代码/' + r['path'] for r in records] + [INDEX])
            for record in records:
                check_file(nested.read('源代码/' + record['path']), record)
    return {'sha256': OUTER, 'members': 8, 'sourceFiles': 409, 'submitted': False}


def build(args, manifest):
    require(not args.out.exists(), '输出目录已存在')
    video = args.video.read_bytes()
    require(sha(video) == VIDEO, '视频摘要不符')
    from render import render
    files = {'03': video, '04': source()}
    files.update(render(args.font_dir, EVIDENCE, COMMIT))
    for key in ('05', '06'):
        files[key] = (HERE / (key + '.txt')).read_text(encoding='utf8').replace('\n', '\r\n').encode()
    files['07'] = checksums(manifest)
    for record in manifest['files']:
        check_file(files[record['name'][:2]], record)
    raw = pack({name: files[name[:2]] for name in NAMES})
    result = verify(raw, manifest)
    args.out.mkdir(parents=True, exist_ok=False)
    (args.out / FILENAME).write_bytes(raw)
    (args.out / 'SHA256.txt').write_bytes(f'{OUTER}  {FILENAME}\n'.encode())
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest='command', required=True)
    commands.add_parser('check-inputs')
    commands.add_parser('verify').add_argument('archive', type=Path)
    builder = commands.add_parser('build')
    builder.add_argument('--video', type=Path, required=True)
    builder.add_argument('--out', type=Path, required=True)
    builder.add_argument('--font-dir', type=Path, default=Path(os.environ.get('WINDIR', '.')) / 'Fonts')
    args = cli.parse_args()
    try:
        manifest = inputs()
        if args.command == 'build':
            result = build(args, manifest)
        elif args.command == 'verify':
            result = verify(args.archive.read_bytes(), manifest)
        else:
            result = manifest
        print(json.dumps(result, ensure_ascii=False))
    except (OSError, ValueError, ImportError, KeyError, subprocess.CalledProcessError, zipfile.BadZipFile) as exc:
        cli.error(str(exc))


if __name__ == '__main__':
    main()
