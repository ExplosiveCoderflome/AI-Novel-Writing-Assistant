<p align="center">
  <img src="./desktop/builder/app-icon-128.png" alt="Biz Novel Studio 图标" width="88" height="88" />
</p>

<h1 align="center">AI 小说创作工作台</h1>
<p align="center"><strong>Biz Novel Studio · 从一句灵感，到一本完整长篇</strong></p>
<p align="center">自动导演 V2 全程托管规划与写作，作者随时可控：方向你定、范围你授权、改动先预览、手写内容不被偷改。</p>
<p align="center"><sub>Open-source AI novel writing assistant and long-form production studio.</sub></p>

<p align="center">简体中文 | <a href="README.en.md">English</a></p>

<p align="center">
  <a href="https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest"><strong>⬇ 下载桌面版</strong></a> ·
  <a href="https://demo.biznovelstudio.com"><strong>▶ 在线体验</strong></a> ·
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
  <img src="https://img.shields.io/badge/Frontend-React%20%2B%20Vite-61DAFB?style=flat-square" alt="前端 · React + Vite" />
  <img src="https://img.shields.io/badge/AI-LangChain-0EA5E9?style=flat-square" alt="AI · LangChain" />
  <img src="https://img.shields.io/badge/Agent-LangGraph-7C3AED?style=flat-square" alt="Agent · LangGraph" />
  <img src="https://img.shields.io/badge/RAG-Qdrant-E63946?style=flat-square" alt="向量检索 · Qdrant" />
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/26664"><img src="https://trendshift.io/api/badge/repositories/26664" alt="ExplosiveCoderflome/AI-Novel-Writing-Assistant | Trendshift" width="250" height="55" /></a>
</p>

---

你只需要先有一个想法。导演 V2 会把方向、人物、世界和章节接起来，在你授权的范围内持续规划、逐章写作、检查和保存；短篇走独立的完整成稿流程。它面向第一次写小说的人，也为需要维护长期资料、研究 AI 创作流程的作者与开发者提供更细的工具。

**桌面版适合直接开始写作；源码版适合开发和自行部署。** 模型使用你自己的 API 配置，知识库检索可按需启用。

![首页：继续正在创作的作品，查看正文进度并进入导演台](./images/readme/home.webp)

