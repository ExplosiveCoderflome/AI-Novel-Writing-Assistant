<p align="center">
  <img src="./desktop/builder/app-icon-128.png" alt="Biz Novel Studio 图标" width="88" height="88" />
</p>

<h1 align="center">AI 小说创作工作台</h1>
<p align="center"><strong>Biz Novel Studio · 结局先定下来，再一章一章往那儿写</strong></p>
<p align="center">导演 V2 开书时就把全书目标、卷纲和终局排好，按你授权的范围逐章生产；<br/>埋下的伏笔有兑现期限，你手写的稿子不会被悄悄改掉。</p>
<p align="center"><sub>Open-source AI novel writing assistant and long-form production studio.</sub></p>

<p align="center">简体中文 | <a href="README.en.md">English</a></p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><img src="https://img.shields.io/badge/%E4%B8%8B%E8%BD%BD%E6%A1%8C%E9%9D%A2%E7%89%88-Windows%20%7C%20macOS%20%7C%20Linux-17556b?style=for-the-badge" alt="下载桌面版" /></a>
  <a href="https://demo.biznovelstudio.com"><img src="https://img.shields.io/badge/%E5%9C%A8%E7%BA%BF%E4%BD%93%E9%AA%8C-%E4%B8%8D%E7%94%A8%E5%AE%89%E8%A3%85-2e7d6b?style=for-the-badge" alt="在线体验" /></a>
</p>

<p align="center">
  <a href="https://biznovelstudio.com">官网与文档</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#功能预览">功能预览</a> ·
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/issues">问题反馈</a>
</p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><img src="https://img.shields.io/github/v/release/ExplosiveCoderflome/AI-Novel-Writing-Assistant?style=flat-square&amp;label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC&amp;color=17556b" alt="最新版本" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-17556b?style=flat-square" alt="AGPL-3.0 许可证" /></a>
  <a href="https://linux.do/"><img src="https://img.shields.io/badge/LINUX%20DO-%E7%A4%BE%E5%8C%8C-FDD835?style=flat-square&amp;labelColor=222" alt="LINUX DO 社区" /></a>
</p>
<p align="center">
  <a href="https://trendshift.io/repositories/26664"><img src="https://trendshift.io/api/badge/repositories/26664" alt="ExplosiveCoderflome/AI-Novel-Writing-Assistant | Trendshift" width="250" height="55" /></a>
</p>


桌面版下载打开就能写，不用装 Docker，也不用配运行环境。模型接你自己的 API，稿件和设定都存在本地。第一次写长篇的人可以直接上手，想细调流程的作者也有完整的导演台可用。

![首页：继续正在创作的作品，查看正文进度并进入导演台](./images/readme/home.webp)

## 先看一本书实际规划成什么样

下面是一本真实在导演 V2 里规划完成的书：《傻柱重生：开局拿下娄晓娥》，家庭伦理题材，200 章、每章约 3,000 字、全书约 60 万字。规划不是一句大纲，而是四卷的走向在动笔前就排到了结局：

| 卷 | 走向 |
| --- | --- |
| 卷一 · 开局翻盘 | 拒了秦淮茹，小灶立口碑 |
| 卷二 · 攒牌立身 | 单位口碑与暗摸把柄 |
| 卷三 · 算总账 | 当众抖把柄与全院站队 |
| 卷四 · 过成自己的日子 | 家庭事业双线收束 |

卷一内部又拆成 7 个节奏段，每段有明确的章数范围：重生拒借粮（第 1—5 章）、小灶初闻香（第 6—14 章）、许大茂使绊（第 15—22 章）、翻脸闲话起（第 23—30 章）、索取再反扑（第 31—40 章）、当众露一手（第 41—46 章）、许大茂放话（第 47—50 章）。本次规划 7 个阶段全部完成，之后才开始写第 1—3 章正文。

伏笔同样在规划期就记了账。这本书共登记 5 项承诺，每项都有状态和兑现窗口，例如：

