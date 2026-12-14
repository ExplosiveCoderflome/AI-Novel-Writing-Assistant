<p align="center">
  <img src="./desktop/builder/app-icon-128.png" alt="Biz Novel Studio 图标" width="88" height="88" />
</p>

<h1 align="center">AI 小说创作工作台</h1>
<p align="center"><strong>Biz Novel Studio · 从一句灵感，走向一本完整小说</strong></p>
<p align="center">AI 帮你规划世界与角色、逐章写作、检查和保存，让长篇创作有一条可以继续走下去的路。</p>
<p align="center"><sub>Open-source AI novel writing assistant and long-form production studio.</sub></p>

<p align="center">
  <a href="https://biznovelstudio.com"><strong>🌐 项目官网｜使用文档、下载安装与更新说明</strong></a>
</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><img src="https://img.shields.io/github/v/release/ExplosiveCoderflome/AI-Novel-Writing-Assistant?style=flat-square&amp;label=Windows%20%E6%A1%8C%E9%9D%A2%E7%89%88&amp;color=17556b" alt="最新桌面版本" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-17556b?style=flat-square" alt="AGPL-3.0 许可证" /></a>
  <a href="https://linux.do/"><img src="https://img.shields.io/badge/LINUX%20DO-%E7%A4%BE%E5%8C%BA-FDD835?style=flat-square&amp;labelColor=222" alt="LINUX DO 社区" /></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Frontend-React%20%2B%20Vite-61DAFB?style=flat-square" alt="前端 · React + Vite" />
  <img src="https://img.shields.io/badge/AI-LangChain-0EA5E9?style=flat-square" alt="AI · LangChain" />
  <img src="https://img.shields.io/badge/Agent-LangGraph-7C3AED?style=flat-square" alt="Agent · LangGraph" />
  <img src="https://img.shields.io/badge/RAG-Qdrant-E63946?style=flat-square" alt="向量检索 · Qdrant" />
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/26664"><img src="https://trendshift.io/api/badge/repositories/26664" alt="ExplosiveCoderflome/AI-Novel-Writing-Assistant | Trendshift" width="250" height="55" /></a>
</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><strong>下载 Windows 桌面版</strong></a> ·
  <a href="https://biznovelstudio.com">项目官网与文档</a> ·
  <a href="#快速开始">第一次使用</a> ·
  <a href="#源码运行">源码运行</a> ·
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues">问题反馈</a>
</p>


---

你只需要先有一个想法。这个工作台会帮你把方向、人物、世界和章节接起来，在创作过程中保留正文、设定与进度。长篇由自动导演持续推进，短篇走独立的完整成稿流程。它面向第一次写小说的人，也为需要维护长期资料、研究 AI 创作流程的作者与开发者提供更细的工具。

**桌面版适合直接开始写作；源码版适合开发和自行部署。** 模型需要使用你自己的 API 配置，知识库检索可按需启用。

