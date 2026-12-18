# RC1 演练包重建与独立校验

两种入口均只在本地生成 01–08 八项材料，拒绝覆盖已有目录。07 记录其余七项，04 中的 SOURCE-MANIFEST.json 记录源码文件。工具不部署云函数、不上传、不签字，不提供改成正式提交的选项。

## 新候选提交

在仓库根目录运行。需要 Git、Python、可从 PATH 调用的 ffprobe，以及系统已授权的微软雅黑常规与粗体字体。先用独立 Python 环境安装渲染依赖。以下为 PowerShell 示例，候选提交需已包含要交付的代码。

```powershell
python -m pip install -r scripts/rc1-delivery/requirements.txt
$commit = git rev-parse HEAD
$shots = 'submission-output/rc1-final/capture'
$video = 'submission-output/rc1-final/demo.mp4'
$out = "submission-output/rc1-final/package-$($commit.Substring(0,8))"
python -X utf8 scripts/rc1-delivery/candidate.py build --commit $commit --video $video --evidence $shots --out $out
```

将视频变量指向本轮微信开发者工具演练 MP4。程序拒绝旧视频的固定摘要，检测视频流和时长，但不能判断画面、来源或授权。截图目录直接放同名 PNG，文件名为 home、timetable-tools、lost-found-publish、timetable-import、advancement、campus、campus-ai-trust、study、defense、calendar。其余截图留作证据。版面来自 scripts/rc1-delivery/pages.json，候选文案由 candidate.py 的 layout 更新。候选提交、原生页面数、云函数数及源码文件数自动读取。历史评测有明确标注，不能充当本轮成绩。

校验时从独立记录取得生成命令返回的 SHA-256，避免只相信同目录中的 SHA256.txt。以下命令还会比对本地 Git 对象和截图。只检查外包、清单与内包时可省略 commit 和 evidence 两个选项。

```powershell
$zip = (Get-ChildItem -LiteralPath $out -Filter '*.zip').FullName
$digest = Read-Host '输入独立保存的 SHA-256'
python -X utf8 scripts/rc1-delivery/candidate.py verify $zip --sha256 $digest --commit $commit --evidence $shots
```

在新的空目录解压 04，进入“源代码”，使用 Node.js 24 依次执行 npm ci --ignore-scripts、npm run typecheck、npm run build。子包只携带构建所需的公开文件。完整测试和文档检查在对应提交的完整仓库执行。模拟器截图和同一份视频是否对应指定版本，仍需根据采集记录核对。

## 固定历史包

[归档记录](validation.json)固定源码 8fbb9a71d60af76ad85f949a5bb8f27a822ab3e6。检出时需保留该对象。重建还需要负责人已批准的历史 MP4 原文件，仅按字节校验，不转码或抽帧。历史命令使用本目录已归档的十张 PNG。可用 --font-dir 指定 msyh.ttc 和 msyhbd.ttc 所在目录。check-inputs 与 verify 只需 Python 标准库，前者仅检查已有记录。

```powershell
python -X utf8 scripts/rc1-delivery/delivery.py check-inputs
$video = 'submission-output/national-rc1-20261218/八项材料/03_岭南小栈演示视频.mp4'
$out = 'submission-output/rc1-historical-rebuild'
python -X utf8 scripts/rc1-delivery/delivery.py build --video $video --out $out
python -X utf8 scripts/rc1-delivery/delivery.py verify (Get-ChildItem -LiteralPath $out -Filter '*.zip').FullName
```

复现环境为 Windows、Python 3.14.6、ReportLab 4.4.9、PyMuPDF 1.28.2 和 Pillow 12.2.0。历史包保留原归档换行、时间、PDF 标识与 ZIP 分块。字体文件摘要依次为 d79c55e68b1131eea0cc1c47be4f572d964f28c682e143db2ad09c1e4cb07a3f、4508821b3dffe01f0ef5e5326a3e60df705a44633858811f67b6982dce3f6ee6。字体或压缩库不同可能造成差异，工具会拒绝写出不匹配的历史包。

## 2026-12-18 工具自验

- 历史包在独立临时目录重建，与原文件逐字节相同，共 5,243,142 字节，SHA-256 为 65ad25e9339d3c4a6327d9b3c7ed9f72fabc564e7afe1de7b2d8392e12b45a63。两层 CRC、409 个源码文件校验通过。三份 PDF 共 14 页，检查文字与图片边界，并用 Poppler 全页渲染查看缩略图。
- 候选工具用 23b3b79e732516964e0ef09dc9282af72e7db20a、旧截图和临时生成的一秒纯色 MP4 做流程自验。通过包外摘要、Git 载荷与截图比对。这份临时文件仅用于测试打包逻辑，不是演示材料。
- 两份源码子包分别在临时目录以 Node.js 24.16.0 干净安装、类型检查和构建通过。运行 node --test tests/rc1-delivery.test.cjs 可复验十项命令行检查。正式候选包须独立留存自己的摘要、采集记录及构建结果。
