<p align="center">
  <img src="./desktop/builder/app-icon-128.png" alt="Biz Novel Studio 图标" width="88" height="88" />
</p>

<h1 align="center">AI 小说创作工作台</h1>
<p align="center"><strong>Biz Novel Studio · 从一句灵感，到一本完整长篇</strong></p>
<p align="center">自动导演 V2 帮你规划全书、逐章写作、追踪伏笔。写到哪一章、采纳哪些改动，都由你决定。</p>
<p align="center"><sub>Open-source AI novel writing assistant for long-form fiction · Windows · macOS · Linux · Self-hosted Web</sub></p>

<p align="center">简体中文 | <a href="README.en.md">English</a></p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><strong>⬇ 下载桌面版</strong></a> ·
  <a href="https://demo.biznovelstudio.com"><strong>▶ 免 Key 在线体验</strong></a> ·
  <a href="https://biznovelstudio.com"><strong>🌐 官网与文档</strong></a> ·
  <a href="#快速开始"><strong>🚀 快速开始</strong></a> ·
  <a href="#源码运行">源码运行</a> ·
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues">问题反馈</a>
</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><img src="https://img.shields.io/github/v/release/ExplosiveCoderflome/AI-Novel-Writing-Assistant?style=flat-square&amp;label=Windows%20%E6%A1%8C%E9%9D%A2%E7%89%88&amp;color=17556b" alt="最新桌面版本" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-17556b?style=flat-square" alt="AGPL-3.0 许可证" /></a>
  <a href="https://linux.do/"><img src="https://img.shields.io/badge/LINUX%20DO-%E7%A4%BE%E5%8C%BA-FDD835?style=flat-square&amp;labelColor=222" alt="LINUX DO 社区" /></a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/26664"><img src="https://trendshift.io/api/badge/repositories/26664" alt="ExplosiveCoderflome/AI-Novel-Writing-Assistant | Trendshift" width="250" height="55" /></a>
</p>

---

