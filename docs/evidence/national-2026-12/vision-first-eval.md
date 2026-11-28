# 课表截图识别国赛首评（`.xls` 脱敏渲染多形态样本）

批次：阶段 2 · 批次 2 · Track C2
执行日期：2026-11-28
判据来源：[vision-benchmark-plan.md](vision-benchmark-plan.md)（冻结于 2026-11-28）、[国赛冲刺计划](../../planning/national-2026-12-17-plan.md) 第 4 节硬性指标第 1 条

## 结论速览

| 项目 | 状态 | 依据 |
| --- | --- | --- |
| 脱敏渲染脚本 | **已完成**，6 张 PNG + 逐字段真值 | `scripts/render-national-vision-samples.cjs` |
| 脱敏彻底性 | **已核验**：29 位真名教师全部换名，真实楼宇/学院/班级/校区零残留 | 下文「脱敏核验」 |
| 字段级判分器与口径 | **已冻结并锁定**（14 项断言） | `scripts/lib/national-vision-score.cjs` |
| 首评执行器与止损闸门 | **已完成**（11 项断言） | `scripts/eval-national-vision.cjs` |
| **3 张截图真实 `vision` 实测** | **未执行——受环境限制，不是未做** | 下文「阻断现场」 |
| 字段准确率 ≥90% 硬线 | **无结论**（无实测即无准确率） | 不填 0、不填通过 |

**一句话**：样本、判据、执行链路与止损全部就位并离线验证通过；真实模型调用被 `WECHAT_DEVTOOLS_CLI_TOKEN` 缺失挡住，本文件不含任何实测准确率数字。

---

## 1. 阻断现场（如实记录，不重试、不绕过）

执行顺序按计划：先回读线上配置 → 登记用量 → 严格预检 → 真实调用。**第 0 步就没过去**。

```text
$ & 'D:\微信web开发者工具\cli.bat' islogin
× IDE may already started at port 12904, trying to connect
× initialize error: long connection close before open (1006), undefined
  （IDE 进程在，但对未带令牌的 CLI 返回 HTTP 401）

$ & 'D:\微信web开发者工具\cli.bat' cloud functions list --env cloudbase-d2gjtbbwu3575cd7b --project <仓库>/dist
× initialize error: CLI access token validation is enabled.
  Provide the token with --token <token> or the WECHAT_DEVTOOLS_CLI_TOKEN environment variable.
```

- `D:\微信web开发者工具\cli.bat` **存在且可执行**（已核实），IDE **已启动**在 12904 端口。
- IDE 的「安全设置 → CLI/HTTP 调用」启用了**令牌校验**，未注入令牌时 CLI 一律拒绝建连。
- 本机 `$env:WECHAT_DEVTOOLS_CLI_TOKEN` **不存在**（`TOKEN: absent`）。
- 后果：`cli cloud functions download/info`（云端回读）、`cli auto`（小程序端自动化端口）、
  以及依赖小程序端票据的 `vision` 调用**全部不可用**。内容安全是 `AI_SAFETY_PROVIDER=wechat`
  （云调用），控制台/CLI/HTTP 触发只会得到 `-501001`，**没有等价替代通道**。

按阶段 2 止损规则：**未发起任何付费请求**，未把"没跑成"写成"跑过"。

## 2. 已生成的样本（不入库，只留哈希）

源表：`E:\Downloads\2026-2027学年第一学期班级课表.xls`（20,992 字节，`.gitignore` 外的本机文件）。
产物目录：`artifacts/national-vision-samples/`（`artifacts/` 已在 `.gitignore`，**不入库**）。

| 文件 | 版式 | 逻辑尺寸 | 字节 | SHA256（前 16） |
| --- | --- | --- | --- | --- |
| `01-grid.png` | 表格网格版（横屏宽表，900px） | 900×2937 | 726,578 | `b85f24bebff0cb1a` |
| `01-grid@lowres.png` | 同上，降采样 | 495×1615 | 246,562 | `381856d561a360c8` |
| `02-compact.png` | 紧凑表格版（小字、交替底色、500px 整表一屏） | 500×1609 | 314,648 | `a1e7d291fac32739` |
| `02-compact@lowres.png` | 同上，降采样 | 275×885 | 104,327 | `65cbf951af554a0f` |
| `03-card.png` | 卡片列表版（手机竖屏 390px，按星期分组，非表格） | 390×5900（@1.6x） | 619,798 | `62885e7953fc51b8` |
| `03-card@lowres.png` | 同上，降采样 | 215×3245 | 298,965 | `815e3698b41df8ce` |