[最新更新](#最新更新) · [能做什么](#现在已经能做什么) · [导演版本与模式](#导演版本与运行模式) · [功能预览](#功能预览) · [文档导航](#文档导航) · [参与项目](#参与项目)

## 最新更新

### 2026-12-13

#### 新增

- 新增章节标题润色能力：提示词工作台开放「章节标题润色」独立可自定义槽位，支持全局或单书定制标题风格与避坑规则；对话开书与 V2 导演台新增默认关闭的自动润色开关，卷规划工作台支持一键手动润色未写章名（自动跳过已有正文的章节）。
- OpenAI 兼容及自定义模型厂商新增 OpenAI Responses API（`/v1/responses`）请求协议与按厂商/任务路由配置思考深度（默认不传、关闭、低、中、高、最大）：地址保持 `/v1` 结尾即可切换，连接测试按所选协议与思考深度执行并在接口不支持时给出切换提示。
- 公开体验空间新增合规安全防护：自备模型仅开放白名单内的官方服务商并停用自定义接口地址；模型请求与生成结果（含流式输出）接入违规内容拦截；支持按北京时间每晚自动清空体验数据并在管理页手动清盘；欢迎页、顶栏与模型设置弹窗统一补充违规内容声明、每日定时清盘提示和举报入口。
- V2 导演台接入「和角色聊聊」：可在角色详情与阅读页角色抽屉中直接与书中人物对话；默认只聊聊不改动剧情，确认后可将行为倾向限定在指定章节范围内带入后续写作，并支持随时撤回尚未生效的影响。
- 角色对话影响确认前新增章节出场与冲突引导：自动核对目标章段是否安排该角色出场以及是否与已有建议重叠；未安排出场时可一键调整到下次出场窗口，或转交 AI 改书助手调整章纲。
- V2 阅读页新增「本章变化」回看面板：在章末展示剧情回顾、重要变化、已体现的角色对话建议以及人物、关系、伏笔和资源变化统计，支持一键定位对应原文段落并如实呈现同步状态。
- V2 导演台卷纲与节奏段页面新增只读「本卷计划张力曲线」：展示计划冲突强度与可选信息揭示曲线，保留人工锚定标记且缺值留空。
- V2 阅读页新增「本章版本」快捷入口：一步查看本章历史快照、并排对比正文差异，并支持复制旧稿或安全载入到行内编辑草稿。
- V2 导演台新增只读「创作历史」对比窗口：清晰展示每次作品快照的覆盖章节范围、差异章节数及未包含章节提示，不直接覆盖整本原书。
- 完稿检查与批次审阅支持审稿草稿自动保存与恢复：跨章修改、未发送输入及阅读定位离开后重开可继续，且不污染正式正文或交付稿；恢复时自动比对正文基线，遇到外部修改展示差异供逐章决定。

#### 优化

- 收口 V2 角色抽屉流程：在同一抽屉内统一切换角色档案、角色对话与后续状态调整，并支持开写正文前按已确认设定直接和角色交谈。
- 优化角色对话口语质感、连续记忆与后文影响隔离：拆分为纯角色扮演回复与独立影响评估，结合人物嗓音底色、本书文风与去 AI 味规则去除汇报腔并隔离未来关系转折；修正长对话截断最新轮次的问题，普通寒暄或现状询问不再复用上一轮未确认建议，每条待处理建议支持按精确记录独立展开、确认或忽略。
- 公开体验空间内置免费体验默认每日 Token 额度提升至单访客 30 万 / 同网络 60 万，顶栏与模型设置弹窗同步展示剩余次数与剩余 Token。
- 首次启动按系统或浏览器语言自动匹配默认界面语言（尚未手动保存偏好时，中文环境保持简体中文，英文及其他非中文环境自动切换英文界面与新书默认创作语言，可随时修改；已有手动设置始终优先）。
- 优化 V2 开书与全书长期规划链路：开书向导区分作者明确指定与 AI 暂定补全，宏观规划沉淀统一运行机制与全书阶段发展路线（兼容开放递进、固定单舞台与日常单元结构）并贯通世界观、角色与分卷规划，避免各环节互相冲突或把开篇地点写成全书上限。
- 优化 V2 导演台 AI 改书助手跨阶段联动：改书时可同步感知全书阶段路线、统一机制与当前世界切片范围，调整世界格局或规则时提供联动预览并原子清理旧开篇切片边界。
- 优化「AI 对话开书」预计规模选择：新增 200 / 300 / 500 章常用档位与自定义章数输入，前后端上限统一对齐至 2000 章。

#### 修复

- 修复自动导演在多章写作或卷路线未覆盖全部授权范围时报错「授权范围缺少唯一的章节路线」且缺少恢复入口的问题：进入章节细化前自动补齐缺失章节路线；仍缺章或存在重复章序时明确提示章号、冲突卷名并提供「打开节奏与拆章规划」一键恢复入口，文档站同步补齐排查指引。
- 修复公开体验空间流式请求未能按实际 Token 用量回填结算导致短篇创作中途被预留估算提前截断的问题。
- 修复 V2 导演台通过 AI 改书助手应用世界观修改时，因旧档案时间格式差异误报「世界观档案保存冲突，请重试」的问题，同时保持真实并发冲突保护。
- 修复 V2 开书准备中角色生成丢失世界与书级约束上下文，以及开篇世界切片误扩大为全书舞台禁令的问题，避免开篇地点锁死整本书的发展空间。

#### 修复

- 修复「AI 对话开书」在模型生成较长的参考承接方案、故事定位、核心设定或快捷回复选项时，因收尾校验超长导致整轮失败、方案丢失且反复重试持续消耗额度的问题：方案合并与保存前会按字段上限平滑收束并正常展示结果，同时引导参考承接方案保持简练。
- 修复「AI 对话开书」单轮失败时仅显示笼统提示且在页面上重复显示两次的问题：真实失败原因会清晰记录并直接展示在当前轮次中，方便快速定位并调整重试。

[查看完整更新历史](docs/releases/release-notes.md) · [角色功能开发计划](docs/plans/character-system-upgrade-plan.md) · [查看已发布的桌面安装包](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)

正式桌面版以 GitHub Release 的 **v0.9.4** 五平台安装包为准。新包发布前，可从 [GitHub Releases](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest) 下载当前正式版。`v0.9.3`、`v0.9.2`、`v0.9.1`、`v0.9.0`、`v0.8.14`、`v0.8.13`、`v0.8.12`、`v0.8.11`、`v0.8.10`、`v0.8.9`、`v0.8.8`、`v0.8.7` 和 `v0.8.6` 均提供完整五平台安装包，`v0.8.5` 亦为完整五平台，`v0.8.4` 缺 Windows 包，`v0.8.3` 标签曾推送但打包失败、无安装包，`v0.8.2` 附注标签也不对应可下载版本。功能与致谢见[完整更新历史](docs/releases/release-notes.md)。开发版功能需要在源码环境中验证。

## 赞助与支持

感谢以下赞助商对本项目的支持：

<p align="center">
  <a href="https://www.blacksmith.sh/"><img src="./assets/sponsors/blacksmith-powered.png" alt="CI powered by Blacksmith" height="72" /></a>
  <a href="https://dartnode.com"><img src="./assets/sponsors/dartnode-powered.png" alt="Powered by DartNode" height="72" /></a>
  <a href="https://www.vultr.com/"><img src="./assets/sponsors/vultr.svg" alt="Powered by Vultr" height="72" /></a>
</p>

<p align="center">This project is tested with <a href="https://www.browserstack.com/">BrowserStack</a>. Documentation powered by <a href="https://mintlify.com">Mintlify</a>. Hosting sponsored by <a href="https://www.simafri.com/en/managed-vps/">Simafri</a> (managed VPS).</p>

<!-- Verified on DartNode: DNOS-0F4D2E99 -->


## 现在已经能做什么

| 你想完成的事 | 工作台怎样帮助你 | 了解更多 |
| --- | --- | --- |
| 把一个点子变成一本书的方向 | 自动导演整理题材、卖点、人物目标和候选方向；也可从热门题材或完成的拆书起步 | [小说与开书入口](./docs/public/modules/novels.md) |
| 写一篇完整短篇 | 从想法与方向选择进入 3,000—30,000 字短篇生产，连续阅读、修改和导出；也可另建长篇延展原故事 | [短篇使用路径](#写一篇完整短篇) |
| 持续写出后续章节 | V2 围绕授权范围推进近期规划、章节任务、场景、正文、检查与保存；V1 保留原工作流程 | [版本与模式说明](#导演版本与运行模式) |
| 维护同一本书的世界与人物 | 保存本书世界、角色、关系和章节状态，查看世界地图与角色关系图，为后续创作提供资料 | [世界样本库](./docs/public/modules/world-sample-library.md) · [角色库](./docs/public/modules/character-library.md) |
| 控制作品的表达方式 | 写法资产与反 AI 规则参与正文生成、检查和局部修文；检测与自动修正按本书设置生效 | [写法引擎](./docs/public/modules/style-engine.md) · [反 AI 规则](./docs/public/modules/anti-ai-rules.md) |
| 学习参考作品并复用资料 | 拆书分析结构、人物与写法，回溯原文证据；结果可用于知识库、写法资产或参考开书 | [拆书工作台](./docs/public/modules/book-analysis.md) |
| 让长期资料参与写作 | 知识库与 RAG 检索召回相关资料，配合本书世界、角色和写法组装章节上下文 | [知识库](./docs/public/modules/knowledge-base.md) |
| 看懂 AI 在做什么、消耗多少 | AI 实况查看执行过程并在断线后重连；V2 小说用量页查看已记录的调用消耗；运行记录查看进度与来源 | [运行记录](./docs/public/modules/task-center.md) · [用量说明](#ai-用量怎么看) |
| 减少连续创作中的重复消耗 | 稳定资料与动态剧情分开组织，保留可复用的输入前缀，并减少相同条件下的重复审校 | [Token 缓存与调用优化](#token-缓存与调用优化) |
| 让不同任务使用合适的模型 | 在页面配置供应商、连接测试与模型路由，为规划、正文、审阅、拆书分别选择模型 | [模型设置](./docs/public/modules/system-settings.md) · [模型路由](./docs/public/modules/model-routing.md) |
| 把小说延展成其他素材 | 从已有章节、人物与场景整理漫画分镜、角色视觉资产和短剧素材 | [漫画](./docs/public/modules/comic-workspace.md) · [短剧](./docs/public/modules/short-drama-workspace.md) |

创作中枢 **Creative Hub** 也提供对话式的创作引导、规划和工具调用，帮助你找到下一步。漫画与短剧适合在小说主线、角色和章节内容明确之后使用。[了解创作中枢](./docs/public/modules/creative-hub.md)

## 导演版本与运行模式

**长篇创作先选导演版本，再选这次怎样推进。V2 不等于全自动，V1 也不等于手动。** 短篇使用独立流程，不参与导演版本选择。

### V1 与 V2 怎么选

| | 导演 V1 | 导演 V2 |
| --- | --- | --- |
| 使用入口 | 原导演与小说工作台，保留熟悉的分阶段创作入口 | 本书导演台，集中阅读目录、正文和资料，并推进下一段创作 |
| 适合情况 | 继续原有小说，或希望沿用原工作台操作 | 从新书开始，按授权范围连续规划和生成 |
| 任务与恢复 | 使用自己的任务、检查点与恢复流程 | 使用自己的运行、阶段结果与保存进度 |
| 版本选择 | 历史小说保留所属版本 | V2 可用时，新书默认优先选择 V2 |

开书页可以选择可用的导演版本。已有小说需要先结束当前创作，再在本书设置切换；已保存正文与历史记录会保留。**切换版本只保存选择，不会自动开始生成，也不会恢复另一个版本的旧任务。**

桌面版和源码部署默认提供 V1/V2 选择；如需暂时关闭 V2，可显式设置 `DIRECTOR_NEXT_ENABLED=false`。此开关只控制 V2 是否可用，不会替已有小说更换导演。

### V2 的全自动与按阶段确认

| 创作方式 | AI 怎样推进 | 你需要做什么 |
| --- | --- | --- |
| **全自动推进** | 在本次授权范围内补齐所需规划，写正文、检查和保存，普通阶段结果自动继续 | 先选择方向和范围；遇到明确暂停事项时处理，再从本书导演台继续 |
| **按阶段确认（半自动）** | 在需要确认的阶段保存结果，等待你核对后继续；正文在批次收尾确认 | 打开本阶段结果，核对后点击确认；无需逐章手动触发整条链 |

书名旁与导演台顶部会显示当前方式，后续正文批次沿用所选模式。V2 的阶段确认在本书导演台完成；“运行记录”负责查看状态和打开来源页，继续、恢复、取消等操作在来源工作台处理。

### 全自动为什么也可能停下

全自动会继续执行你授权的范围，**范围完成后需要你选择下一段**。例如提交第 1—3 章，完成后不会擅自写第 4 章。

遇到模型不可用、需要重新规划、用量保护或数据完整性问题时，系统也可能暂停。普通局部质量问题默认记录为章节提醒并继续；如果明确选择“质量优先”的处理策略，则可能在正文保存后等待人工处理。

V2 单章默认上限为 **100,000 Tokens**，累计包含该章的生成、检查、修文与资料整理调用。新章节按输入扣除供应商已报告的缓存命中后加输出计数；历史章节保留原计量方式。这是用量保护上限，与整次创作预算不同。达到上限时可在本书导演台查看原因，并按建议或自定额度继续本章，保留正文、累计用量和恢复位置。

## 快速开始

### 下载安装

普通写作使用推荐 Windows 桌面版，无需安装 Node.js、pnpm 或手动启动服务端。

| 选择 | 下载文件 | 适合谁 |
| --- | --- | --- |
| Windows 安装版 | `Biz-Novel-Studio-<版本>-setup-x64.exe` | 长期使用，按安装向导完成安装 |
| Windows 便携版 | `Biz-Novel-Studio-<版本>-portable-x64.exe` | 希望从独立目录直接启动 |
| macOS 安装包 | `Biz-Novel-Studio-<版本>-mac-arm64.dmg` / `mac-x64.dmg` | Apple Silicon（M 系列）选 `arm64`，Intel Mac 选 `x64` |
| Linux 便携包 | `Biz-Novel-Studio-<版本>-linux-x86_64.AppImage` | Linux 桌面用户直接赋权运行 |

> **macOS 首次启动提示**：当前 macOS 安装包采用完整 ad-hoc 签名，尚未接入 Apple Developer 公证。将 `Biz Novel Studio.app` 拖入「应用程序」后，如系统提示「无法验证开发者」或阻止打开，可在**系统设置 → 隐私与安全性**点击**仍要打开**，或在终端执行一次去隔离命令后再启动：
>
> ```bash
> xattr -dr com.apple.quarantine "/Applications/Biz Novel Studio.app"
> ```

**[前往最新桌面版下载页 →](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)**

### 选择创作入口

| 想写什么 | 从哪里进入 |
| --- | --- |
| 连续推进的长篇小说 | 小说列表或首页的“AI 自动导演开书”，新书可选择 V2 |
| 一次读完、有完整结局的短篇 | 小说列表或首页的“创作短篇”，由 AI 整理方向与篇幅 |
| 参考一本作品开新书 | 先完成拆书，再从“照着一本书写”进入开书 |

### 用 V2 写出第一段正文

1. **配置模型。** 在系统设置填写供应商、API Key、API 地址和文本模型，完成连接测试；首次使用先确保一个模型可用。
2. **输入灵感。** 从小说开书入口选择 V2，输入故事想法。没有想法时可先看热门题材，有参考作品时可从完成的拆书进入。
3. **选择方向。** 查看候选方案和标题，选定这本书想写成的样子，再进入本书导演台。
4. **选择推进方式与范围。** 想让 AI 连续推进就选全自动，想核对阶段结果就选按阶段确认；先提交一小段章节，观察正文效果与用量。
5. **查看并继续。** 勾选“跟随生成”观看正文流式输出。范围结束后检查已保存章节，选择下一段；出现暂停时阅读原因，从本书导演台处理。

写法引擎、知识库和高级模型路由可以在跑通第一段正文后逐步配置。[安装与准备](./docs/public/installation.md) · [热门题材雷达](./docs/public/modules/market-radar.md) · [参考作品开书](./docs/public/modules/book-analysis.md)

### 写一篇完整短篇

配置好模型后，打开“创作短篇”，输入想法，让 AI 推荐方向与篇幅；选择方向后开始生成。调整篇幅或创作方向时，先让 AI 重新适配方案，再确认生产。

短篇按内部片段生成，阅读与导出呈现连续正文；成稿后进行全篇检查和至多一次必要修复。你可以直接编辑，也可以提出修改要求，核对 AI 的修改范围后确认。“发展成长篇”会创建新作品，保留原短篇。改写中断时可“继续修改”；需要调整结构时，先“查看调整方案”，核对后“确认并继续”。

### AI 用量怎么看

在 V2 本书顶部或书架打开 **“AI 用量”**，先看全书已记录用量，再按章节、步骤、厂商、模型或状态筛选调用。规划、正文、审阅和修文都可能产生消耗，不能只按最终正文长度判断。

- **总 Tokens = 输入 Tokens + 输出 Tokens。** 缓存命中与未命中属于输入，不要再加一次。
- 缓存统计以厂商返回为准；没有提供的统计显示未知，不能当作零。固定规则与稳定资料更容易复用，正文和章节任务变化时命中率可能不同。
- 用量页覆盖已记录的调用；未记录的旧历史不会被估算补齐。Tokens 是调用计数，实际费用以厂商账单为准。

### 遇到暂停或错误

先查看本书导演台的暂停原因，再从对应工作台处理；需要追溯时打开“运行记录”查看状态和来源。保存的正文与任务进度有独立边界，重复点击生成不能代替恢复。

[常见问题](./docs/public/faq.md) · [故障排查](./docs/public/troubleshooting.md)

模型、用量与写法等进阶配置可在作品创作过程中按需开启；具体操作见[模型设置](./docs/public/modules/system-settings.md)、[模型路由](./docs/public/modules/model-routing.md)与[项目文档站](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/)。

## 功能预览

以下截图展示现有功能示例，包含 V1 工作台与资料工具；界面与当前版本可能有差异。V2 的入口、模式与操作以[上方使用说明](#导演版本与运行模式)为准。

### 章节写作与拆书

| V1 章节执行工作台 | 拆书与参考资料 |
| --- | --- |
| ![V1 章节执行：阅读正文并查看生成与检查入口](./images/write/章节执行.png) | ![拆书工作台：整理参考作品的结构与人物](./images/v2/微信截图_20260813220038.png) |
| 正文、章节任务与检查结果围绕同一章组织。 | 从作品结构和原文证据中整理可复用的创作资料。 |

<details>
<summary><strong>展开：开书方向与 V1 分阶段工作台</strong></summary>

### 开书方向选择

![自动导演方向选择示例](./images/导演模式-选择方向.png)

### V1 的故事规划与角色准备

| 故事宏观规划 | 角色准备 |
| --- | --- |
| ![V1 故事宏观规划](./images/write/故事宏观规划.png) | ![V1 角色准备](./images/write/角色准备.png) |

### V1 的卷规划与节奏拆章

| 卷战略 | 节奏与章节规划 |
| --- | --- |
| ![V1 卷战略](./images/write/卷战略.png) | ![V1 节奏拆章](./images/write/节奏拆章.png) |

</details>

<details>
<summary><strong>展开：世界资料、写法与模型配置</strong></summary>

### 世界资料与可视化

![世界手册与可视化示例](./images/v2/微信截图_20260813220255.png)

### 写法引擎与反 AI 规则

| 写法资产 | 表达规则 |
| --- | --- |
| ![写法引擎](./images/v2/微信截图_20260813220303.png) | ![反 AI 规则](./images/v2/微信截图_20260813220310.png) |

### 模型配置

![模型供应商配置示例](./images/模型配置.png)

</details>

## 从灵感到章节的创作链

下面展示长篇的持续创作路径。实线表示创作推进，虚线表示按需导入资料或提供约束；短篇进入独立的计划、生成与全篇检查流程。

```mermaid
flowchart TB
    subgraph Planning[开书与本书规划]
        IDEA[灵感与故事方向] --> CONTRACT[本书创作约定]
        CONTRACT -->|按题材需要准备| WORLD[本书世界 · 规则与舞台]
        WORLD --> CHARACTERS[本书角色 · 目标与关系]
        CHARACTERS --> PLAN[卷纲与近期章节规划]
    end

    subgraph Assets[可选外部资产与表达规则]
        REFERENCE[参考作品 · 拆书结果]
        WORLD_LIBRARY[外部世界 · 世界样本库]
        CHARACTER_LIBRARY[外部角色 · 基础角色库]
        STYLE_LIBRARY[写法引擎 · 写法资产]
        ANTI_AI[去 AI 化 · 反 AI 规则]
        KNOWLEDGE[知识库 · 参考资料]
        RULES[本书生效写法与表达规则]
    end

    subgraph Production[章节生产与持续创作]
        RANGE[授权正文范围] --> CONTEXT[组装本章上下文]
        CONTEXT --> DRAFT[正文生成]
        DRAFT --> REVIEW[章节检查]
        REVIEW -->|通过或按策略保留提醒| SAVE[保存正文与检查结果]
        REVIEW -->|按策略允许修正| PATCH[预算内局部修文]
        PATCH --> RECHECK[复验并选择保留稿]
        RECHECK --> SAVE
        SAVE --> STATE[同步角色 · 资源 · 伏笔状态]
        STATE -->|本次范围完成| RESULT[查看结果与质量提醒]
        STATE -->|授权范围内继续| CONTEXT
    end

    PLAN --> RANGE
    RESULT -->|选择下一批| PLAN
    REFERENCE -.->|参考结构与人物| CONTRACT
    REFERENCE -.->|提取文风与技法| STYLE_LIBRARY
    REFERENCE -.->|沉淀参考资料| KNOWLEDGE
    WORLD_LIBRARY -.->|导入为本书副本| WORLD
    CHARACTER_LIBRARY -.->|导入并适配本书| CHARACTERS
    STYLE_LIBRARY -.->|绑定本书写法| RULES
    ANTI_AI -.->|全局基线与写法专属规则| RULES
    WORLD -.->|世界规则与秘密边界| CONTEXT
    CHARACTERS -.->|人物事实与当前状态| CONTEXT
    KNOWLEDGE -.->|按需召回| PLAN
    KNOWLEDGE -.->|按需召回| CONTEXT
    RULES -.->|生成遵循表达约束| CONTEXT
    RULES -.->|专项检测按设置启用| REVIEW
    RULES -.->|修文遵循规则与权限| PATCH
```

- **外部世界与角色：** [世界样本](./docs/public/modules/world-sample-library.md)导入为本书世界副本，[角色库](./docs/public/modules/character-library.md)资产导入为本书角色，按当前故事调整；本书剧情变化保留在书内，长期资产由你决定是否同步。
- **写法与去 AI 化：** [写法引擎](./docs/public/modules/style-engine.md)与[反 AI 规则](./docs/public/modules/anti-ai-rules.md)提供生效的表达约束。专项检测按设置加入章节检查；需要修正时，沿用局部修文流程与规则权限，只提醒的规则保留为质量提醒。
- **参考资料与状态回流：** 拆书和知识库提供按需参考，每章写后同步的人物、资源和伏笔状态参与后续章节，帮助连续创作承接已发生的剧情。

V1 与 V2 分别编排这条链，已保存的小说资料可以复用。章节检查与修文按本次质量策略执行，暂停与恢复方式见[使用说明](#遇到暂停或错误)。

<details>
<summary><strong>查看生产链与交互架构图</strong></summary>

![长篇生成能力支撑图](./images/流程图.svg)

[![自动导演交互架构图](./docs/architecture/diagram.webp)](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/architecture/auto-director-idea-to-novel.detailed.workflow.html)

[打开交互架构图](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/architecture/auto-director-idea-to-novel.detailed.workflow.html) · [图表源数据](./docs/architecture/auto-director-idea-to-novel.detailed.workflow.json)

交互图由 [Archify](https://github.com/tt-a1i/archify) 生成，展示产品生产链的细节；V2 的独立运行与恢复规则见[开发 Wiki](./docs/wiki/workflows/director-version-isolation.md)。

</details>

## 文档导航

| 你想了解什么 | 从这里开始 |
| --- | --- |
| 下载、模型准备与第一次启动 | [安装与准备](./docs/public/installation.md) · [模型设置](./docs/public/modules/system-settings.md) |
| V2 的首次创作与模式选择 | [本文快速开始](#快速开始) · [版本与运行模式](#导演版本与运行模式) |
| 短篇生成与后续修改 | [短篇使用路径](#写一篇完整短篇) · [短篇工作流开发说明](./docs/wiki/workflows/creation-studio-short-story.md) |
| Token 缓存优化与消耗统计 | [缓存与调用优化](#token-缓存与调用优化) · [AI 用量读法](#ai-用量怎么看) |
| V1 的分阶段创作路径 | [第一本小说实操路径](./docs/public/playbook/first-novel-walkthrough.md) · [自动导演阶段全景](./docs/public/flow/auto-director-pipeline.md) |
| 维护写法、人物和资料 | [写法引擎](./docs/public/modules/style-engine.md) · [角色库](./docs/public/modules/character-library.md) · [知识库](./docs/public/modules/knowledge-base.md) |
| 任务异常与恢复 | [故障排查](./docs/public/troubleshooting.md) · [运行记录](./docs/public/modules/task-center.md) · [V1 按阶段恢复](./docs/public/playbook/recovery-by-phase.md) |
| 原理、模块边界与开发规范 | [开发 Wiki](./docs/wiki/README.md) · [文档目录](./docs/README.md) · [协作规则](./AGENTS.md) |
| 历史更新与后续方向 | [完整更新记录](./docs/releases/release-notes.md) · [当前路线图](./TASK.md) |

也可以在[在线文档站](https://biznovelstudio.com)搜索模块与使用问题。

## 源码运行

### 环境要求

| 项目 | 要求 |
| --- | --- |
| Node.js | `^24.0.0`，与根目录 `package.json` 一致 |
| pnpm | `>=10.6.0`，仓库声明使用 `pnpm@10.6.0` |
| 文本模型 | 至少一组可用 API 配置，可在启动后填写 |
| 数据库 | 默认本地 SQLite；可通过服务端配置使用 PostgreSQL |
| 知识库检索 | 可选 Qdrant 与 Embedding 模型，不是首次写作的前置条件 |

### 安装与启动

```bash
git clone https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant.git
cd AI-Novel-Writing-Assistant
pnpm install
```

复制服务端配置文件，任选与你的终端对应的一条：

```powershell
# Windows PowerShell
Copy-Item server/.env.example server/.env
```

```bash
# macOS / Linux
cp server/.env.example server/.env
```

在 `server/.env` 中确认：

```env
# 默认开放 V1/V2 选择；如需暂时关闭 V2，可设置为 false
DIRECTOR_NEXT_ENABLED=true

# 尚未配置 Qdrant 时关闭检索，先跑通创作
RAG_ENABLED=false
```

然后在仓库根目录启动：

```bash
pnpm dev
```

前端默认为 `http://localhost:5173`，服务端为 `http://localhost:3000`。首次开发启动会准备 Prisma Client 与数据库结构，通常无需先手动执行数据库命令；如需连接已有数据库，先核对配置并保留备份。启动后打开系统设置配置并测试模型。

Web 开发默认通过 Vite 的同源 `/api` 代理访问服务端，同机与局域网访问通常无需创建 `client/.env`。前后端分开部署或需要指定其他服务端时，才设置 `VITE_API_BASE_URL`。

### 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动共享包、服务端和 Web 客户端 |
| `pnpm dev:desktop` | 启动桌面开发环境，首次按需准备 Electron 运行时 |
| `pnpm dev:site` | 预览公开介绍与文档站 |
| `pnpm build` | 构建共享包、服务端和 Web 客户端 |
| `pnpm typecheck` | 检查共享包、服务端、客户端和桌面端类型 |
| `pnpm test` | 运行服务端快速测试 |
| `pnpm test:client` | 运行客户端测试 |
| `pnpm check:docs-manifest` | 检查公开文档清单与阶段说明 |

完整命令以[根目录 package.json](./package.json)为准；测试范围与隔离规则见[后端测试说明](./docs/architecture/testing.md)。

<details>
<summary><strong>高级配置：环境变量、知识库与安装排查</strong></summary>

### 配置文件在哪里

- 服务端读取 `server/.env`；前端读取 `client/.env` 或 `client/.env.local`。
- 根目录 `.env.example` 用作总览，不能代替子包配置。
- API Key 和模型可以在系统设置保存；模型路由用于分别配置规划、正文、审阅和拆书。
- 默认 SQLite 连接为 `file:./dev.db`；已有数据的位置由实际运行配置决定，桌面版与源码版的数据目录不同。

### 前后端分开运行

如果前端需要连接另一台机器上的 API，在 `client/.env` 中填写：

```env
VITE_API_BASE_URL=http://your-server:3000/api
```

更改 Vite 环境变量后重新启动前端。服务端端口、绑定地址和跨域配置见 [server/.env.example](./server/.env.example)；正式 Web 部署还需要按实际域名设置访问边界。

### 启用知识库检索

准备 Qdrant 地址与凭据，在 `server/.env` 中配置：

```env
RAG_ENABLED=true
QDRANT_URL=http://127.0.0.1:6333
QDRANT_API_KEY=
```

使用远程实例时替换地址和凭据。启动后在“知识库 → 向量设置”配置 Embedding 模型与集合，再导入并索引资料。[知识库使用说明](./docs/public/modules/knowledge-base.md)

### 安装卡住或桌面运行时未准备

先检查 Node 版本与包管理器配置：

```bash
node -v
pnpm -v
pnpm config get script-shell
npm config get script-shell
```

如果 `script-shell` 配置为 `cmd.exe /k`，安装脚本可能停在交互式提示符；移除该自定义设置后重开终端再安装。桌面开发首次需要下载 Electron 运行时，网络不可用时先处理代理或镜像；也可单独执行 `pnpm run prepare:desktop-runtime`。

</details>

## 技术栈与架构

| 层级 | 主要技术 |
| --- | --- |
| 客户端 | React 19、Vite、TypeScript、TanStack Query、Plate |
| 服务端 | Express 5、Prisma、Zod |
| AI 与工具编排 | LangChain、LangGraph、产品级 Prompt Registry |
| 桌面端 | Electron |
| 数据与检索 | SQLite / PostgreSQL、Qdrant |
| 工程组织 | pnpm workspace |

```text
client/   Web 界面、小说工作台与导演台
server/   API、模型调用、导演与章节生产
shared/   前后端共享类型与运行契约
desktop/  Electron 壳、桌面运行与打包
site/     公开介绍站与文档导航
docs/     使用文档、开发 Wiki、设计与发布记录
scripts/  启动、验证与工程脚本
images/   功能预览与文档截图
```

V2 内核位于 `server/src/modules/director/`，业务能力由应用层接入；V1 保留自己的编排模块。两者共用已保存的小说资产与底层章节能力，任务、恢复和版本归属独立管理。[版本隔离规则](./docs/wiki/workflows/director-version-isolation.md) · [模块边界](./docs/wiki/architecture/module-boundaries.md) · [章节生产链](./docs/wiki/workflows/chapter-production-chain.md)

## 相关项目

- [Ani Book Skill](https://github.com/ExplosiveCoderflome/ani-book-skill)：面向 Codex 的长篇中文小说生产 Skill。如果你习惯在编程工具里工作，可以把开书、拆书、规划、正文与修订交给 Codex 按 Skill 流程推进，产物保存在本地 Markdown / YAML 文件中，可直接阅读、编辑和备份。

## 参与项目

欢迎通过 [Issues](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues)反馈问题，或提交 Pull Request。优先关注连续生成与恢复、新手开书体验、长篇一致性和可追溯的模型用量。反馈时附上使用版本、所选导演与模式、操作步骤和相关日志，会更容易定位问题。

提交贡献前请阅读 [CONTRIBUTING.md](./CONTRIBUTING.md) 与 [CLA.md](./CLA.md)，并说明第三方代码、素材及其许可证。感谢参与测试、提出建议和提交修复的朋友，也感谢贡献者 [@ystyleb](https://github.com/ystyleb)。

### 友情链接

<p align="center">
  <a href="https://linux.do/"><img src="https://img.shields.io/badge/LINUX%20DO-%E7%A4%BE%E5%8C%BA-FDD835?style=flat-square&amp;labelColor=222" alt="LINUX DO 社区" /></a>
</p>

<p align="center">
  <a href="https://linux.do/"><strong>LINUX DO</strong></a>
  ·
  <a href="https://linux.do/t/topic/2738271">本项目讨论帖</a>
</p>

### 交流与支持

想交流创作体验、自动导演或项目开发，可以扫码加入 QQ 群 **Ai创作交流群（QQ 群号：238609090）**。如果工作台对你有帮助，也欢迎支持持续开发与维护。

| QQ 交流群 | 支持项目（支付宝） |
| --- | --- |
| <img src="./images/群2.png" alt="QQ 群二维码" width="240" /> | <img src="./images/c838dd8eb412d6fde536b2a43f53e95.jpg" alt="支付宝支持二维码" width="240" /> |

### 在 Codex 中创作：Ani Book Skill

希望直接在 Codex 的本地文件工作区推进长篇，可以了解配套的 [Ani Book Skill](https://github.com/ExplosiveCoderflome/ani-book-skill)，通过阶段工件持续规划、写作和审校。本仓库提供可视化工作台，两种入口按你的使用习惯选择。

## License

本项目默认基于 [GNU AGPL-3.0-only](./LICENSE) 授权，附加条款（署名、修改版标识、商标）见 [NOTICE](./NOTICE)。

- 遵守 AGPL-3.0 即可免费使用，包括商用。以网络服务形式提供修改版时，须向用户公开修改后的源码，并保留 NOTICE 要求的署名。
- 无法或不希望遵守上述义务的，可申请商业授权，详见 [COMMERCIAL.md](./COMMERCIAL.md)。
- 新贡献默认按 [CLA.md](./CLA.md) 提交，可随项目按 AGPL-3.0-only 分发，也可纳入维护者另行提供的商业授权。

[贡献与授权说明](./CONTRIBUTING.md)