> **开篇拒绝借粮与小灶露一手**（待兑现，窗口：第 1—3 章）——傻柱重生后拒绝秦淮茹借粮借钱并顶住院里闲话，随后在小灶露一手家常菜，让娄晓娥和院里人闻味回头，完成开书第一口爽感。
>
> **第一阶段回报：小灶口碑与娄晓娥主动来往**（待兑现，窗口：第 4—10 章）——傻柱的小灶口碑在院里传开，秦淮茹的索取被连续挡回，娄晓娥从试探转为主动来往，许大茂暗中使绊子被躲开或反将一军，院里人开始掂量他。

写到哪一章、哪条承诺该兑现、兑现的原文证据在哪，工作台里都查得到，不靠模型临场想起来。

## 为什么用这个工作台

### 结局在开书时就定好，不是写到哪算哪

导演 V2 在开书阶段就确定题材、预计章数、全书目标和终局，再往下排卷纲、节奏段和每段必须兑现的剧情点。你授权写哪一段，它就在那一段里连续完成规划、正文、检查和保存，写完停下来等你决定下一段。

![导演 V2 作品信息与全书目标：200 章、4 卷、约 60 万字，规划 7/7 阶段完成](./images/readme/director-book-goal.webp)

### 你的稿子，你说了算

手写和锁定的正文有守卫，生成、同步、恢复都不能悄悄覆盖；删章、清空先列出影响范围，没确认执行不了；两个标签页同时改同一本书会被拦下；恢复快照前自动备份。用一句话让 AI 改设定或后续章纲时，它先给出跨阶段影响预览，采纳哪些由你勾选。

![角色详情与 AI 改书助手：先看影响范围，确认后才生效](./images/readme/character-ai-editor.webp)

### 答应读者的事，记在账上

每条伏笔都有状态、兑现窗口和原文证据；角色关系、世界势力和资源状态随每章写完同步，喂给后续章节。写长篇最怕的不是某一章写得差，而是前面埋的线后面没人接——这里每条线都有人盯着到期时间。

![伏笔管理：状态、兑现窗口与证据来源](./images/readme/foreshadowing.webp)

## 和其他写法的区别

| | AI 聊天框 | 逐章生成工具 | 云端写作平台 | 本工作台 |
| --- | --- | --- | --- | --- |
| 全书规划 | 靠对话记忆 | 章纲级 | 有大纲工具 | 全书目标→卷纲→节奏段→章节任务，终局先行 |
| 长篇一致性 | 几十章后开始忘设定 | 摘要与检索召回 | 平台内资料库 | 伏笔兑现窗口，角色与世界状态逐章同步 |
| 改稿安全 | 复制粘贴自己管 | 候选稿接受或拒绝 | 平台版本管理 | 手写守卫、删除预览、快照恢复、改书影响预览 |
| 数据与费用 | 对话留在平台 | 多为本地 | 稿件在云端，按字数或会员付费 | 本地保存，自带模型，开源免费 |

## 快速开始