每张图对应**72 条课程 × 7 字段**的逐字段真值（`truth.json`），字段名与 `cloudfunctions/ai` 的
`vision` 提示词同名（`name / teacher / weekday / startSection / endSection / weekText / location`）。

三张图的版式差异对应评测计划要求的「不同版式/清晰度」：
① 宽表原尺寸 ② 小字紧凑整表 ③ 非表格卡片版；每版式再出一张 0.55× 降采样变体覆盖清晰度维度。

### 2.1 体积上限处理

云函数 `AI_MAX_IMAGE_BYTES` 默认 1 MB，超过会在上传阶段被 `imgSecCheck` 拒。初版 `03-card.png`
实测 **1,022,758 字节**，已贴到上限（1,048,576）的 97.5%。脚本改为**超限自动降 DPR 重出**
（`2.0 → 1.6 → 1.3 → 1.0`），降的是像素密度不是内容宽度，版式与字段一个不少。降档后 619,798 字节。

## 3. 脱敏核验（红线项）

计划要求「彻底脱敏教师/班级/姓名等个人标识」。原表里能指向个人的字段有：教师姓名、班级名称、
学院/专业、校区、楼宇门牌、上课人数。处置如下：

| 原字段 | 处置 | 结果 |
| --- | --- | --- |
| 教师姓名 | 换名为 `师A`…`师AC`（按出现顺序） | 29 位真名教师全部替换 |
| 楼宇 + 房号 | 换名为 `教学楼NN-MMM` | 40 个地点全部替换 |
| 学院 / 专业 / 班级 / 人数 / 校区 | **不渲染**，表头统一写「示例学院 / 示例专业 / 示例班级 / 示例校区」 | 原值不出现 |
| 课程名 | **保留** | 见下 |

**课程名为什么保留**：计划列出的脱敏对象是「学院/专业/班级/姓名/教师」，课程名（`高等数学`、
`大学美育`、`公共外语（日语）一`）属通用课程目录，不指向个人。保留原值才能让「课程名」这一
字段的判分有真实难度——换成 `课程01` 会把全角括号、长课程名这些真实识别难点一起抹掉，测出来的
准确率会虚高。这是刻意的取舍，不是遗漏。

**核验方式**（可复现）：对 `truth.json` 与 `manifest.json` 全文扫描 40 个真实标识串
（29 位教师姓名 + 楼宇名 + 校区 + 学院 + 专业 + 班级），命中数 **0**：

```text
泄漏项: []
教师集合: 师A,师B,…,师AC   （29 个，无重复、无真名）
地点种类: 40（全部为 教学楼NN-MMM 形态）
```

另有 8 项自动化断言锁死这一条（`tests/national-vision-samples.test.cjs`），其中包括
「脚本源码里不得出现本机下载目录绝对路径」与「脚本里不得出现真实课表文件名」。

## 4. 判分口径（冻结，跑完真实调用后不得再改）

依据 [vision-benchmark-plan.md](vision-benchmark-plan.md)：「字段准确率 ≥90%，字段=课程名/教师/
星期/节次/周次/地点，逐字段 expected/actual/判定留档；识别不出只标记不猜」。

实现：`scripts/lib/national-vision-score.cjs`，14 项断言锁定（`tests/national-vision-score.test.cjs`）。

1. **7 个字段**：`name / teacher / weekday / startSection / endSection / weekText / location`。
2. **分母 = 真值课程数 × 7**。真值有、识别没有的课程，7 个字段**全记错**，不跳过。
3. **多识别的课程不进分母**，但标记 `fabricated: true` 并单列 `extraCourses`——
   否则「多编几门」会稀释准确率。
4. **配对**：同名同格 → 同名 → 同格（星期 + 起始节）三轮，剩余的真值课按全错处理。
5. **宽容度**（宽严都写死，避免事后调口径）：
   - 文本：NFKC + 折叠空白 + 去首尾标点后**必须相等**；
   - 星期：接受 `1..7` 与 `星期一/周一/礼拜一`，比值；
   - 节次：比整数，越界（0、负数、>12）按未识别记错；
   - 周次：解析成**周次集合**再比，`[1-3]周` 与 `1,2,3周` 视为相同；
     任一侧解析不出时退回字符串比较（保守方向）；
   - 地点：只比**楼宇 + 房号**（取 `-` 分隔前两段），房型与校区后缀不计入。
6. **识别不出不猜**：空串 / 0 / 缺失一律记错，不给部分分。

## 5. 执行链路（已就绪，待凭证）

