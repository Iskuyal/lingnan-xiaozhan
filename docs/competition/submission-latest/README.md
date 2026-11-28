# 岭南小栈参赛包

2026年11月17日图文重做版。按负责人提供的图证截图排为八项，压缩包根目录不放额外文件夹或重复DOCX：

1. `01_岭南小栈作品介绍.pdf`：表单第6项上传。
2. `02_岭南小栈技术报告.pdf`：技术方案与验证边界。
3. `03_岭南小栈演示视频.mp4`：负责人确认的原视频，未重新审查或转码。
4. `04_岭南小栈完整源码.zip`：源码和运行所需公开文件。
5. `05_运行与提交说明.md`：提交字段和本地运行。
6. `06_评审意见落实说明.md`：已有反馈与实际改进。
7. `07_文件校验.json`：其他七项文件的大小、SHA256及源码版本。
8. `08_岭南小栈作品说明书.pdf`：a至g七项完整说明。

正式包：`submission-output/submission-illustrated-20261117/第九届传智杯-AI小程序赛道-岭南小栈.zip`。校验值见 [package-check.json](package-check.json) 和 [SHA256.txt](SHA256.txt)。提交说明源稿见[运行与提交说明](运行与提交说明.md)，反馈说明源稿见[评审意见落实说明](评审意见落实说明.md)。之前多文件包、四项包和旧八项稀疏PDF包不再作为本次交付入口。

三份PDF已重新编排为作品介绍4页、技术报告6页、作品说明书8页，共18页；从10个原生截图来源嵌入21处界面图（含局部放大），另绘13幅架构、流程或状态机制图。所有页面已渲染并逐页检查，文本/图片边界检查通过，记录见[document-validation.json](document-validation.json)。截图为2026-11-14开发者工具模拟器的虚构数据和固定响应；本轮没有新增模型、云写入或真机验证。

专用构建与检查脚本为`scripts/build-competition-illustrated-pdfs.py`及`scripts/verify-competition-illustrated-pdfs.py`。旧DOCX不是本轮图文版PDF的对应源文件，不随包交付。

源码基于 `0bc57424f149704131ed316e972df228e6c63900`；子包独立安装、类型检查和构建记录见 [package-validation.json](package-validation.json)。演示视频仅按负责人确认采用，记录见 [video-validation.json](video-validation.json)。

网盘作品链接和公开视频地址尚待负责人提供。本包已生成，尚未上传网盘、填写表单或提交赛事。
