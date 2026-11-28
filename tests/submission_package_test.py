"""Packaging checks are separate from the application's Node test count."""
from pathlib import Path
import hashlib, importlib.util, json, tempfile, unittest, zipfile
from unittest.mock import patch
SPEC = importlib.util.spec_from_file_location('package_builder', Path(__file__).resolve().parents[1] / 'scripts/build-competition-package.py')
builder = importlib.util.module_from_spec(SPEC); SPEC.loader.exec_module(builder)

class SubmissionPackageTests(unittest.TestCase):
    def test_submission_contains_only_eight_numbered_root_files(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            docs = root / 'docs'; docs.mkdir()
            output = root / 'output'; output.mkdir()
            for source in builder.DOCS.iterdir():
                if source.is_file(): (docs / source.name).write_bytes(b'fixture')
            for name in ['作品介绍', '技术报告', '作品说明']:
                (docs / f'岭南小栈-{name}.pdf').write_bytes(b'%PDF-fixture-' + name.encode())
            (docs / '评审意见落实说明.md').write_text('已有反馈与实际改进', encoding='utf-8')
            inputs = docs / 'inputs'; inputs.mkdir()
            for name in ['岭南小栈-评委测试课表.xlsx', 'validation.json', '虚构课表截图.png']:
                (inputs / name).write_bytes(b'fixture')
            video = root / 'approved.mp4'; video.write_bytes(b'approved video')
            (docs / 'video-validation.json').write_text(json.dumps({'ownerApproved': True, 'sha256': builder.sha(video.read_bytes())}), encoding='utf-8')
            (docs / 'package-validation.json').write_text(json.dumps({'passed': True, 'sourceCommit': 'fixture-sha'}), encoding='utf-8')
            version = {'sourceCommit': 'fixture-sha', 'sourcePayloadSha256': 'fixture-payload', 'sourceFiles': 1}
            source_zip = root / 'source.zip'
            with zipfile.ZipFile(source_zip, 'w') as archive: archive.writestr('源代码/README.md', 'test source')
            with patch.object(builder, 'DOCS', docs):
                builder.build_package(source_zip, version, output, video)
            with zipfile.ZipFile(output / '第九届传智杯-AI小程序赛道-岭南小栈.zip') as archive:
                self.assertEqual(set(archive.namelist()), {
                    '01_岭南小栈作品介绍.pdf', '02_岭南小栈技术报告.pdf',
                    '03_岭南小栈演示视频.mp4', '04_岭南小栈完整源码.zip',
                    '05_运行与提交说明.md', '06_评审意见落实说明.md',
                    '07_文件校验.json', '08_岭南小栈作品说明书.pdf',
                })
                self.assertIsNone(archive.testzip())
                manifest = json.loads(archive.read('07_文件校验.json'))
                self.assertEqual({f['path'] for f in manifest['files']}, set(archive.namelist()) - {'07_文件校验.json'})
                for entry in manifest['files']:
                    self.assertEqual(builder.sha(archive.read(entry['path'])), entry['sha256'])
    def test_video_must_match_owner_approved_bytes(self):
        with tempfile.TemporaryDirectory() as folder:
            video = Path(folder) / 'latest.mp4'
            video.write_bytes(b'owner supplied video')
            approval = {'ownerApproved': True, 'sha256': hashlib.sha256(video.read_bytes()).hexdigest()}
            self.assertEqual(builder.approved_video_bytes(video, approval), video.read_bytes())
            video.write_bytes(b'obsolete video')
            with self.assertRaises(ValueError): builder.approved_video_bytes(video, approval)
            approval['ownerApproved'] = False
            with self.assertRaises(ValueError): builder.approved_video_bytes(video, approval)
    def test_rejects_escape_and_absolute_members(self):
        for name in ['../outside.txt', '/tmp/key', 'C:/Users/x/key', '源代码/../../outside', '源代码\\file']:
            with self.subTest(name=name): self.assertFalse(builder.safe_member(name))
    def test_rejects_credentials_private_data_and_dependencies(self):
        for name in ['源代码/.env', '源代码/project.private.config.json', '源代码/node_modules/a.js', '源代码/tests/fixtures/real.xls', '源代码/.git/config', '源代码/a.pem', '源代码/dist/app.js']:
            with self.subTest(name=name): self.assertFalse(builder.safe_member(name))
    def test_allows_explicit_synthetic_attachments(self):
        for name in ['附件/评委测试课表/岭南小栈-评委测试课表.xlsx', '源代码/miniprogram/pages/home/index.ts', '岭南小栈-作品说明.docx']:
            with self.subTest(name=name): self.assertTrue(builder.safe_member(name))
    def test_source_scope_excludes_original_student_fixtures(self):
        self.assertFalse(builder.include_source('tests/fixtures/timetable/2026-2027学年第一学期班级课表.xls'))
        self.assertFalse(builder.include_source('docs/competition/submission-2026-10-30/r3/作品说明.md'))
        self.assertTrue(builder.include_source('miniprogram/services/goals/intent.ts'))
        self.assertTrue(builder.include_source('docs/evidence/project-defense-g0/README.md'))

if __name__ == '__main__': unittest.main()