1. **下载桌面版**（Windows / macOS / Linux），打开即用；也可以先去[在线体验](https://demo.biznovelstudio.com)看看界面。
2. **接一个模型**：在系统设置里填供应商和 API Key，跑一次连接测试。
3. **说一句话开书**：写下故事想法，选方向和推进范围，导演 V2 开始规划并写出第一段正文。

### 下载安装

普通写作推荐桌面版，无需安装 Node.js、pnpm 或手动启动服务端。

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
| 连续推进的长篇小说 | 小说列表或首页的「AI 自动导演开书」，新书默认导演 V2 |
| 一次读完、有完整结局的短篇 | 小说列表或首页的「创作短篇」，由 AI 整理方向与篇幅 |
| 参考一本作品开新书 | 先完成拆书，再从「照着一本书写」进入开书 |

### 用 V2 写出第一段正文

1. **配置模型。** 在系统设置填写供应商、API Key、API 地址和文本模型，完成连接测试；首次使用先确保一个模型可用。
2. **输入灵感。** 从小说开书入口进入 V2，输入故事想法。没有想法时可先看热门题材，有参考作品时可从完成的拆书进入。
3. **选择方向。** 查看候选方案和标题，选定这本书想写成的样子，再进入本书导演台。
4. **选择推进方式与范围。** 想让 AI 连续推进就选全自动，想核对阶段结果就选按阶段确认；先提交一小段章节，观察正文效果与用量。
5. **查看并继续。** 勾选「跟随生成」观看正文流式输出。范围结束后检查已保存章节，选择下一段；出现暂停时阅读原因，从本书导演台处理。

写法引擎、知识库和高级模型路由可以在跑通第一段正文后逐步配置。[安装与准备](./docs/public/installation.md) · [热门题材雷达](./docs/public/modules/market-radar.md) · [参考作品开书](./docs/public/modules/book-analysis.md)

### 写一篇完整短篇

配置好模型后，打开「创作短篇」，输入想法，让 AI 推荐方向与篇幅；选择方向后开始生成。调整篇幅或创作方向时，先让 AI 重新适配方案，再确认生产。

短篇按内部片段生成，阅读与导出呈现连续正文；成稿后进行全篇检查和至多一次必要修复。你可以直接编辑，也可以提出修改要求，核对 AI 的修改范围后确认。「发展成长篇」会创建新作品，保留原短篇。改写中断时可「继续修改」；需要调整结构时，先「查看调整方案」，核对后「确认并继续」。

### AI 用量怎么看

在 V2 本书顶部或书架打开 **「AI 用量」**，先看全书已记录用量，再按章节、步骤、厂商、模型或状态筛选调用。规划、正文、审阅和修文都可能产生消耗，不能只按最终正文长度判断。

- **总 Tokens = 输入 Tokens + 输出 Tokens。** 缓存命中与未命中属于输入，不要再加一次。
- 缓存统计以厂商返回为准；没有提供的统计显示未知，不能当作零。固定规则与稳定资料更容易复用，正文和章节任务变化时命中率可能不同。
- 用量页覆盖已记录的调用；未记录的旧历史不会被估算补齐。Tokens 是调用计数，实际费用以厂商账单为准。

### 遇到暂停或错误

先查看本书导演台的暂停原因，再从对应工作台处理；需要追溯时打开「运行记录」查看状态和来源。保存的正文与任务进度有独立边界，重复点击生成不能代替恢复。

[常见问题](./docs/public/faq.md) · [故障排查](./docs/public/troubleshooting.md)

模型、用量与写法等进阶配置可在作品创作过程中按需开启；具体操作见[模型设置](./docs/public/modules/system-settings.md)、[模型路由](./docs/public/modules/model-routing.md)与[项目文档站](https://explosivecoderflome.github.io/AI-Novel-Writing-Assistant/)。


## 向 1.0 推进

当前正式版是 v0.9.10。1.0 的标准不是再堆功能，而是把上面三件事做到经得起实测：整书规划主链稳定、暂停后能可靠恢复；作者掌控的规则全部进入正式版；伏笔记账在真实长篇里有公开可查的证据。同时补齐新手从下载到第一段正文的路径、安装与模型配置说明，以及中英文文档。达到标准才发布，不赶日期。

## 功能预览

以下截图以《傻柱重生：开局拿下娄晓娥》为例，展示从开书到全书规划的完整界面。

### 一句话开书

写下你想看的故事，AI 先整理成可选择的整本书方向；也可以照着一本参考小说写，或参考近期热门题材。

![一句话开书：写下故事想法，AI 整理成整本书方向](./images/readme/one-sentence-create.webp)

### AI 对话开书

和 AI 开书向导聊几句，把模糊想法聊成完整开书方案，右侧实时生成书名、核心冲突与开篇钩子，随时一键进入自动导演台。

![AI 对话开书向导：聊天定方向，右侧实时生成开书方案](./images/readme/ai-dialogue-opening.webp)

<details>
<summary><strong>展开：试写、大纲与导演 V2 规划</strong></summary>

### 立项前试写一场戏

正式开书前先试读 300–600 字，感受人称、语气与节奏；独立隔离试写区，不产生正式作品，不满意随时放弃。

![立项前试写：先试一场戏的语气与节奏再决定开书](./images/readme/trial-scene.webp)

### 大纲工作台

总纲、卷与章节、人物都在一处；右侧大纲助手用对话提修订提案，采纳后才写入大纲，版本历史可回溯。

![大纲工作台：总纲、卷章目录与大纲助手对话修订](./images/readme/outline-workspace.webp)

### 作品信息与全书目标

导演 V2 先把题材、流派、预计章数、全书目标与终局定下来，后续规划与写作都围绕这份约定推进。

![导演 V2 作品信息与全书目标：题材、章数与终局约定](./images/readme/director-book-goal.webp)

### 卷纲与节奏段

每一卷有本卷故事、读者期待与节奏段划分；每个节奏段再拆到具体章节和必须兑现的剧情点。

| 卷纲 | 节奏段目标 |
| --- | --- |
| ![卷纲：本卷故事、读者期待与节奏段划分](./images/readme/volume-outline.webp) | ![节奏段目标：剧情方向、必须兑现与所属章节](./images/readme/chapter-segment.webp) |

### 创作流程图

按创作阶段查看全书实时进度、每步产出与真实模型调用记录，点击节点展开详情。

![创作流程图：阶段进度、产出与模型调用记录](./images/readme/creation-flow.webp)

</details>

<details>
<summary><strong>展开：角色、世界与伏笔资料</strong></summary>

### 角色关系图

全书角色与关系一张图看清，可筛选当前角色、高张力关系与动态阶段。

![角色关系图：角色定位、关系连线与动态阶段](./images/readme/character-graph.webp)

### 世界地图与势力图谱

地点、路线与势力关系可视化，拖动或缩放图谱，也可全屏查看。

![世界地图：势力图谱、地点与路线关系](./images/readme/world-map.webp)

### 伏笔管理

伏笔按已埋设、已提示、待兑现、已兑现分状态管理，每条都有兑现窗口与证据来源。

![伏笔：状态筛选、兑现窗口与证据来源](./images/readme/foreshadowing.webp)

### 角色档案与 AI 改书助手

用自然语言调整设定、角色与后续写作要求，AI 先给出影响范围，确认后才落到档案里。

![角色详情与 AI 改书助手：对话调整角色，确认后生效](./images/readme/character-ai-editor.webp)

</details>

<details>
<summary><strong>展开：拆书、写法与模型配置</strong></summary>

### 拆书

把参考作品拆成拆书总览、剧情结构、人物系统、主题表达、文风与技法等结构化结果，每条结论都有原文证据。

![拆书：主题表达等结构化分析结果与原文证据](./images/readme/book-analysis.webp)

### 写法引擎与反 AI 规则

| 写法资产 | 表达规则 |
| --- | --- |
| ![写法引擎：保存叙事风格与规则摘要](./mintlify-docs/images/29-style-engine-87ec73.png) | ![反 AI 规则：减少模板感、保留人物口吻](./mintlify-docs/images/20-anti-ai-rules-953391.png) |

### 模型路由

为不同创作任务选择模型与备用模型，模型使用你自己的 API 配置。

![模型路由管理：为不同创作任务选择模型与备用模型](./mintlify-docs/images/22-model-routes-89a6f9.png)

</details>

## 完整功能一览

| 你想完成的事 | 工作台怎样帮助你 | 了解更多 |
| --- | --- | --- |
| 把一个点子变成一本书的方向 | 自动导演整理题材、卖点、人物目标和候选方向；也可从热门题材或完成的拆书起步 | [小说与开书入口](./docs/public/modules/novels.md) |
| 持续写出后续章节 | 导演 V2 围绕你授权的范围推进近期规划、章节任务、场景、正文、检查与保存 | [V2 怎么工作](#导演-v2-怎么工作) |
| 写一篇完整短篇 | 从想法与方向选择进入 3,000—30,000 字短篇生产，连续阅读、修改和导出；也可另建长篇延展原故事 | [短篇使用路径](#写一篇完整短篇) |
| 维护同一本书的世界与人物 | 保存本书世界、角色、关系和章节状态，查看世界地图与角色关系图，为后续创作提供资料 | [世界样本库](./docs/public/modules/world-sample-library.md) · [角色库](./docs/public/modules/character-library.md) |
| 控制作品的表达方式 | 写法资产与反 AI 规则参与正文生成、检查和局部修文，去 AI 味；检测与自动修正按本书设置生效 | [写法引擎](./docs/public/modules/style-engine.md) · [反 AI 规则](./docs/public/modules/anti-ai-rules.md) |
| 学习参考作品并复用资料 | 拆书分析结构、人物与写法，回溯原文证据；结果可用于知识库、写法资产或参考开书 | [拆书工作台](./docs/public/modules/book-analysis.md) |
| 让长期资料参与写作 | 知识库与 RAG 检索召回相关资料，配合本书世界、角色和写法组装章节上下文 | [知识库](./docs/public/modules/knowledge-base.md) |
| 看懂 AI 在做什么、消耗多少 | AI 实况查看执行过程并在断线后重连；V2 小说用量页查看已记录的调用消耗；运行记录查看进度与来源 | [运行记录](./docs/public/modules/task-center.md) · [用量说明](#ai-用量怎么看) |
| 减少连续创作中的重复消耗 | 稳定资料与动态剧情分开组织，保留可复用的输入前缀，并减少相同条件下的重复审校 | [Token 缓存与调用优化](#token-缓存与调用优化) |
| 让不同任务使用合适的模型 | 在页面配置供应商、连接测试与模型路由，为规划、正文、审阅、拆书分别选择模型 | [模型设置](./docs/public/modules/system-settings.md) · [模型路由](./docs/public/modules/model-routing.md) |
| 把小说延展成其他素材 | 从已有章节、人物与场景整理漫画分镜、角色视觉资产和短剧素材 | [漫画](./docs/public/modules/comic-workspace.md) · [短剧](./docs/public/modules/short-drama-workspace.md) |

创作中枢 **Creative Hub** 也提供对话式的创作引导、规划和工具调用，帮助你找到下一步。漫画与短剧适合在小说主线、角色和章节内容明确之后使用。[了解创作中枢](./docs/public/modules/creative-hub.md)

## 导演 V2 怎么工作

**V2 不等于全自动。** 你先定方向、再授权范围，导演只在范围内推进；范围写完就停下等你选下一段，不会擅自往下写。

| 创作方式 | AI 怎样推进 | 你需要做什么 |
| --- | --- | --- |
| **全自动推进** | 在本次授权范围内补齐所需规划，写正文、检查和保存，普通阶段结果自动继续 | 先选择方向和范围；遇到明确暂停事项时处理，再从本书导演台继续 |
| **按阶段确认（半自动）** | 在需要确认的阶段保存结果，等待你核对后继续；正文在批次收尾确认 | 打开本阶段结果，核对后点击确认；无需逐章手动触发整条链 |

书名旁与导演台顶部会显示当前方式，后续正文批次沿用所选模式。阶段确认在本书导演台完成；「运行记录」负责查看状态和打开来源页，继续、恢复、取消等操作在来源工作台处理。

遇到模型不可用、需要重新规划、用量保护或数据完整性问题时，系统可能暂停。普通局部质量问题默认记录为章节提醒并继续；明确选择「质量优先」策略时，可能在正文保存后等待人工处理。

V2 单章默认上限为 **100,000 Tokens**，累计包含该章的生成、检查、修文与资料整理调用。新章节按输入扣除供应商已报告的缓存命中后加输出计数；历史章节保留原计量方式。这是用量保护上限，与整次创作预算不同。达到上限时可在本书导演台查看原因，并按建议或自定额度继续本章，保留正文、累计用量和恢复位置。

### 旧版导演模式（V1）兼容说明

新书默认使用导演 V2。V1 是旧版分阶段工作台，保留给继续原有小说、或习惯原操作方式的用户：它使用自己的任务、检查点与恢复流程，历史小说保留所属版本。已有小说需要先结束当前创作，再在本书设置切换版本；已保存正文与历史记录会保留，切换只保存选择，不会自动开始生成，也不会恢复另一个版本的旧任务。桌面版和源码部署默认提供 V1/V2 选择；如需暂时关闭 V2，可显式设置 `DIRECTOR_NEXT_ENABLED=false`，此开关只控制 V2 是否可用，不会替已有小说更换导演。短篇使用独立流程，不参与导演版本选择。

## 常见问题

**要花钱吗？** 软件本身开源免费。写作消耗的是你自己配置的模型 API 用量，费用付给模型供应商，工作台不抽成；用量页能看到每章、每一步的消耗记录。

**模型怎么接？** 在系统设置里添加供应商、API Key 和模型名，连接测试通过即可。规划、正文、审阅、拆书可以分别指定不同模型，也能配备用模型；本地模型服务同样可以接。

**稿子存在哪？** 桌面版的数据保存在本地，包括正文、设定和创作资料。导出整本 TXT、Markdown 或 JSON 都在工作台里完成。

**能写多长？** 导演 V2 按整本书规划，上面那本 200 章、约 60 万字的规划就是开书时一次排完的。实际能写多稳，取决于所选模型和你在关键阶段的判断，工作台负责把规划、伏笔和状态一直记清楚。

**已经有稿子了，能接着写吗？** 可以。已有小说能导入后续写，拆书结果也能作为参考开新书；旧版导演模式的项目保留原有流程，不会被强制迁移。

**能写英文吗？** 界面和创作语言都支持英文，作品可以单独选择中文或英文创作。

**写出来的东西能直接发吗？** 正文需要作者自己过目和判断。工作台提供检查、修文和反 AI 规则辅助，但不承诺任何平台的过审或流量结果。

## 最新更新

<details>
<summary>展开 v0.9.10 更新说明</summary>

### 2026-12-25 · v0.9.10

本版重点修复了模型路由与备用配置一致性、旧任务升级恢复、AI 实况用量与重连、手动创建和自动导演开书衔接以及续写规划选区等 32 项问题。

#### 修复

- 模型路由按实际厂商和模型应用协议、思考强度与输出上限，不再跨模型污染，章节补写也不会误用旧路由额度；备用模型支持独立保存协议、格式和思考强度，输出上限可正常清空恢复默认，执行中取消时会直接呈现取消状态；路由读取遇到数据库异常时会明确报错，不再静默回退到默认模型。
- 升级后继续生产此前已经开始、暂停或中断的小说时，不会因备用模型新增设置而误报配置冲突；使用开启思考强度的兼容厂商执行修文等结构化生成时，不再误判配置变化。
- 自定义厂商的鉴权方式在模型目录、连通性测试、正式生成与图片生成间保持一致；知识库可单独保存向量服务的密钥和地址，不覆盖创作模型；快速配置新建同名自定义厂商时自动区分名称并保留原配置，保存探测出的协议后立即生效。
- 删除或停用厂商前会提示先切换包含备用模型在内的所有引用；厂商局部保存或移除不再阻塞刷新模型列表，刷新失败单独提示；手动设置的模型兼容性可一键恢复自动探测。
- AI 实况准确展示实际使用的厂商与模型、完整提示词与思考开关状态，合并统计结构化生成与 JSON 修复的 Token、缓存与思考用量；空流回退和语义重试独立建卡，不再重复计入两张卡片；断线重连后自动清理服务端已失效的活动会话，详情页缓存指标不再重复渲染。
- 手动创建和自动导演 V2 的原创与续写开书都会完整保存所选目标平台（含 AI 推荐与续写重试补齐），取消开书后不再错误创建残留作品；手动创建待确认任务不会阻止后续修改目标平台。
- 自动导演确认开书时会保留已采用的参考或续写方案和本书问题处理规则；作者主动清除参考作品时，旧参考来源和承接方案也会一并清空，不会再次生效。
- 创建时的资源推荐沿用当前选择的模型；续写来源与作者勾选的拆书小节（含文风与技法）严格进入导演 V2 的故事、世界、人物和卷章规划，读取异常时不再静默退回原文；AI 自由度与项目模式同步参与规划，续写来源或资源失效时会给出明确的中英文原因和处理提示。

#### 致谢

- 郑重感谢 @juhuakaipingagier 持续参与测试与反馈，继上个版本后再次提交 32 条问题报告（#597–#604、#608–#617、#622–#626、#632–#637、#643–#645），帮助定位并修复了本版涉及的模型路由、厂商配置、AI 实况及开书续写等问题。

[查看完整更新历史](docs/releases/release-notes.md) · [角色功能开发计划](docs/plans/character-system-upgrade-plan.md) · [查看已发布的桌面安装包](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)

正式桌面版以 GitHub Release 的 **v0.9.10** 发布状态为准，五平台安装包以实际上传为准。`v0.9.9`、`v0.9.8`、`v0.9.7`、`v0.9.6`、`v0.9.5`、`v0.9.4`、`v0.9.3`、`v0.9.2`、`v0.9.1`、`v0.9.0`、`v0.8.14`、`v0.8.13`、`v0.8.12`、`v0.8.11`、`v0.8.10`、`v0.8.9`、`v0.8.8`、`v0.8.7` 和 `v0.8.6` 均提供完整五平台安装包，`v0.8.5` 亦为完整五平台，`v0.8.4` 缺 Windows 包，`v0.8.3` 标签曾推送但打包失败、无安装包，`v0.8.2` 附注标签也不对应可下载版本。功能与致谢见[完整更新历史](docs/releases/release-notes.md)。开发版功能需要在源码环境中验证。

</details>

## 赞助与支持

感谢以下赞助商对本项目的支持：

<p align="center">
  <a href="https://www.blacksmith.sh/"><img src="./assets/sponsors/blacksmith-powered.png" alt="CI powered by Blacksmith" height="72" /></a>
  <a href="https://dartnode.com"><img src="./assets/sponsors/dartnode-powered.png" alt="Powered by DartNode" height="72" /></a>
  <a href="https://www.vultr.com/"><img src="./assets/sponsors/vultr.svg" alt="Powered by Vultr" height="72" /></a>
</p>

<p align="center">This project is tested with <a href="https://www.browserstack.com/">BrowserStack</a>. Documentation powered by <a href="https://mintlify.com">Mintlify</a>. Hosting sponsored by <a href="https://www.simafri.com/en/managed-vps/">Simafri</a> (managed VPS).</p>

<!-- Verified on DartNode: DNOS-0F4D2E99 -->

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

导演 V2 编排这条链（旧版 V1 使用自己的编排），已保存的小说资料可以复用。章节检查与修文按本次质量策略执行，暂停与恢复方式见[使用说明](#遇到暂停或错误)。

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
| `pnpm verify:delivery` | 与 PR 使用同一条命令，检查前后端关键契约并自动启动隔离服务验收 |
| `pnpm test:e2e` | 构建后只跑 HTTP 端到端测试，不用手动启动服务或配置模型密钥 |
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

- [Ani Book Skill](https://github.com/ExplosiveCoderflome/ani-book-skill)：面向中英文长篇的通用 Agent Skill（Codex、Claude Code、Gemini CLI 等均可装）。如果你习惯在编程工具里工作，可以把开书、接手旧稿、拆书、规划、正文与修订交给助手按 Skill 流程推进，按原文追踪伏笔、检查连续性，原稿保持不变；产物保存在本地 Markdown / YAML 文件中，可直接阅读、编辑和备份。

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

### 在 Agent 工具中创作：Ani Book Skill

希望直接在 Codex、Claude Code 等工具的本地文件工作区推进长篇（中英文均可，也能接手写到一半的旧稿），可以了解配套的 [Ani Book Skill](https://github.com/ExplosiveCoderflome/ani-book-skill)，通过阶段工件持续规划、写作和审校。本仓库提供可视化工作台，两种入口按你的使用习惯选择。

## Star 增长

[![Star History Chart](https://api.star-history.com/svg?repos=ExplosiveCoderflome/AI-Novel-Writing-Assistant&type=Date)](https://star-history.com/#ExplosiveCoderflome/AI-Novel-Writing-Assistant&Date)

## License

本项目默认基于 [GNU AGPL-3.0-only](./LICENSE) 授权，附加条款（署名、修改版标识、商标）见 [NOTICE](./NOTICE)。

- 遵守 AGPL-3.0 即可免费使用，包括商用。以网络服务形式提供修改版时，须向用户公开修改后的源码，并保留 NOTICE 要求的署名。
- 新贡献默认按 [CLA.md](./CLA.md) 提交，随项目按 AGPL-3.0-only 分发。

[贡献与授权说明](./CONTRIBUTING.md)