[最新更新](#最新更新) · [能做什么](#现在已经能做什么) · [作者始终掌控](#作者始终掌控) · [导演 V2 怎么工作](#导演-v2-怎么工作) · [快速开始](#快速开始) · [功能预览](#功能预览) · [文档导航](#文档导航) · [参与项目](#参与项目)

## 最新更新

### 2026-12-30

#### 新增

- 「设置 → 模型与厂商」支持按具体模型独立配置「上下文长度」和「最大输出长度」，支持为同一厂商下的非默认模型及不同中转下的同名模型分别保存与单独恢复默认，不会误清其他兼容性配置，也不会自动增加普通章节的 Token 消耗；同时放开原有 16K/32K 固定输入限制，支持 100 万上下文与 128K 输出等高上限模型按需使用。
- 「设置 → 模型路由管理」新增「统一单模型（推荐）」与「按任务精细分配」视图切换，新手可一键为所有新建任务选定单一模型，进阶作者仍可随时展开调整 11 项细粒度任务路由，切换视图不会丢失任何已保存配置；自动导演面板与调用明细现清晰展示本次任务锁定的执行模型、协议与输出上限来源，并在顶部模型选择器明确提示切换仅影响新建任务。
- 「设置 → 模型路由管理」新增「路由方案库」与「一键切换新厂商」：可将当前整套厂商、模型与备用配置保存为命名方案，试用新厂商或切换备用平台后随时一键无损切回；一键切换支持同时指定主力模型（创作/规划/深度审校）与可选轻量模型（摘要/提取/快检/助手）、按指定旧厂商或任务分组批量替换、默认保留各任务原有温度与输出上限，并支持一键切换并保存。

#### 优化

- 「AI 对话开书」全面减负与交互升级：双栏支持左右拖动调宽并按视口自适应锁定滚动；右侧「实时开书方案」在未开口前直接呈现 4 步可点亮开书要素骨架、关联参考拆书与未立项草稿续聊入口；顶部移除冗余的独立参考拆书横条，附件格式与视觉说明改为轻量提示；3 条开篇示例改为默认填入输入框方便微调（同时保留一键直发），并修复侧边栏「小说列表」与「AI 对话开书」双高亮问题。
- 「标题工坊」重做为满宽可拖动双栏一体化工作台：统一采用资产库页头与克制视觉层级，去掉多余的顶层页签和空白占位；左侧专注选择作品/简报/参考标题与风格偏好，右侧未生成时直接展示「标题库」（支持检索、筛选、复制与一键「参考改编」带入左栏），点击生成后自动切到「本次候选」并可随时在候选与标题库间切换，中间支持拖动调节分栏宽度。
- 「设置 → 模型路由管理」重构为「任务模型分配」与「降级链与容错策略」两页签，11 项任务按核心创作、质量审校与后台整理清晰分组，模型选择支持搜索与自定义输入二合一，温度/输出/协议等进阶参数按需展开，并在有未保存改动时提供吸底批量保存条；同步将设置页左侧导航改为常驻布局，并精简「设置 → 自动导演」仅保留当前生效的单章预算、浏览器暂停提醒与问题处理规则。
- 「设置 → 外观与语言」全面改版为实时创作台预览 + 可视化调色盘卡片 + 分段式明暗/密度/字号切换，并在原有墨砚、暖纸、夜航基础上新增「青竹」「灯火」「檀卷」「晴岚」4 套浅深双色主题风格。
- 自动导演开书首页优化垂直视口自适应居中布局，消除内容未满屏时出现的多余纵向滚动条；将「作品创作语言」切换自然收纳进输入卡片底部的「创作偏好」栏，对齐顶部参考入口与编辑卡片视觉层次，并去掉初始空白页上冗余的“请返回第 1 步”提示；「直接给我几个想法」改由 AI 对话开书承接（保留原有 5 角度 AI 灵感生成提示词，支持换一批、点击直接开聊或填入输入框微调，从开书首页点击会带上当前语言与偏好直达并自动出想法）。
- 新手写作主路径聚焦减法：作品工作台与「试读与精修」页现优先呈现创作进度、最新正文摘要、推荐下一步操作，以及「自动导演」与「AI 创作助手」直达入口，同时始终保留恢复提醒与质量警示；进阶拆书、创作偏好与剧情推演默认收起到「更多创作工具」按需展开（支持直达链接自动展开）。
- 模型请求失败提示更精准：现在可明确区分流响应超时、请求总超时、网络连接中断与常见 HTTP 状态异常（401/403/404/408/429/5xx），同时保留余额不足、内容拦截、取消等原始语义错误，避免误报为网络故障。
- 自定义供应商修改接口地址时自动保护已保存的 API Key，并在需要时提示重新核验与更新凭证，降低误发或误覆写风险；同时支持模型代理地址按安全边界校验。
- 鉴权网关支持在反向代理部署下透传 Basic Auth 与 Cookie 凭证，避免访问令牌门禁与代理认证冲突。
- 写法规则详情与摘要现在支持嵌套分组展开与更清晰的可读呈现，在列表详情与编辑面板中同时兼容中英文视图，并要求拆书与简报生成的写法维度提供顶层摘要。
- 原稿导入支持选择 `.md` / `.markdown` 文件并识别 Markdown 章节标题（支持 `#` 标题、单段加粗标题与 CRLF 换行，自动忽略围栏代码块内的伪标题，有章级标题时卷头并入上下文而不生成空壳章），同时原稿整章修订与上下文截取统一按 12,000 个非空白字符上限计算。

#### 修复

- 修复「模型路由管理 → 能力预检」与实际发送请求不一致的问题：预检现与运行期共享同一配置解析，准确展示实际协议、模型最大输出截断、服务商默认上限以及写作/对话与结构化任务各自真正生效的备用模型。
- 修复自动导演在主模型与较小窗口备用模型组合时可能出现跨模型误判超预算的问题：现在按每个可用模型独立核算上下文与输出预算，同时导演与短篇全篇检查都会直接读取你在设置中保存的模型上下文长度。
- 修复作者自定义章末风格（如允许或要求平静收尾与留白）时，写作自检与验收规则仍与默认“每章必留悬念”冲突的问题；现在按已生效章末偏好一致执行，同时继续守住本章必达任务。
- 跨页跳转与旧地址重定向现在会保留查询参数（含 hash）；从自动导演开书、市场雷达、开书助手等入口携带的一次性参考资料参数会被正确消费。手动新建作品会显示并可采用这些参考信息；移除参考或开始创建后会清除这些参数，避免刷新后再次套用。若简介仍是自动带入的参考说明，移除参考时也会一并清空。
- 修复知识库切换相同维度的 Embedding 模型或更换 Qdrant 地址后，重建索引报 `404 Collection doesn't exist` 的问题：现在会按完整的 Qdrant 地址、集合名与向量维度校验并自动创建新集合；切模型后删除或停用旧文档遇到新集合尚未建立时也能幂等完成，外部清空集合后无需重启服务即可在下次重建索引时自动恢复，并防止并发重建索引重复建集合冲突。
- 拆书生成（原文笔记、小节、辅助分析）现在默认按 180 秒流空闲超时等待模型继续输出，慢推理时不再被旧的 90 秒默认提前打断；拆书内 AI 切章同样沿用该空闲超时，但默认受其 120 秒总超时约束。也可按阶段用环境变量单独调整，且空闲超时不会超过该次调用的总超时。
- 修复长篇拆书在原文笔记或阶段归并遇到输出截断时直接失败的问题：现在会自动分段重试（无法继续拆分时降温度重试一次），合并时均衡保留前后两段要点、证据与末尾状态，同时实时同步恢复消耗的用量并避免取消时重复计费。
- 修复创作承接方案在生成时缺少按模式完整性校验或遇到输出异常直接失败的问题：现在会按参考创作/续写模式分别校验必要字段、在允许时精简重试并展示双语提示，且在切换来源或离开页面时自动取消在途请求。
- 修复从拆书提取写法时遇到输出截断、空响应或 JSON 不完整直接失败的问题：现在会自动执行一次低温度精简重试，并在仍失败时返回清晰的中英文可读提示，同时完整保留非截断错误的原始分类与取消语义。

#### 致谢

- 感谢 @Evanchy88 在 PR #731 中修复重定向丢失查询参数与一次性跨页参数未被消费的问题，并补充相关回归测试。
- 感谢 @Evanchy88 在 PR #724 中为拆书生成接入可配置的 180 秒流空闲超时，并补充相关回归测试。
- 感谢 @Evanchy88 提交 PR #725（结构化传输错误精确分类与诊断）、#726（自定义供应商地址变更与 API Key 保护）、#727（反向代理 Basic Auth 与 Cookie 鉴权透传）、#728（嵌套写法规则展开与摘要提示词升级）、#729（创作承接方案按模式校验、精简重试与请求取消）、#730（拆书写法提取输出截断/异常精简重试与双语错误提示）、#732（Markdown 原稿导入分章与 12,000 非空白字符上限）及 #733（拆书笔记输出截断自动分段恢复与提示词精简），并补充相关回归测试。

[查看完整更新历史](docs/releases/release-notes.md) · [角色功能开发计划](docs/plans/character-system-upgrade-plan.md) · [查看已发布的桌面安装包](https://github.com/ExplosiveCoderflome/AI-Novel-Writing-Assistant/releases/latest)

正式桌面版以 GitHub Release 的 **v0.9.11** 发布状态为准，五平台安装包以实际上传为准。`v0.9.10`、`v0.9.9`、`v0.9.8`、`v0.9.7`、`v0.9.6`、`v0.9.5`、`v0.9.4`、`v0.9.3`、`v0.9.2`、`v0.9.1`、`v0.9.0`、`v0.8.14`、`v0.8.13`、`v0.8.12`、`v0.8.11`、`v0.8.10`、`v0.8.9`、`v0.8.8`、`v0.8.7` 和 `v0.8.6` 均提供完整五平台安装包，`v0.8.5` 亦为完整五平台，`v0.8.4` 缺 Windows 包，`v0.8.3` 标签曾推送但打包失败、无安装包，`v0.8.2` 附注标签也不对应可下载版本。功能与致谢见[完整更新历史](docs/releases/release-notes.md)。开发版功能需要在源码环境中验证。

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

## 作者始终掌控

> 以下能力已在 beta 分支上线，将随下一正式版发布。

AI 写得再快，也不能替你做主。这一版把「作者的修改不被偷改、危险操作先说清」做成了硬规则：

- **手写内容有守卫**：生成、同步、恢复都不能悄悄覆盖你手写或锁定的正文；细纲里改的章名保存后不会被旧章名盖回去。
- **删章、清空先预览**：同步前明确列出受影响的章节，含已有正文的会特别标出；没勾选确认，就执行不了。只改规划字段不会误报「清空正文」。
- **并发不丢稿**：你在另一个标签页刚写了正文，旧预览再点执行会被拦下并提示重新预览，最新稿件完好无损。
- **人工锁定 + 快照恢复**：锁定的章节恢复旧快照时自动跳过；恢复前先看影响预览，并自动生成备份快照，随时能退回来。
- **AI 改书先看影响**：用一句话让 AI 改设定、角色或后续章纲时，先给出跨阶段影响预览；取消某个前置修改、只留依赖它的后续修改时，会明确提示依赖缺口并要求你确认，采纳哪些由你勾选。
- **和角色聊聊，后文可追踪**：与角色对话即时回复、不被后台评估卡住；建议可采纳或忽略，后续章节有没有体现、引文在哪，一眼可查；改稿删掉台词后，失效引文不会再假报「已体现」。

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

## 快速开始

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