`scripts/eval-national-vision.cjs`，走**产品同一条小程序端路径**：

```text
timetable.preparePhotoUpload（服务端按 openid 生成路径）
  → wx.cloud.uploadFile（真 fileID，不是裸 cloudPath）
  → ai { action: 'vision', feature: 'national-vision-eval', bands: 'auto', maxTokens: 2048 }
  → timetable.discardUpload（无论成败都删临时云图）
```

调用前强制过三道闸（任一不过即 `exit 3`，**不发请求**）：

1. 样本存在且**每张 ≤ 1 MB**（超限在上传阶段就会被拒，浪费一次检测配额）；
2. 用量快照存在、`result.ok === true`、`userDailyLimit.day` 是**当日**、
   `remaining ≥ 本次调用数`、当月未超上限也未过告警线；
3. `WECHAT_DEVTOOLS_CLI_TOKEN` 存在（否则 `cli auto` 连不上，见第 1 节）。

调用中命中下列任一即**停止后续付费请求**并原样落盘（`exit 4`）：
`quota_exhausted`（含 `detail` 出现 `45009`）、`-501001` 票据异常、非预期 `HTTP 401/403`、
未知费用、累计估算成本达上限。

当前实测（`--plan`）：

```text
"callsPlanned": 6,
"blockers": [
  "缺少用量快照 …usage-before-vision.json：真实调用前必须先从维护者身份读回当月用量与个人日余量",
  "缺少 WECHAT_DEVTOOLS_CLI_TOKEN：`cli auto` 无法在启用令牌校验的 IDE 上连上
   （真实报错 `CLI access token validation is enabled`），小程序端调用发不出去"
]
```

## 6. 待执行的真实首评（凭据就绪后按此顺序）

```powershell
# 0) 负责人临时注入令牌（只进环境变量；不写文件、不进日志、不进提交）
$env:WECHAT_DEVTOOLS_CLI_TOKEN = '<临时注入>'

# 1) 开自动化端口（另开终端，保持窗口开着）
& 'D:\微信web开发者工具\cli.bat' auto --project F:\VibeCoding\wx-match\dist --auto-port 9420 --trust-project

# 2) 回读当月用量 → 填进 usage-before-vision.json 的 result 字段，status 改 READY
node scripts/probe-ai-raw-response.cjs --payload='{"action":"usage"}' --out=<临时文件>

# 3) 严格预检（退出码必须为 0）
npm run check:national

# 4) 真实首评：6 张图（3 版式 × 原图/低清）
node scripts/eval-national-vision.cjs --run

# 5) 只跑三张原图（更快、更省配额的口径）
node scripts/eval-national-vision.cjs --run --only=01-grid.png,02-compact.png,03-card.png --max-calls=3
```

**建议先跑 3 张原图**：`bands: 'auto'` 会按带数产生多条模型账，一张完整课表按历史画像要切多带，
6 张图的实际子调用数会明显大于 6。先出 3 张的字段准确率，再决定是否补低清变体。

执行后把 `artifacts/verify/national-vision-first-eval.json` 的逐图结果按第 4 节口径汇总到本文件
第 7 节，逐字段 expected/actual 表附上，并登记实际费用与 P50/P95。

## 7. 真实首评结果

**未执行。** 无实测即无准确率——本文件不提供任何猜测值，也不把合成小图冒烟当成达标证据
（评测计划明确「合成小图只用于链路冒烟，不参与字段准确率统计」）。

| 待填项 | 口径 |
| --- | --- |
| 逐图字段准确率 | 第 4 节判分器输出，逐字段 correct/total |
| 整体字段准确率 | 合并单元格计算，硬线 ≥90% |
| 是否 ⊇ 达标 | `meetsThreshold`，未达标也照实写 |
| P50 / P95 耗时 | 优先服务端 `elapsedMs`，缺失时退回客户端墙钟 |
| 实际费用 | `usage.costYuan` 累加；`usageUnknown` 为真时如实标未知 |
| 多识别（fabricated） | 单列，不并入分母 |
| 失败样本 | 原文保留，不删、不放宽口径 |

## 8. 与阶段 2 其他子项的衔接

- 本轮的判分口径与执行器同样服务于 12-05 Go/No-Go 判定：如果真实首评未达 90%，
  按计划第 4 节「未达标能力缩小主张并同步材料」处理，**不得改题面或放宽口径**。
- 三套问答题集的执行器见 `scripts/eval-national-questions.cjs`（同批次交付，独立记录）。
- 本轮新增脚本与测试不改动任何题面、预算上限或既有云函数代码。