[![Biz Novel Studio · 把你的故事，写成一本书。全书规划、逐章写作、伏笔追踪](./images/readme/studio-cover-zh.webp)](#从全书规划到正文写作)

**Biz Novel Studio** 是一款开源 AI 小说写作助手，支持中英文长篇小说、网文连载和短篇创作。你可以从一句话、一次对话或一份已有大纲开书。自动导演 V2 把故事拆成卷和章，按你选的范围逐章写作、审校和保存。

**[在线体验](https://demo.biznovelstudio.com)** 免 API Key，可以阅读和改写示例。副本每日重置，演示不提供 AI 生成或导出。写自己的书，请用 **[桌面版](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)** 或[自部署 Web 版](#源码运行)，接入模型 API 或本地 Ollama。

[快速开始](#快速开始) · [功能一览](#现在已经能做什么) · [手稿保护](#作者始终掌控) · [导演 V2](#导演-v2-怎么工作) · [功能实景](#功能预览) · [Agent 工作流](#从灵感到章节的创作链) · [文档](#文档导航) · [最新更新](#最新更新) · [贡献](#参与项目)

## 从全书规划到正文写作

**全书规划** · 自动导演 V2 把这本书拆成 4 卷，目标是 200 章。右边只选了第 1–3 章，作者可以先试读开篇，把第四章留给自己写。

[![自动导演 V2 主界面，左侧是四卷目录，中间显示规划步骤，右侧规划进度为 7/7，已选第 1–3 章待生成](./images/readme/studio-director-zh.webp)](./images/readme/creation-flow.webp)

**正文写作** · 开启「按阶段确认」后，导演会等你确认再继续。这本书的前三章已写出，第二章有两条质量提醒。你可以点「查看」核对问题，打开[正文编辑器](#正文编辑器)修改。

[![正文写作流程显示生成初稿、审校和保存等步骤，右侧等待作者确认第 1–3 章，并列出第二章的两条质量提醒](./images/readme/studio-writing-zh.webp)](./images/readme/writing-review.png)

<sub>两张实景来自不同的示例作品，点击图片可查看原图。</sub>

### 一条伏笔，什么时候该给读者答案？

在「伏笔」里看它最早埋在哪一章、给过哪些提示、计划什么时候兑现。再打开角色关系图，核对这场戏里谁和谁站在一边。图中的第一条伏笔计划在第 1–3 章兑现，目前仍标为「待兑现」。

| [看伏笔的兑现窗口](./images/readme/foreshadowing.webp) | [看人物关系怎么变化](./images/readme/character-graph.webp) |
| --- | --- |
| ![伏笔管理，按已埋设、已提示、待兑现和已兑现筛选，核对来源章节](./images/readme/foreshadowing.webp) | ![角色关系图，显示主角、同盟、对手和关系变化](./images/readme/character-graph.webp) |

### 临时改主意，前面写好的怎么办？

比如你想让一名配角晚五章出场。先让 **AI 改书助手** 列出受影响的人物档案和后续章纲，再勾选要采纳的修改。只想让后文换个方向，也可以留一条后续写作要求。已经写好的章节需要重写时，先看新旧稿差异再决定是否替换。

[看改书助手实景](./images/readme/character-ai-editor.webp) · [查看完整创作流程](https://biznovelstudio.com/creation-flow) · [查看完稿检查](https://biznovelstudio.com/features/auto-director)

## 快速开始

### 选择创作入口

| 我现在想做什么 | 从哪里开始 | 需要准备什么 |
| --- | --- | --- |
| 先看一部作品怎么组织 | [在线演示](https://demo.biznovelstudio.com) | 浏览器即可。示例副本每天重置，请勿在这里保存正式稿件 |
| 在电脑上写书 | [Windows、macOS、Linux 桌面版](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest) | 接入一个可用文本模型，无需安装开发环境 |
| 用自己的服务器运行 | [Web 源码部署](#源码运行) | Node.js 24、pnpm 10.6.0。默认 SQLite，可选 PostgreSQL |

<details>
<summary><strong>根据系统选择安装包</strong></summary>

### 下载安装

| 选择 | 下载文件 | 适合谁 |
| --- | --- | --- |
| Windows 安装版 | `Biz-Novel-Studio-<版本>-setup-x64.exe` | 长期使用，按安装向导完成安装 |
| Windows 便携版 | `Biz-Novel-Studio-<版本>-portable-x64.exe` | 希望从独立目录直接启动 |
| macOS 安装包 | `Biz-Novel-Studio-<版本>-mac-arm64.dmg` / `mac-x64.dmg` | Apple Silicon（M 系列）选 `arm64`，Intel Mac 选 `x64` |
| Linux 便携包 | `Biz-Novel-Studio-<版本>-linux-x86_64.AppImage` | Linux 桌面用户直接赋权运行 |

[查看 macOS 首次启动、数据目录与备份说明](https://biznovelstudio.com/installation)

</details>

### 用 V2 写出第一段正文

1. **连接一个模型。** 首次启动按向导选择服务商，填写自己的 API Key，或连接本地 Ollama。通过普通文本和结构化输出检测后再开书。无需先配置向量数据库。
2. **给出故事方向。** 首页选「自动导演写长篇」，或者从小说列表选「AI 自动导演开书」。只写你最想读到的那个场面，AI 会给出候选方向。拿不准就先[试写一场戏](#立项前试写一场戏)。
3. **先读第一章。** 选定方向后，在本书导演台把起止章都设为第 1 章。想看规划过程就选「按阶段确认」。写完后核对正文和 [AI 用量](#ai-用量怎么看)，再选下一批。

[安装与准备](./docs/public/installation.md) · [模型配置](https://biznovelstudio.com/model-configuration) · [第一章教程](https://biznovelstudio.com/quickstart) · [启动排查](./docs/public/troubleshooting.md)

### 写一篇完整短篇

从「创作短篇」输入想法，挑选方向和篇幅，确认后生成 **3,000–30,000 字**的独立作品。读到的是一篇连续正文，支持全篇检查、局部改写和导出。选择「发展成长篇」会另建一本书，保留原短篇。[短篇使用指南](https://biznovelstudio.com/features/short-story)

### 模型、数据和交付方式

- **可以用哪些模型？** 支持 DeepSeek 等服务商、OpenAI 兼容接口与本地 Ollama。先测试普通文本和结构化输出，再决定是否按任务分配多个模型。
- **稿件存在哪里？** 桌面版把作品保存在本机数据目录。自部署版使用你配置的数据库。选择云模型时，参与本次生成的文本会发送给相应服务商。
- **需要 Qdrant 吗？** 第一次写作可以关闭 RAG。需要知识库向量检索时，再配置 Qdrant 与 Embedding 模型。
- **能带走哪些内容？** 正文可导出为 TXT，长篇也可分章导出 ZIP。换电脑请另做桌面版完整备份，保留作品资料与设置。
- **开源协议是什么？** [AGPL-3.0-only](./LICENSE)，另见 [NOTICE](./NOTICE)。

## 现在已经能做什么

| 写作任务 | 工作台里可以完成的事 | 对应工具 |
| --- | --- | --- |
| 找选题、定方向 | 从公开榜单研究题材，或通过 AI 对话开书整理主角、冲突、书名和开篇钩子 | [热门题材雷达](./docs/public/modules/market-radar.md) · [小说与开书](./docs/public/modules/novels.md) |
| 已经写好大纲 | 编辑总纲、分卷和章纲，让 AI 提修订建议，采纳后再按大纲开书 | [大纲工作台](https://biznovelstudio.com/features/outline-workbench) |
| 研究参考书 | 拆书分析情节、人物、节奏和写法，回看结论对应的原文 | [拆书工作台](./docs/public/modules/book-analysis.md) |
| 连载长篇 | 分卷规划、安排章节任务，逐章写作和审校，在授权范围内连续推进 | [自动导演 V2](#导演-v2-怎么工作) |
| 核对人物和世界观 | 追踪角色关系、地点、阵营和世界规则。复用角色时可以在本书中单独调整 | [角色库](./docs/public/modules/character-library.md) · [世界样本库](./docs/public/modules/world-sample-library.md) |
| 回查跨章细节 | 对照伏笔的埋设与兑现记录，查关键道具的持有人和知情角色 | [伏笔管理](#伏笔管理) · [AI 改书助手](./docs/wiki/workflows/director-v2-book-edit-agent.md) |
| 保持文风，减少 AI 味 | 保存叙述视角和语气，标出想避开的表达，选择只提醒或允许局部修文 | [写法引擎](./docs/public/modules/style-engine.md) · [反 AI 规则](./docs/public/modules/anti-ai-rules.md) |
| 让资料参与写作 | 把设定和参考资料加入知识库，通过可选的 RAG 检索为章节补充上下文 | [知识库](./docs/public/modules/knowledge-base.md) |
| 讨论下一步 | 在创作中枢讨论情节、整理计划并调用创作工具 | [Creative Hub](./docs/public/modules/creative-hub.md) |
| 给不同任务选模型 | 为规划、写作、审校和拆书分别选择模型和备用模型 | [模型设置](./docs/public/modules/system-settings.md) · [模型路由](./docs/public/modules/model-routing.md) |
| 看进度和消耗 | AI 实况查看当前执行步骤，按书、章节、模型查看调用统计 | [运行记录](./docs/public/modules/task-center.md) · [Token 用量](#ai-用量怎么看) |
| 交付整本书 | 全书完稿检查逐章定位问题，确认交付稿后导出全书 TXT 或分章 ZIP | [完稿与导出](https://biznovelstudio.com/features/novels) |
| 从小说延伸到其他作品 | 用已有章节、角色和场景整理漫画分镜、角色视觉资产和短剧素材 | [漫画](./docs/public/modules/comic-workspace.md) · [短剧](./docs/public/modules/short-drama-workspace.md) |

## 作者始终掌控

**动笔之前**，可以把同一场戏分别写成第一人称和第三人称，选中更合适的写法。试写和正式章节分开，第一章仍由你决定怎么开场。

**改稿的时候**，可以在作品设置里选择「强提示词模式」或「自由创作模式」。切换影响后续新写的章节。需要整章重写时，先比较候选稿和原文。章节定稿并锁定后，系统会阻止整章重写。

**准备交稿时**，全书完稿检查会标出问题所在的段落和原句。你可以保留原文，也可以逐项采纳替换。确认交付稿后如果又动了正文，导出前需要重新确认。

<details>
<summary>手写内容、并发编辑与快照恢复的保护范围</summary>

以下保护措施在 beta 分支提供，桌面版可用范围请查看[对应版本的更新记录](./docs/releases/release-notes.md)。

- 同步前预览将删除或清空的章节，已有正文会特别标出。预览后另一处刚保存了新稿，需要重新核对。
- 生成、同步和恢复会检查手写与锁定状态。恢复旧快照前预览影响并备份，锁定章节会跳过。
- 跨阶段改书可以逐项采纳。有依赖的前置项被取消时，先核对影响再决定。
- 角色对话里的建议可以采纳或忽略。后续章节中的对应引文可供回查。

</details>

## 导演 V2 怎么工作

[模式选择](https://biznovelstudio.com/features/auto-director) · [AI 用量](#ai-用量怎么看) · [暂停与恢复](#遇到暂停或错误)

| 推进方式 | 适合的情况 | 什么时候交还给你 |
| --- | --- | --- |
| **全自动推进** | 已选好故事方向，想一次读完几章 | 自动补齐规划、生成、审校和保存。完成授权范围后停下 |
| **按阶段确认** | 想先看人物和卷纲，再让 AI 继续 | 在需确认的阶段保存结果，等你核对。正文在批次收尾时确认 |

### AI 用量怎么看

在书架或本书顶部打开「AI 用量」，先看全书，再按章节、步骤、厂商或模型查。规划、写作、审校、修文和资料整理都可能调用模型。工作台不附送云模型额度，费用以服务商账单为准。

### Token 缓存与调用优化

总 Tokens 是输入加输出，缓存命中属于输入。基础规则与稳定资料可以复用输入前缀，缓存是否命中取决于厂商。未返回的数据标为未知。用量页只统计已记录的调用。

新任务使用系统默认配置时，单章起始额度为 **200,000 Tokens**。符合条件时系统可自动追加一次。单章额度与整本书的费用是两回事。[计量规则](./docs/wiki/workflows/novel-ai-usage.md) · [额度定义](./shared/types/director/chapterBudget.ts)

### 遇到暂停或错误

普通局部问题默认记成章节提醒，继续往下写。选择「质量优先」后，部分问题会在正文保存后等待你处理。需要重规划、模型不可用或用量保护触发时，先回本书导演台看具体原因，在来源工作台继续或恢复。「运行记录」可用于查状态并打开来源页。

[常见问题](./docs/public/faq.md) · [故障排查](./docs/public/troubleshooting.md) · [查看运行记录](./docs/public/modules/task-center.md)

### 旧版导演模式（V1）兼容说明

新书默认优先使用 V2。V1 保留原有分阶段工作台。已有作品保留自己的版本。结束当前创作后可以切换，已保存的正文与历史保留。切换不会自动开写，也不会恢复另一个版本的任务。短篇走独立流程。

## 功能预览

可以按正在做的事看实景。截图来自不同版本和示例作品，界面细节以安装版本为准。

### 正文编辑器

选中第二段，告诉 AI「保留那几只停在不同时间的钟，删掉后面那个比喻」。想看原来怎么写的，可以翻回旧稿。满意后再锁定这一章。

[![正文编辑器实景，左边查看本章信息，中间编辑正文，右边填写 AI 修改要求或发起专项审查](./images/readme/studio-editor-zh.webp)](./mintlify-docs/images/36-chapter-edit-6b3c6f.png)

### 立项前试写一场戏

同一场戏可以分别试写 300–600 字，换视角、改语气、调节奏。先读出差别，再决定整本书怎么讲。

![开书前的独立试写区，可以比较视角、节奏、篇幅和不同版本](./images/readme/trial-scene.webp)

<details>
<summary><strong>开书与大纲 · 从一句灵感到分卷目录</strong></summary>

### 一句话开书

给出一句想法，从不同方向里选出想读下去的那一版。

![一句话开书](./images/readme/one-sentence-create.webp)

### AI 对话开书

左边聊人物和冲突，右边核对书名、卖点和开篇钩子。

![AI 对话开书](./images/readme/ai-dialogue-opening.webp)

### 大纲工作台

核对总纲、卷章和人物。助手提出的修订可以逐项采纳。

![大纲工作台](./images/readme/outline-workspace.webp)

### 作品信息与全书目标

这里显示全书预计篇幅、分卷、读者和结局方向。

![作品信息与全书目标](./images/readme/director-book-goal.webp)

### 卷纲与节奏段

| 看一卷要讲什么 | 看每组章节的剧情任务 |
| --- | --- |
| ![看一卷要讲什么](./images/readme/volume-outline.webp) | ![看每组章节的剧情任务](./images/readme/chapter-segment.webp) |

### 创作流程图

[查看阶段进度、各步产出和模型调用](./images/readme/creation-flow.webp) · [首页和创作提醒](./images/readme/home.webp)

![自动导演的创作流程图、规划进度和起止章节](./images/readme/creation-flow.webp)

![首页的进度与创作提醒](./images/readme/home.webp)

</details>

<details>
<summary><strong>人物与世界 · 关系、地图、伏笔和改书</strong></summary>

### 角色关系图

[筛选主角关系、高张力关系和当前阶段](./images/readme/character-graph.webp)

### 世界地图与势力图谱

对照地点、路线和势力之间的关系。

![世界地图与势力图谱](./images/readme/world-map.webp)

### 伏笔管理

[逐条查看埋设、提示、待兑现与已兑现的线索](./images/readme/foreshadowing.webp)

### 角色档案与 AI 改书助手

核对角色当前状态和 AI 提议的改动范围。

![角色档案与 AI 改书助手](./images/readme/character-ai-editor.webp)

</details>

<details>
<summary><strong>拆书与写法 · 参考作品、反 AI 规则和模型分工</strong></summary>

### 拆书

从拆书结论返回原文，核对叙事结构和写法。

![拆书结果及原文证据](./images/readme/book-analysis.webp)

### 写法引擎与反 AI 规则

| 希望保留的写法 | 想减少的表达 |
| --- | --- |
| ![写法引擎](./mintlify-docs/images/29-style-engine-87ec73.png) | ![反 AI 规则](./mintlify-docs/images/20-anti-ai-rules-953391.png) |

### 模型路由

把规划、正文、审阅和拆书交给不同的模型。

![模型路由](./mintlify-docs/images/22-model-routes-89a6f9.png)

</details>

## 最新更新

**当前源码版** 重写章节时会保留原稿，等新稿完成后再替换。查看空伏笔账本不再消耗模型额度，拆书时提取的关键人物关系也有了原文依据。

<details>
<summary><strong>2027-01-02 源码版更新详情</strong></summary>

### 2027-01-02

#### 新增

- **AI 主动整理创作偏好**。当你反复改稿、采纳或拒绝改写、选择剧情路线时，AI 会把有多处依据的发现放进「我的记忆」。核对来源章节后，可以纠正理解、只用于本书、长期记住或忽略。抽屉可左右拖动调宽，展开全页会保留输入。
- **从旧试写中学习**。在「我的记忆」里选择作品，先看 AI 将分析的盲选或采纳片段，再决定是否发送。相同原题只算一次，已撤回的改写不会作为依据。
- **核对模型实际使用的设置**。在厂商设置中查看当前使用的主机、鉴权、协议和推理选项，核对缓存与已保存设置的差异，并复制脱敏摘要。新调用记录会标明是否使用备用模型，并提示请求或格式错误。
- **剧情试演可以只换一段**。重新打开最近一次试演，选择分叉后的章节和要替换的段落，核对原文与试写后再确认。其他段落保持原样，可立即撤回，也可重开后在二稿精修中撤回。
- **接着处理上次的专项审查**。同一设备会记住每章最近一次检查结果、未发送的要求和处理进度。可以按类型和状态筛选问题，决定保留原文、稍后处理或重新打开。遇到其他窗口更新记录时，可以先复制本窗口的笔记。
- **用自己书里的一场戏比较两个模型**。在「试读与精修 → 剧情推演」保存前文、问题和路线取舍，核对发送内容与输出上限后再开始。两份试写会打乱顺序，投票后揭晓模型、用量和可选的独立试读意见。以后换了模型，也可以用当时的原题再试。
- **只采纳自己选中的段落**。投票不改原稿。想用其中一版时，可在下一章圈选原文，对照前后内容再确认替换，并可撤回。前文有变化时会提醒重新核对。
- **看看哪些试写最后用进了书里**。按对白、冲突、悬念等任务查看本书的盲选结果、采纳与撤回次数。可更正或撤回投票，补记实际改稿时间和账单，再决定是否调整写作模型。
- **接着写没解决的场景**。在「场景试写与未解难题」里找回标记为「稍后再试」的问题。可以用原题再比一次，或挑出不满意的写法和理由，请一个模型单独写。新稿可按段采纳、撤回，不影响原题成绩。你可以标记已解决，也能随时重新打开。
- **用本书的盲选记录推荐写作模型组合**。在「试写小结」查看哪些任务已有足够的对照样本。确认后，AI 根据匿名统计建议各任务优先试用和对照的模型。可以查看依据，或将组合填入下次同类试写，核对后再发送。
- **用后文解开早先的难题**。在「试读与精修 → 剧情推演」回看标记为「稍后再试」的场景。选一段后文，确认后让 AI 找出相关原句，解释它和早先场景的联系。可以只带入写法建议，改好后再单独试写。
- **让新模型重试历史难题**。接入新写手后，在「场景试写与未解难题」挑选它还没成功写过的原题，每轮最多 5 道。确认请求次数和输出上限后逐题试写，随时可以停止。阅读新稿时可对照已揭晓的旧稿，记录取舍。采纳前不会改动正文。

#### 修复

- **反 AI 检测、修订和章节验收会参考你填写的全部表达**。系统会结合上下文判断，单个词命中不会直接触发改写。英文写法试写、检测和修订使用与生效范围一致的规则，切换语言时保留输入并清除旧结果。
- **生成后自动改写不再重复检测同一份正文**。同一次审查沿用刚确认的问题，避免第二次检测结果不同而漏改。手动预览仍会核对当前原文。
- **反 AI 规则可以彻底清空生成指令和修正建议**。清空生成指令后按规则说明执行。创建后规则标识固定，重名时会提示换用其他标识。英文界面的筛选、类型、严重度和加载提示已补齐。
- 服务重启后，中断的开书、大纲和改书对话可重新发送。多实例部署会定期复查，仍在其他实例生成的回复会继续保留。
- 在多个窗口编辑同一条创作记忆时，旧窗口会保留草稿并提示核对。原样恢复含重复记忆的备份时，各书的屏蔽设置仍然有效。无法确认重复条目对应关系时，会保留现有记忆并暂停恢复。导入结果分别列出偏好和长期雷区的导入、重复与超限数量。
- 生成书名、题材和世界观，以及手动规划、重规划和审校章节时，会按任务使用已分配的模型。修改同一模型的温度或输出上限后，当前页面会同步新设置。
- 重写章节时保留原稿，等新稿生成后再替换。切换章节后，修文对比只在原章节显示。流式生成中断时，页面会结束等待并保留已收到的文字。若没收到完成确认，请先核对已有内容再重试。
- 查看或刷新空伏笔账本时，不再自动调用 AI 或消耗模型额度。修改书约或分卷后，原有的同步流程照常运行。
- 拆书生成角色档案时，关键关系会附上原文依据。即使人物同姓，缺少可核对的引文时也会留空。
- **保存正文或采纳试演时，二稿建议会自动重试同步**。如果另一窗口刚处理了建议，会保留那边的选择。持续冲突时，本次修改不会写入正文，试演中选好的段落会保留，核对后可再次确认替换。
- **二稿采纳会核对其他窗口的最新选择**。换了计划、排除了建议或调整了章序后，旧窗口无法继续写回。保存时会一起记录正文、建议进度和撤回凭据。
- **专项审查只改选中的原文**。遇到重复原句，可以逐处定位再选择。找不到原句时，也可以自己划选。确认片段和修改要求后，先看差异再决定采纳哪些改动。换稿后，旧建议仅供查看。未能确认原稿快照或保存结果时，会提示核对，不会把候选标为已采纳。
- **试读、剧情推演和精修遵循任务模型分配**。这些任务及改稿偏好提炼会使用相应任务的模型设置。临时选来试写的模型只用于本次比较。

</details>

[查看完整更新历史](docs/releases/release-notes.md) · [角色功能开发计划](docs/plans/character-system-upgrade-plan.md) · [查看已发布的桌面安装包](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)

<details>
<summary><strong>历史桌面安装包与标签</strong></summary>

正式桌面版以 GitHub Release 的 **v0.9.15** 发布状态为准，五平台安装包以实际上传为准。`v0.9.14` 标签曾推送但预检中止、无安装包；`v0.9.13` 提供完整五平台安装包，`v0.9.12` 标签曾推送但预检中止、无安装包；`v0.9.11`、`v0.9.10`、`v0.9.9`、`v0.9.8`、`v0.9.7`、`v0.9.6`、`v0.9.5`、`v0.9.4`、`v0.9.3`、`v0.9.2`、`v0.9.1`、`v0.9.0`、`v0.8.14`、`v0.8.13`、`v0.8.12`、`v0.8.11`、`v0.8.10`、`v0.8.9`、`v0.8.8`、`v0.8.7` 和 `v0.8.6` 均提供完整五平台安装包，`v0.8.5` 亦为完整五平台，`v0.8.4` 缺 Windows 包，`v0.8.3` 标签曾推送但打包失败、无安装包，`v0.8.2` 附注标签也不对应可下载版本。功能与致谢见[完整更新历史](docs/releases/release-notes.md)。开发版功能需要在源码环境中验证。

</details>

## 赞助与支持

感谢以下赞助商对本项目的支持：

<p align="center">
  <a href="https://www.blacksmith.sh/"><img src="./assets/sponsors/blacksmith-powered.png" alt="CI powered by Blacksmith" height="72" /></a>
  <a href="https://dartnode.com"><img src="./assets/sponsors/dartnode-powered.png" alt="Powered by DartNode" height="72" /></a>
  <a href="https://www.vultr.com/"><img src="./assets/sponsors/vultr.svg" alt="Powered by Vultr" height="72" /></a>
  <a href="https://cubepath.com"><img src="./assets/sponsors/cubepath.png" alt="Infrastructure sponsored by CubePath" height="56" /></a>
</p>

<p align="center">This project is tested with <a href="https://www.browserstack.com/">BrowserStack</a>. Documentation powered by <a href="https://mintlify.com">Mintlify</a>. Hosting sponsored by <a href="https://www.simafri.com/en/managed-vps/">Simafri</a> (managed VPS).</p>

<!-- Verified on DartNode: DNOS-0F4D2E99 -->

## 从灵感到章节的创作链

自动导演 V2 把全书目标拆成分卷、近期章节和场景任务。每章的写作和审校都能用到本书已经发生的事实。下面是这条 Agent 工作流的三个步骤。

| 阶段 | 使用的资料 | 作者能核对的结果 |
| --- | --- | --- |
| 写之前 | 本章任务、已发生的剧情、角色当前状态、允许披露的秘密，按需检索知识库 | 本章要推进什么，有哪些设定和伏笔要顾及 |
| 写作与审校 | 场景规划、写法规则、原稿和审核建议 | 正文、局部修文和仍需复查的问题 |
| 保存之后 | 保留稿、人物变化、资源归属和线索 | 更新后的章节记录和后续写作可以参考的状态 |

V1 与 V2 各自编排任务并管理恢复位置，共用底层章节生产能力。研究实现可以从 [V2 入口](./server/src/modules/director/index.ts)、[章节生产链](./docs/wiki/workflows/chapter-production-chain.md)、[知识与上下文](./docs/wiki/rag/knowledge-and-context-assembly.md) 和 [Prompt 注册规范](./server/src/prompting/README.md) 读起。

<details>
<summary><strong>展开完整流程图 · 世界、角色、写法和检索如何参与每一章</strong></summary>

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

</details>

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
| V2 的首次创作与模式选择 | [本文快速开始](#快速开始) · [V2 怎么工作](#导演-v2-怎么工作) |
| 短篇生成与后续修改 | [短篇使用路径](#写一篇完整短篇) · [短篇工作流开发说明](./docs/wiki/workflows/creation-studio-short-story.md) |
| Token 缓存优化与消耗统计 | [缓存与调用优化](#token-缓存与调用优化) · [AI 用量读法](#ai-用量怎么看) |
| 旧版 V1 的分阶段创作路径 | [第一本小说实操路径](./docs/public/playbook/first-novel-walkthrough.md) · [自动导演阶段全景](./docs/public/flow/auto-director-pipeline.md) |
| 维护写法、人物和资料 | [写法引擎](./docs/public/modules/style-engine.md) · [角色库](./docs/public/modules/character-library.md) · [知识库](./docs/public/modules/knowledge-base.md) |
| 任务异常与恢复 | [故障排查](./docs/public/troubleshooting.md) · [运行记录](./docs/public/modules/task-center.md) · [V1 按阶段恢复](./docs/public/playbook/recovery-by-phase.md) |
| 原理、模块边界与开发规范 | [开发 Wiki](./docs/wiki/README.md) · [文档目录](./docs/README.md) · [协作规则](./AGENTS.md) |
| 历史更新与后续方向 | [完整更新记录](./docs/releases/release-notes.md) · [当前路线图](./TASK.md) |

[官网与文档](https://biznovelstudio.com) · [面向 Agent 的文档索引](https://biznovelstudio.com/llms.txt) · [快速开始 Markdown](https://biznovelstudio.com/quickstart.md) · [自动导演 Markdown](https://biznovelstudio.com/features/auto-director.md) · [架构文档](https://biznovelstudio.com/developers/architecture) · [GitHub Pages](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/)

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
if (-not (Test-Path -LiteralPath server/.env)) { Copy-Item -LiteralPath server/.env.example -Destination server/.env }
```

```bash
# macOS / Linux
test -e server/.env || cp server/.env.example server/.env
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

<details>
<summary><strong>常用命令 · 测试、构建、桌面开发</strong></summary>

### 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 启动共享包、服务端和 Web 客户端 |
| `pnpm dev:desktop` | 启动桌面开发环境，首次按需准备 Electron 运行时 |
| `pnpm dev:site` | 预览公开介绍与文档站 |
| `pnpm build` | 构建共享包、服务端和 Web 客户端 |
| `pnpm typecheck` | 检查共享包、服务端、客户端和桌面端类型 |
| `pnpm verify:delivery` | 与 PR 使用同一条命令，检查前后端关键契约并自动启动隔离服务验收 |
| `pnpm test:e2e` | 构建后只跑 HTTP 端到端测试，不用手动启动服务或配置模型密钥 |
| `pnpm test` | 运行服务端快速测试 |
| `pnpm test:client` | 运行客户端测试 |
| `pnpm check:docs-manifest` | 检查公开文档清单与阶段说明 |

完整命令以[根目录 package.json](./package.json)为准；测试范围与隔离规则见[后端测试说明](./docs/architecture/testing.md)。

</details>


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

使用远程实例时替换地址和凭据。启动后在「知识库 → 向量设置」配置 Embedding 模型与集合，再导入并索引资料。[知识库使用说明](./docs/public/modules/knowledge-base.md)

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

[AI-Novel-Writing-Assistant](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant) 是 Biz Novel Studio 的源码仓库。桌面版和自部署 Web 版共用 TypeScript 创作服务，桌面端通过 Electron 启动本地工作台。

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

V2 内核位于 `server/src/modules/director/`，业务能力由应用层接入；旧版 V1 保留自己的编排模块。两者共用已保存的小说资产与底层章节能力，任务、恢复和版本归属独立管理。[版本隔离规则](./docs/wiki/workflows/director-version-isolation.md) · [模块边界](./docs/wiki/architecture/module-boundaries.md) · [章节生产链](./docs/wiki/workflows/chapter-production-chain.md)

## 相关项目

### 在 Agent 工具中创作 · Ani Book Skill

想在 Codex、Claude Code 或 Gemini CLI 里管理本地 Markdown 和 YAML 稿件，可以使用独立的 [Ani Book Skill](https://github.com/ExplosiveCoderflome/ani-book-skill)。它支持中英文开书、接手旧稿、追查伏笔和审校。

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

## Star 增长

[![Star History Chart](https://api.star-history.com/svg?repos=ExplosiveCoderflome/AI-Novel-Writing-Assistant&type=Date)](https://star-history.com/#ExplosiveCoderflome/AI-Novel-Writing-Assistant&Date)

## License

本项目默认基于 [GNU AGPL-3.0-only](./LICENSE) 授权，附加条款（署名、修改版标识、商标）见 [NOTICE](./NOTICE)。

- 遵守 AGPL-3.0 即可免费使用，包括商用。以网络服务形式提供修改版时，须向用户公开修改后的源码，并保留 NOTICE 要求的署名。
- 新贡献默认按 [CLA.md](./CLA.md) 提交，随项目按 AGPL-3.0-only 分发。

[贡献与授权说明](./CONTRIBUTING.md)
