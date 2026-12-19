# 三人行协同台 · SanRenXing Hub

[![GitHub release](https://img.shields.io/github/v/release/maoshaoxing/sanrenxing-hub?style=flat-square&label=release)](https://github.com/maoshaoxing/sanrenxing-hub/releases/latest)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D4?style=flat-square&logo=windows11&logoColor=white)](https://github.com/maoshaoxing/sanrenxing-hub/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-green?style=flat-square)](LICENSE)

[![⬇ 下载 Windows 安装版](https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD-Windows%20%E5%AE%89%E8%A3%85%E7%89%88-2ea44f?style=for-the-badge&logo=windows11&logoColor=white)](https://github.com/maoshaoxing/sanrenxing-hub/releases/latest)

**项目下载页（推荐直接把这个链接发给别人）**：<https://maoshaoxing.github.io/sanrenxing-hub/>  
**全部版本**：<https://github.com/maoshaoxing/sanrenxing-hub/releases/latest>  
**直接下载 v1.2.0**：
- 一键安装包：<https://github.com/maoshaoxing/sanrenxing-hub/releases/download/v1.2.0/sanrenxing-hub-v1.2.0-win64-setup.exe>
- 便携版 ZIP：<https://github.com/maoshaoxing/sanrenxing-hub/releases/download/v1.2.0/sanrenxing-hub-v1.2.0-win64.zip>

> **推荐**：下载一键安装包 → 双击安装 → 双击桌面「三人行协同台」。默认装到当前用户目录，无需管理员权限，也无需另装 Node.js。  
> **至少安装并登录 OpenCode、豆包工作、WorkBuddy 中的一个即可开工**；三个都装体验完整的三人并行。

---

> 一句话需求，同时派给本机三个真实 AI 应用并行开工，各展所长。

**OpenCode** 负责总控、规划与技术方案，**豆包工作**负责调研、资料与内容初稿，**WorkBuddy** 负责办公交付与真实文件。界面实时展示三位成员的状态、计时、工具调用与结果，最后由 OpenCode 汇总成一份可直接采用的答复。

三位成员可按同一份**团队章程**协作：每轮提示词都会写清实际参与的团队成员、各自分工与「交接给团队整合」格式，整合时按实际完成成员动态生成板块与来源。顶栏 **模型设置** 还可为每位成员分别选择大模型，费用与计费方式实时标注。

不模拟、不伪造：三位成员都是通过本机已登录的官方客户端 / CLI 真实执行。当前仅支持 **Windows 10 / 11**。

![三人行协同台界面示意](docs/screenshot.png)

> 截图为界面示意（基于真实运行结果整理，个人路径已脱敏），实际输出以本机应用为准。

---

## 功能亮点

- **一句话派工**：输入文本或使用 Edge 语音识别；同一句话按角色拆给三位成员。
- **默认界面清爽**：顶栏只保留一个可展开的状态胶囊；工具调用、阶段计时与费用脚注默认收起，点结果区右上角 **执行细节** 随时展开，运行中的进度仍实时可见。
- **显式「新对话」**：右上角一键清空当前结果区，不会删除已生成文件；每次输入新需求并派发，本身也是一轮全新任务。
- **只装一个也能用**：不必三个应用全装。协同台自动识别未安装的成员，自动取消勾选并禁用，同时给出官方下载入口；装好后点「重新检测」自动恢复。至少一个应用就绪即可开工。
- **真并行、看得见**：三张卡片实时显示排队 / 进行 / 完成 / 出错、当前阶段、实时计时、工具调用与流式文字。
- **真实交付文件**：WorkBuddy 生成的真实文件直接列在卡片底部，可点击打开 / 下载，或定位到资源管理器。
- **免费整合**：由 OpenCode 汇总结果，输出结构化的最终答复；也可一键复制各成员原文。整合按钮与说明按本轮 OpenCode 快照模型标注「免费 / 可能计费」；OpenCode 不可用时明确提示并禁用整合。
- **每位成员可调模型**：顶栏 **模型设置** 可为 OpenCode、豆包工作、WorkBuddy 分别选择模型，选项旁直接标注免费 / 消耗额度倍率 / 扣积分倍率 / 可能计费。OpenCode 支持自定义 `provider/model` ID 与只读刷新 CLI 目录；豆包工作、WorkBuddy 使用实测可用的完整目录。设置写入数据目录 `model-settings.json`，可单独或一键恢复默认；改动从下一次派发起生效，已有结果按派发时的模型快照展示。
- **团队协作**：三位成员都收到同一份团队章程、本轮实际启用名册、各自分工和「交接给团队整合」要求；整合提示词按实际完成成员动态生成板块、来源与文件说明，未参与的成员和文件不会被编造。
- **额度透明**：豆包工作明确标注「消耗 AI 额度」与所选模型倍率，WorkBuddy 默认切到免费模型、改选其他模型会标注扣积分倍率；可随时取消勾选任一成员，硬开关、不调用。切换模型本身不调用任何 AI，也不会增加派发次数。
- **一键安装包**：Inno Setup 中文安装向导，按当前用户安装，内置 Node.js 运行时与图标，自动创建桌面与开始菜单快捷方式；也保留便携版 ZIP。
- **零第三方依赖**：只用 Node.js 24 原生能力（HTTP / SSE / WebSocket / fetch），无需 `npm install`，无构建步骤。
- **本地优先**：服务只监听 `127.0.0.1`，无账号体系、无遥测、无广告；不读取或上传你的 Cookie / 密钥，只是驱动本机已登录的应用。

---

## 下载与安装（Windows 10 / 11 x64）

### 方式 A：一键安装包（推荐）

1. 打开 [下载页](https://maoshaoxing.github.io/sanrenxing-hub/) 或 [Releases](https://github.com/maoshaoxing/sanrenxing-hub/releases/latest)，下载 `sanrenxing-hub-v1.2.0-win64-setup.exe`（约 31 MB，已内置 Node.js）。
2. 双击安装包，按中文安装向导完成安装；默认装到当前用户目录 `%LOCALAPPDATA%\Programs\SanRenXingHub`，**不需要管理员权限，不需要另装 Node.js**。
3. 安装程序会创建桌面与开始菜单快捷方式「三人行协同台」（桌面图标可在向导中取消）；安装完成后可直接勾选启动。
4. 以后双击桌面「三人行协同台」即可打开；重复双击会聚焦已经打开的窗口。

- **更新**：下载新版安装包直接覆盖安装即可，用户数据保留。
- **卸载**：打开 Windows「设置 → 已安装的应用」，找到「三人行协同台」选择卸载，或运行安装目录下的 `unins000.exe`。卸载不会删除 `%LOCALAPPDATA%\sanrenxing-hub`（数据与配置）；如不再需要，请先确认协同台已停止，再手动删除该目录。

### 方式 B：便携版 ZIP（免安装）

1. 前往 Releases 下载 `sanrenxing-hub-v1.2.0-win64.zip`（约 35 MB）。
2. 解压到任意目录（**不要在压缩包里直接运行**）。便携版已内置 `runtime\node.exe`，无需另装 Node.js。
3. 双击 **`install.cmd`**，在桌面和开始菜单创建快捷方式「三人行协同台」。
4. 双击桌面 **三人行协同台** 即可打开；也可以直接双击目录里的 `start.vbs`。不想用了可双击 `uninstall.cmd` 移除快捷方式，再手动删除程序目录。

### 使用前只需准备

**至少安装并登录以下应用之一，就能开始使用**；三个都装体验完整的并行分工：

| 应用 | 官方下载 | 只装它的体验 |
| --- | --- | --- |
| OpenCode 桌面版 | <https://opencode.ai/desktop> | 可做规划、技术方案与结果整合（协同台调用其自带 CLI） |
| 豆包工作 | <https://www.doubao.com/work> | 可做调研、资料整理与内容初稿（每次派发消耗少量 AI 额度） |
| WorkBuddy | <https://www.workbuddy.cn/download> | 可做办公交付并生成真实文件（默认切免费模型） |

可选：**Microsoft Edge**（用于独立应用窗口；未找到时回退到默认浏览器）。

打开协同台后，它会自动识别已安装的应用，并**只勾选可用成员**；未安装的成员会显示在顶部引导条中，附带官方下载链接。装好或登录后点「重新检测」即可自动启用。

> **安全提示**：安装包与便携包内的 `runtime\node.exe` 均为官方 Node.js 运行时。本软件未做商业代码签名，从网络下载的安装包 / 脚本可能被 Windows SmartScreen 或安全软件提示「未知发布者」，请确认文件来自本仓库 Releases（或本仓库 Pages 下载页）。如出现提示，可选择「更多信息 → 仍要运行」。早期版本经过真实端到端测试，但仍建议先在非重要任务上试用。

### 首次使用可能遇到的提示

- 顶栏状态胶囊显示「需重启」：说明该应用已经手动打开在运行，但没有开启协同台需要的本地调试端口。请从系统托盘**完全退出**该应用，再点击状态里的「重新检测」或重新派发，协同台会自动带参数启动它。
- 缺应用的引导条：未检测到某个应用时，该成员会被自动取消勾选并禁用，不会空调用；点引导条里的「下载 …」前往官方页面，安装登录后点「重新检测」。
- WorkBuddy 没有活跃任务时，协同台会自动新建一个任务（发送一条种子消息「开始工作」），稍等几秒即可。
- Edge 若弹出同步确认或更新提示，属于 Edge 自身行为，关闭即可（协同台使用的是独立应用窗口配置目录）。

---

## 使用方法

1. 双击桌面 **三人行协同台**，打开独立窗口。顶栏右侧依次是 **模型设置**、状态胶囊（如「3 / 3 应用就绪」）和 **新对话**：**点击胶囊**可展开查看三个应用的状态、下载入口与「重新检测」按钮；**模型设置**用于调整每位成员使用的模型；**新对话**用于清空当前结果区。
2. 在输入框写一句话需求，**尽量带上关键约束**（人数、预算、时间、交付格式、文件类型）。
   - 示例：`周五下午茶团建，8 人、预算 300 元，帮我出采购清单、活动安排和一份准备文件。`
   - 约束越全，三位成员的结果越一致；信息缺失时，成员各自会做假设，整合结果会提示你确认。
3. 按 **Enter** 或点击 **一句话开工**（Shift+Enter 换行）。已勾选的成员同时启动，卡片默认只显示状态、结果与交付文件，界面更清爽：
   - 状态徽标：排队中 → 进行中 → 已完成 / 出错 / 未启用
   - 运行中仍会显示当前阶段（如“正在新建工作任务…”“思考中”“生成回复中”）+ 实时计时
   - 流式文字结果（轻量 Markdown 排版）
   - 交付文件条：点击文件打开 / 下载；点文件夹按钮在资源管理器中定位
   - 想查看已完成的阶段计时、WorkBuddy 工具调用标签与费用明细：点击结果区右上角的 **执行细节** 展开，再点一次收起（开关会记在浏览器本地）。
4. 成员完成后，结果区下方会出现 **最终整合** 卡片，点击 **让 OpenCode 整合结果（免费）**（有结果后显示「重新整合（免费 / 可能计费）」）。整合只调用 OpenCode，不调用豆包工作或 WorkBuddy；按钮与说明按本轮派发时的 OpenCode 模型快照标注，若未安装 OpenCode，按钮会禁用并说明原因。
5. 每张卡片和整合区都有 **复制** 按钮。想开启新对话有两种方式：
   - 点击顶栏右侧的 **新对话**：清空当前结果区并回到待命状态，**不会删除 WorkBuddy 已生成的文件**；当前一轮运行中或整合中时按钮会禁用。
   - 直接输入下一句话并派发：本身就是全新一轮（OpenCode 新进程、豆包新建任务；WorkBuddy 优先复用活跃任务，没有活跃任务时会自动新建）。

> **语音输入**：输入框左侧的麦克风按钮调用 Edge 浏览器的语音识别（需要麦克风与网络，中文识别效果取决于系统和 Edge）。不可用时会给出提示，此时使用输入法自带的语音输入即可。
>
> **额度与费用说明**：输入区底部的「额度与费用说明」可展开查看完整计费提示；不展开也不影响使用。

### 派发前的开关

输入框下方三个开关是硬开关：取消勾选某个成员后，该成员**完全不会被调用**，对应卡片显示「本次未启用 / 未调用，不消耗额度」，协同台也不会启动该应用。例如只取消勾选豆包工作，就只用免费的 OpenCode + WorkBuddy。

- **未安装的成员**：检测到未安装时，协同台会自动取消勾选并禁用该开关，同时显示下载引导，避免空调用或误扣额度；装好并登录后，点「重新检测」会自动恢复勾选。
- **只装了一个应用**：照常输入需求派发即可，只有可用成员会开工；整合步骤仍需要 OpenCode。
- **需重启**：应用已运行但缺少调试端口时，会提示从系统托盘完全退出后重试。

### 调整每位成员的模型

点击顶栏 **模型设置** 展开面板，三位成员各有一行：

| 成员 | 可选模型 | 计费标注 |
| --- | --- | --- |
| OpenCode | 内置免费模型（9 个）+ 只读刷新 CLI 目录 + 自定义 `provider/model` ID | 内置与含 `free` 的 ID 标「免费」；其他自定义 ID 标「可能计费」 |
| 豆包工作 | 内置 19 个模型目录 | 「消耗额度 · 倍率」，如默认 `DeepSeek V4.1 Flash` 为 `0.01x` |
| WorkBuddy | 内置 21 个模型目录 | 免费模型标「免费」；其他模型标「扣积分」及倍率，如 `deep-model` 为 `x1.00` |

- **立即持久化**：改动保存在数据目录 `model-settings.json`，只记录与默认值不同的「覆盖项」；恢复默认即删除覆盖项。每行有单独的 **恢复默认**，面板底部有 **全部恢复默认**；OpenCode 还提供 **刷新目录**（只执行只读的 `opencode-cli models`，不触发推理，失败时继续使用内置列表）。
- **按轮次快照**：新模型从**下一次派发**起生效。当前结果卡片、整合按钮说明与重新整合都使用派发时的模型快照，面板会提示「当前结果区仍使用派发时的模型快照：…」，避免旧结果被误标成新模型的费用。
- **发送前校验与切换**：派发时协同台会在真正发送前读取/切换客户端模型并校验；目标模型不可用或切换失败会直接报错中止，**不会发出请求、不会消耗额度**。WorkBuddy 的冷启动种子消息仍发生在切换模型之前（见下方费用说明）。
- **不增加调用**：选择、保存、重置模型以及只读刷新目录都不会调用任何 AI，也不会增加每位成员每次派发一次 + 一次整合的调用次数。
- **不随新对话重置**：模型设置是持久偏好，「新对话」只清空当前结果区，不会改动已选模型。

---

## 三位成员与费用透明

| 成员 | 角色 | 真实执行方式 | 费用 / 额度 |
| --- | --- | --- | --- |
| **OpenCode** | 总控 · 规划 · 技术方案 · 最终整合 | 调用 OpenCode 桌面版自带 CLI（`opencode-cli.exe run --format json -m <model>`） | 默认模型 `opencode/deepseek-v4.1-flash-free`，实测每次返回 `cost: 0`；可在「模型设置」换其他免费模型或自定义 `provider/model`（非免费标注“可能计费”），卡片底部显示本次费用 |
| **豆包工作** | 调研 · 资料 · 内容初稿 | 通过本地 CDP 调试端口驱动已登录的豆包工作客户端：校验并切换模型 → 新建工作任务 → 写入指令 → 点击发送 → 抓取真实回复 | **每次派发都会真实调用，并按豆包工作账户规则消耗少量 AI 额度。** 默认 `DeepSeek V4.1 Flash`（`0.01x`）；可选 19 个模型，按所选倍率消耗额度。卡片有橙色「消耗额度 · 倍率」标记；取消勾选或勾选后不调用 |
| **WorkBuddy** | 办公交付 · 文件执行 | 连接 WorkBuddy 任务会话的本地 ACP 网关，发送前切换并校验模型，创建真实文件、执行工具，结果同步显示在 WorkBuddy 窗口 | 默认切到免费模型 **`hy4flash-free`**（免费 · 不扣积分）；可在「模型设置」选择内置 21 个模型，非免费模型按倍率（`x0.03–x1.62`）扣积分，卡片底部实时显示实际所用模型 |

**关于额度，需要知道的几点：**

- **取消勾选即不调用、不扣费**：三个开关在派发前生效；未启用的成员不消耗任何额度。
- **豆包工作**：没有任何绕过官方额度或刷取的做法。额度不足、未登录或限流时，错误会如实显示在豆包卡片上。
- **WorkBuddy 冷启动**：如果当前没有较新的任务会话，协同台会通过界面发一条种子消息「开始工作」来创建新任务及其会话网关。这条种子消息发生在切换模型之前，会按 **WorkBuddy 当时的默认模型**计费（若默认就是免费模型则不扣）。随后的正式任务都会切到 `hy4flash-free`。若界面自动新建失败，会回退到 WorkBuddy 后台通道（`host-fallback`，结果不一定显示在窗口里），或提示你在 WorkBuddy 窗口中手动发一条消息后重试。
- **模型可调，费用透明**：默认模型分别是 OpenCode `opencode/deepseek-v4.1-flash-free`（免费）、豆包工作 `DeepSeek V4.1 Flash`（`0.01x`）、WorkBuddy `hy4flash-free`（免费）。改选其他模型后，开关、卡片与整合区会按当前或派发快照标注「消耗额度 / 扣积分 / 可能计费」及对应倍率；改选豆包工作模型后每次调用按该模型倍率消耗额度，改选 WorkBuddy 非免费模型后按客户端规则扣积分，OpenCode 自定义非免费模型按 OpenCode 官方规则计费。
- **预先校验、不白扣**：派发时豆包工作与 WorkBuddy 都会先读取/切换并校验模型，若不可用或切换失败会直接报错中止且不发送指令（WorkBuddy 冷启动种子消息除外，它发生在模型切换之前）。
- **模型名称与规则可能变化**：内置目录来自开发时的实测，`hy4flash-free`、`opencode/deepseek-v4.1-flash-free` 等可能随官方调整而下线或改名。界面上的免费 / 倍率标注仅供参考，请以各官方账户账单为准。
- **OpenCode**：默认使用免费模型，CLI 自己报告的费用为 0；整合环节跟随本轮派发时的 OpenCode 模型快照。
- **数据与隐私**：协同台只监听本机回环地址并校验 Host；没有账号、Cookie、密钥提取或数据上传逻辑。各成员与云端的通信由官方应用按其规则完成。

### 开发测试期间的额度消耗披露

- 开发与验证期间，**豆包工作共被真实调用 5 次**（均为很短的探测或端到端测试指令），按豆包工作规则消耗了少量 AI 额度。
- OpenCode 全部使用免费模型，费用 $0。
- WorkBuddy 的正式测试任务使用免费模型 `hy4flash-free`；早期接口探测和冷启动种子消息曾按其默认模型发送过极短内容，积分以 WorkBuddy 账户账单为准。
- 本仓库的自动化自检（`npm test`）**不会**调用任何付费 AI，也不会向豆包工作或 WorkBuddy 发送任务。

---

## 工作原理

```
┌──────────────────── Edge 应用窗口（index.html + app.js + style.css）────────────────────┐
│  一句话输入 → POST /api/dispatch → 连接 /api/events（SSE）实时接收整轮状态                    │
└──────────────────────────────────────────┬─────────────────────────────────────────────┘
                                           │ 仅 127.0.0.1
                                 server.cjs（Node.js 24，零第三方依赖）
                      ┌────────────────────┼────────────────────┐
                      ▼                    ▼                    ▼
             lib/opencode.cjs       lib/doubao.cjs       lib/workbuddy.cjs
             opencode-cli.exe       CDP 9333 驱动豆包工作   ACP → 任务网关（CDP 9331 找页面 / 冷启动）
             NDJSON 事件流          新建任务 / 输入 / 发送 / 抓取回复   JSON-RPC + SSE，工具调用 / 流式文本 / 文件
```

- **并行与分工边界**：同一轮中三位成员同时启动、互不阻塞；状态变化通过 SSE 以约 70ms 节流推送整轮快照。只有 WorkBuddy 负责创建交付文件；OpenCode 与豆包工作的提示词都明确要求只输出文字内容、不创建或保存文件。
- **模型设置（`lib/models.cjs`）**：维护三位成员的内置模型目录与计费标注，读写数据目录的 `model-settings.json`（只保存覆盖项）；`run.models` 记录派发时各成员的模型快照，本轮整合与界面费用展示都优先使用该快照，旧记录缺失时回落到当前设置。新模型从下一次派发起生效。
- **团队提示词（`lib/prompts.cjs`）**：为每位成员拼装同一份团队章程、本轮实际启用名册、各自分工与「交接给团队整合：…」要求；整合提示词按实际 `done` 的成员动态生成板块、来源与文件说明，未参与成员不会被提及或编造。只做字符串拼装，不增加任何调用次数。
- **OpenCode**：解析 `opencode-cli.exe run --format json` 的 NDJSON 事件（文本块、`step_finish` 费用 / token、错误）；`opencode-cli models` 仅用于只读刷新模型目录。
- **豆包工作**：应用需带 `--remote-debugging-port=9333` 启动。协同台发现它未运行时自动以该参数启动；每次派发先读取当前模型按钮，需要时打开模型菜单精确匹配切换并校验（失败则报错且不发送），再点击真实界面「新建任务」，把提示词写入编辑器并点击发送，从消息列表抓取真实回复，直到界面进入空闲状态且回复稳定。
- **WorkBuddy**：读取 `%USERPROFILE%\.workbuddy\sessions\*.json` 发现当前活跃任务会话及其本地 ACP 网关，使用 `session/load`、`session/set_config_option`（校验并切换模型）、`session/prompt` 执行；模型不可用或切换失败会在发送前中止（`notSent`）；工具调用与回复通过 POST 响应流中的 `session/update` 实时获取，并自动应答权限请求。任务工作目录为 `%USERPROFILE%\WorkBuddy\<日期-时间>\`，交付文件只列出该轮新建 / 修改的真实文件，并过滤 `.workbuddy`、`.git`、`node_modules`、`__pycache__` 等内部内容。
- **文件访问**：`/api/file` 与 `/api/reveal` 只允许 `%USERPROFILE%\WorkBuddy` 和 `%USERPROFILE%\.workbuddy` 两个根目录内的文件，其他路径一律 403。
- **工作目录隔离**：协同台启动 OpenCode 时使用 `%LOCALAPPDATA%\sanrenxing-hub\opencode-workspace`，启动豆包工作时使用 `%LOCALAPPDATA%\sanrenxing-hub\doubao-workspace`，避免在程序目录留下临时文件。豆包工作若启用「本地运行」并自行创建文件，这些文件不纳入协同台交付文件条，最终交付以 WorkBuddy 卡片中的文件为准。
- **持久化**：每轮最新状态保存在数据目录的 `last-run.json`，窗口刷新或服务重启后仍能看到上一轮结果（进行中的任务会标记为已中断）。

### 本地接口一览

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/ping` | 健康检查，返回应用 id、端口、PID |
| `GET /api/state` | 当前整轮状态（含派发时的 `models` 快照）、成员元信息、模型覆盖设置、应用连接状态 |
| `GET /api/models` | 三位成员的模型目录、当前选择、默认模型与 OpenCode 目录来源；不调用任何 AI |
| `POST /api/models` | 设置成员模型：`{ agent, model }`（`model` 留空恢复该成员默认）；或 `{ reset: true }` 全部恢复默认；不调用 AI |
| `POST /api/models/refresh` | 只读刷新 OpenCode 模型目录（执行 `opencode-cli models`，不触发推理） |
| `GET /api/apps` | 只读探测三个应用的连接状态（不消耗额度）；`?force=1` 绕过 1.8 秒缓存强制重新检测（「重新检测」按钮使用） |
| `GET /api/events` | SSE 实时推送整轮状态 |
| `POST /api/dispatch` | 派发需求：`{ text, agents?: { opencode, doubao, workbuddy } }` |
| `POST /api/new` | 开启新对话：`{ runId? }`，清空当前一轮与 `last-run.json`，不调用任何 AI；当前轮或整合进行中返回 409，`runId` 不匹配返回 409 |
| `POST /api/synthesize` | 触发 OpenCode 整合：`{ runId? }` |
| `GET /api/file?path=...` | 打开 / 下载 WorkBuddy 目录内文件 |
| `POST /api/reveal` | 在资源管理器中定位文件：`{ path }` |

---

## 配置

所有路径默认自动探测；需要自定义时，将 `config.example.json` 复制为 **`config.local.json`**（已被 `.gitignore` 忽略，不会提交），或放到 `%APPDATA%\sanrenxing-hub\config.json`。也可以使用环境变量覆盖，优先级：

> 环境变量 > `config.local.json` > `%APPDATA%\sanrenxing-hub\config.json` > 自动探测

```jsonc
{
  "port": 8765,                 // 本地服务起始端口（被占用时向后尝试最多 12 个）
  "dataDir": "",                // 留空使用 %LOCALAPPDATA%\sanrenxing-hub\data；相对路径相对于程序目录
  "edge": "",                   // Edge / Chrome 路径；留空自动探测
  "opencode": {
    "exe": "",                  // opencode-cli.exe；留空自动找 %APPDATA%\ai.opencode.desktop\cli\*
    "model": "opencode/deepseek-v4.1-flash-free",
    "timeoutMs": 180000,
    "workDir": ""               // 留空使用 %LOCALAPPDATA%\sanrenxing-hub\opencode-workspace
  },
  "doubao": {
    "exe": "",                  // DoubaoWork.exe；留空常见目录 + 卸载注册表 + PATH
    "port": 9333,               // 豆包工作 CDP 调试端口
    "timeoutMs": 180000,
    "workDir": ""               // 留空使用 %LOCALAPPDATA%\sanrenxing-hub\doubao-workspace
  },
  "workbuddy": {
    "exe": "",                  // WorkBuddy.exe；留空常见目录 + 卸载注册表 + PATH
    "port": 9331,               // WorkBuddy CDP 调试端口
    "timeoutMs": 420000,
    "model": "hy4flash-free"    // 默认模型；界面「模型设置」的覆盖项保存到数据目录 model-settings.json
  }
}
```

> 配置里的 `model` 字段是各成员的**默认模型**（面板里「恢复默认」会回到这里）。日常换模型直接点顶栏 **模型设置** 即可，不必改配置文件；设置只保存在数据目录 `model-settings.json`，不会写回 `config.local.json`。

**环境变量**：`HUB_PORT`、`HUB_DATA_DIR`、`EDGE_EXE`、`OPENCODE_CLI`、`OPENCODE_MODEL`、`OPENCODE_WORKDIR`、`OPENCODE_TIMEOUT_MS`、`DOUBAO_EXE`、`DOUBAO_PORT`、`DOUBAO_WORKDIR`、`DOUBAO_TIMEOUT_MS`、`WORKBUDDY_EXE`、`WORKBUDDY_PORT`、`WORKBUDDY_MODEL`、`WORKBUDDY_TIMEOUT_MS`。

**数据目录**默认位于 `%LOCALAPPDATA%\sanrenxing-hub\data\`，保存：

- `server.log`：派发、各成员阶段、豆包按钮状态、WorkBuddy 模型切换、整合耗时与错误
- `launcher.log`：启动器日志
- `last-run.json`：最近一轮完整结果（含派发时的成员模型快照 `models`）
- `model-settings.json`：界面「模型设置」保存的模型覆盖项（不存在或全部恢复默认即使用配置默认值）
- `runtime.json`：后台服务端口 / PID（停止后删除）
- `server.out.log`：服务进程标准输出

---

## 常见问题与维护

**1. 必须同时装三个 AI 应用吗？**
不用。至少安装并登录一个应用即可开工；只装 OpenCode 就能规划与整合，只装 WorkBuddy 可以生成真实文件，只装豆包工作可以做调研初稿，三个都装体验完整的三人并行。没有安装的成员会自动取消勾选并禁用，不会空调用；装好后点「重新检测」自动恢复。

**2. 怎么开新对话？上一轮结果会删掉文件吗？**
顶栏右上角有 **新对话** 按钮：点一下清空当前结果区、回到待命状态，不会调用任何 AI，也不会删除 WorkBuddy 已生成的文件。每次在输入框写新需求并派发，本身就是一轮全新的任务。当前成员还在工作或整合进行中时，「新对话」会暂时禁用，等完成后再点即可。

**3. 顶栏显示某个应用「需重启」？**
说明该应用当时已经在运行，但没有开启协同台需要的本地调试端口。请从系统托盘完全退出该应用，然后点击状态胶囊里的「重新检测」或重新派发（协同台会自动带参数启动它）。协同台不会抢占已运行应用的账号。

**4. 首次派发比较慢？**
首次需要拉起应用（约 10 秒）；WorkBuddy 没有活跃任务时还会先自动新建任务并等待种子回复，再到正式任务。之后再派发通常约 5–30 秒完成，具体取决于网络和任务复杂度。

**5. 豆包工作每次都新建一个对话？**
是的，这样能保证每轮结果相互独立、可对应。豆包侧边栏的任务列表会累积，可手动清理。

**6. WorkBuddy 自动新建任务失败？**
通常是 WorkBuddy 界面改版导致按钮定位变化。可先在 WorkBuddy 窗口手动发一条任意消息，然后重试；协同台也保留了后台通道作为后备（后备通道的结果不一定显示在 WorkBuddy 窗口）。

**7. 文件打不开或提示不存在？**
文件保存在 `%USERPROFILE%\WorkBuddy\<日期-时间>\`。若之后手动移动 / 删除了文件，旧一轮的链接会返回 404。点击文件条会通过协同台服务打开；点文件夹按钮会打开资源管理器并定位到该文件。

**8. 首次打开 Edge 窗口时弹出同步确认，或偶尔多出普通 Edge 标签页？**
同步确认是 Edge 自己的账号提示，与协同台无关；若因异常断电 / 强制结束进程后 Edge 恢复了旧标签页，直接关掉多出的普通 Edge 窗口即可。Edge 的「启动增强」可能让专用 Edge 进程在关闭窗口后短暂或继续驻留后台，属于 Edge 自身行为，不影响再次打开协同台。

**9. 如何完全停止 / 重启协同台？**
- 关闭 Edge 窗口只是关掉界面，后台服务仍在运行。
- 双击程序目录里的 **`stop.cmd`**（或运行 `node stop.cjs`）可停止后台服务；下次打开桌面快捷方式会自动重新启动。
- 只想重启服务：先运行 `stop.cmd`，再双击桌面快捷方式。安装版可在开始菜单搜索「三人行协同台」启动；停止脚本位于安装目录 `%LOCALAPPDATA%\Programs\SanRenXingHub\stop.cmd`（也可在开始菜单的安装目录中手动运行）。

**10. 端口被占用？**
服务会从配置的起始端口（默认 `8765`）向后顺序尝试最多 12 个端口，实际端口写入数据目录的 `runtime.json`；启动器会通过 `/api/ping` 自动找到运行中的实例。也可以在配置里改 `port` / `HUB_PORT`。

**11. 应用安装位置变化 / 想换模型？**
换模型无需改源码：点击顶栏 **模型设置** 为每位成员单独选择即可（模型设置保存在数据目录 `model-settings.json`，可随时恢复默认）。应用安装位置、默认模型、端口等可在 `config.local.json`、`%APPDATA%\sanrenxing-hub\config.json` 或环境变量里修改。运行 `node scripts/doctor.cjs`（或 `npm run doctor`）可查看探测结果，不会调用 AI。运行环境需要 **Node.js 24+**（仅源码运行需要，安装版与便携版已内置）和 Microsoft Edge（可选）。

**12. 如何卸载？**
- **安装版**：Windows「设置 → 已安装的应用」→「三人行协同台」→ 卸载（或运行安装目录下的 `unins000.exe`）。之后如不再需要，可手动删除 `%LOCALAPPDATA%\sanrenxing-hub`（本地结果、配置与 Edge 应用配置目录）；卸载不会自动删除这些数据。
- **便携版**：双击 `uninstall.cmd` 移除桌面与开始菜单快捷方式，随后手动删除解压目录与 `%LOCALAPPDATA%\sanrenxing-hub`。

---

## 兼容性与已知限制

- **实测环境**：Windows 11（Build 26300）、Node.js 24.15.0、OpenCode 桌面版 2.6.3（CLI 2.5.1-x64）、WorkBuddy 4.22.16、豆包工作桌面客户端（2026-12 版本）、Microsoft Edge。其他版本 / 系统可能可用，但未逐一验证。
- **非官方集成**：本项目是第三方本地自动化工具，与 OpenCode、豆包工作、WorkBuddy 的官方无关。豆包工作的界面定位（`data-testid`、按钮位置）与 WorkBuddy 的本地 ACP 协议都可能随官方大版本更新而变化，届时需要更新对应适配器（`lib/doubao.cjs`、`lib/workbuddy-ui.cjs`、`lib/acp.cjs`）。
- **同一时间只处理一轮**：上一轮未结束时再次派发会被拒绝；单机单用户设计，无登录鉴权。
- **仅支持 Windows**：依赖 Windows 桌面客户端、WSH 快捷方式与资源管理器定位。
- **仅监听本机**：服务绑定 `127.0.0.1` 并校验 Host，请勿通过端口转发等方式暴露到局域网或公网。CDP 调试端口（默认 9331 / 9333）同样只绑定回环地址，但同一台电脑上的其他进程可以访问；使用完毕后建议退出应用或关闭协同台，公共电脑上尤其注意。
- **安装包未做代码签名**：Windows 可能对下载的安装包、脚本和未签名程序弹出智能屏幕（SmartScreen）或「未知发布者」提示。
- **浏览器语音识别**：依赖 Edge / 系统语音服务与网络；不可用时请用输入法语音输入。

---

## 安全与隐私

- 服务只监听 `127.0.0.1`，Host 头必须是 `127.0.0.1` 或 `localhost`，否则返回 403。
- 不收集、不上传任何遥测；不读取浏览器 Cookie、应用登录凭据或 API Key。协同台使用你已经登录的官方应用的本地界面 / CLI / 本地网关。
- 文件读取与资源管理器定位只允许 `%USERPROFILE%\WorkBuddy` 和 `%USERPROFILE%\.workbuddy` 下的路径。
- 自动化测试期间的真实调用记录已在上文披露；运行 `npm test` 不会消耗任何额度。
- 发现安全问题或兼容性问题，欢迎在 GitHub Issues 中反馈（请勿附带个人文件内容或账号信息）。

---

## 开发、测试与发布

项目零第三方依赖，直接使用 Node.js 24 运行：

```bash
node scripts/check.cjs      # 语法、JSON、入口文件、Windows 脚本格式检查
node scripts/selftest.cjs   # 在临时目录 + 随机端口启动隔离实例，验证接口与安全限制（不调用付费 AI）
npm test                    # 以上两项
npm run doctor              # 检查本机 Node、浏览器与三个应用的探测结果
npm run pack                # 生成 dist/sanrenxing-hub-v1.2.0-win64.zip（内置 runtime\node.exe）
npm run installer           # 先生成便携版，再用 Inno Setup 6.7+ 编译 dist/sanrenxing-hub-v1.2.0-win64-setup.exe
```

**安装包构建说明：**

- `npm run installer` 需要本机有 Inno Setup 6.7+ 的 `ISCC.exe`（可用环境变量 `ISCC_EXE` 指定，或安装到默认目录）。CI 在 `windows-latest` 上自动下载并校验 Inno Setup 6.7.3 后编译。
- 安装向导使用官方简体中文翻译 `installer/ChineseSimplified.isl`，默认按当前用户安装（`PrivilegesRequired=lowest`），不写系统目录、不需要管理员权限。
- 安装包图标与快捷方式图标来自 `assets/app.ico`。脚本位于 `scripts/build-installer.cjs`，生成的 `.iss` 在 `dist/installer/`（构建产物，不提交）。
- 生成的安装包未做商业代码签名。

**目录结构：**

```
三人行协同台/
├─ start.vbs                 无窗口启动脚本（快捷方式调用；路径含中文也可用）
├─ install.cmd / uninstall.cmd / stop.cmd   快捷方式安装 / 移除 / 停止后台服务
├─ launcher.cjs              检查或拉起后台服务，用 Edge 应用模式打开独立窗口
├─ stop.cjs                  停止后台服务
├─ server.cjs                本机 HTTP + SSE 服务、模型接口、状态持久化、/api/new 与调度
├─ index.html / style.css / app.js          单页界面（零构建、零依赖，含模型设置面板）
├─ config.example.json       本地配置示例（复制为 config.local.json 使用）
├─ package.json              npm 脚本与版本信息
├─ lib/
│  ├─ config.cjs             路径探测、配置加载、端口与默认模型
│  ├─ models.cjs             各成员模型目录、计费标注、校验、model-settings.json 持久化与只读刷新
│  ├─ prompts.cjs            团队章程、名册、分工提示词与动态整合提示词
│  ├─ opencode.cjs           OpenCode CLI 调用与 NDJSON 解析
│  ├─ doubao.cjs             豆包工作 CDP 自动化、模型切换与回复抓取
│  ├─ workbuddy.cjs          WorkBuddy ACP 任务执行、模型切换与文件收集
│  ├─ workbuddy-ui.cjs       WorkBuddy 会话发现、应用启动、冷启动种子任务
│  ├─ acp.cjs                WorkBuddy ACP 客户端（JSON-RPC / SSE）
│  ├─ cdp.cjs                极简 CDP 客户端（Node 24 原生 WebSocket）
│  └─ util.cjs               通用工具
├─ scripts/
│  ├─ install.cjs / uninstall.cjs           快捷方式创建与移除
│  ├─ win-shortcuts.cjs     通过 Windows PowerShell + WScript.Shell 创建 .lnk（支持中文路径）
│  ├─ doctor.cjs             环境自检
│  ├─ check.cjs / selftest.cjs              静态检查与隔离接口自检
│  ├─ pack.cjs               打包 Windows 便携版 zip
│  └─ build-installer.cjs    使用 Inno Setup 编译一键安装包 exe
├─ installer/ChineseSimplified.isl          安装向导官方简体中文语言文件
├─ assets/app.ico            应用图标（安装包、快捷方式、卸载项）
├─ docs/index.html           项目下载落地页（GitHub Pages，单文件内嵌样式）
├─ docs/screenshot.png       界面示意截图
└─ .github/workflows/        CI / Release（标签触发：自检 → 打包 zip → 编译 exe → 发布 Release）
```

**发布新版本（维护者）：**

```bash
git tag v1.2.0
git push origin v1.2.0
```

推送 `v*` 标签后，GitHub Actions 会自动运行检查与隔离自检、构建便携版 ZIP、安装并校验 Inno Setup 6.7.3、编译一键安装包，并创建 Release 上传 `sanrenxing-hub-v1.2.0-win64-setup.exe` 与 `sanrenxing-hub-v1.2.0-win64.zip`。也可在 Actions 页面手动触发 `workflow_dispatch` 只构建 Artifact（不上传 Release）。

GitHub Pages 使用 `main` 分支的 `/docs` 目录（含 `.nojekyll`），修改 `docs/index.html` 与 `docs/screenshot.png` 后推送到 `main` 即可更新下载页；新版本发布后记得把落地页里的直接下载链接、版本号与文件大小同步到新版本。

---

## 许可证与免责声明

- 代码以 [MIT License](LICENSE) 开源。
- 本项目为第三方本地效率工具，与 OpenCode、豆包工作（字节跳动）、WorkBuddy 的官方无关联、未获其背书。
- 使用本工具即表示你理解并接受：各应用的额度 / 积分消耗、账号规则与服务条款由其官方决定；请合理使用，不要用于绕过计费或滥用服务。
