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

### 2026-12-28

#### 新增

- 「试读与精修」的二稿精修现在会跨刷新/重启保留未完成的建议批次（含已排除项与采纳状态）以及可撤回的近期修改记录；完成一轮后可一键衔接下一轮，并跳回独立试读对照修改前后的追读感受。
- 打通「独立试读 / 专项审查 → 全书精修 → 深入精修 / AI 创作助手 → 重读对照与语义核验」完整闭环：独立试读发现的下降区间、猜测误解和读者疑问，以及专项审查与全书体检的问题均可一键加入全书精修清单，生成精修计划时自动参考未过期的试读记忆；在全书精修中可携完整上下文进入「深入精修」并按「上一条 / 下一条」跨章连续处理，或把跨章结构问题一键转交 AI 创作助手；无论是通过精修编辑、阅读区行内编辑、常规精修建议采纳还是整章安全重写保存正文，该章未收口问题均自动记为「已修改，待核验」（仅改标题或撤回修改不会误标），可手动确认「已解决 / 仍需修改 / 有意保留」，也可按需点击「AI 语义核验」结合当前正文获取参考结论与原文依据（同一正文版本自动复用缓存，不自动替你关闭问题）；重读正文真实变动章节时自动保留修改前基线并跨设备展示同条件下的追读兴趣、疲劳与原疑问对照。
- 已可阅读章节支持整章安全重写：可由 AI 生成候选或手动粘贴，先看差异与三层影响预览，确认后自动备份并替换，随时撤回；已定稿锁定的章节会在调用模型前直接拦截。
- 「试读与精修」的本书创作共识现在会按资料域展示当前采用情况与缺失说明（创作意图、世界观、叙事状态），并支持按截止章查看；修改全书目标前可先预览已写章节与伏笔可能受到的影响，不会直接改写正文。
- 改写历史章节或采纳二稿建议后，系统会标出需要重算的派生资料（如章节摘要、角色认知等），并在后续读取中提示资料已过期，避免继续使用过时摘要或认知当作最新事实。
- 独立试读会保存逐章阅读记忆：前文改动后下游反馈会标为过期；连续试读遇到缺章会停下并提示，可改用单章独立试读；核验通过的原句可点击跳到章节对应位置，同范围重读可对照兴趣与疲劳变化。
- 本书创作偏好支持按全书 / 角色 / 场景 / 单章分组管理，可随时查看、纠正、添加例外与撤销（不影响已写章节）；确认候选时会展示改前改后样例，并由你选择生效范围。

#### 优化

- Beta 版与开发测试版现在会在侧边栏版本角标、桌面更新面板、版本说明弹窗、启动页以及「设置 → 桌面与维护」诊断卡片中清晰展示渠道与构建编号（例如 `v0.9.11 (beta · 2ee2deb6)`），便于区分不同测试包与反馈问题；正式发布版继续保持简洁的 `vX.Y.Z` 展示。
- 「设置 → 模型路由」现在会预填系统默认路由并支持直接执行能力预检与中英文切换，清晰提示停用厂商、缺失 API Key 或地址等配置问题；留空温度会沿用对应任务的真实默认温度保存，已有默认路由的任务也不再被误计为空白任务。
- 开书助手、改书助手与大纲助手（含大纲初稿、局部卷章与角色评审、提案追问）统一按当前选中模型判断图片视觉能力并按所选模型执行；视觉能力未确认时会给出醒目提醒与仅发文本选项，且英文界面不会回退显示中文提示。
- 章节变化报告现在可展开查看本章脱敏后的模型调用明细与相邻调用差异，并提供打开本章工作台的只读跳转；阶段名称按界面语言展示，继续、重试等操作仍只在来源页执行。
- 章节正文页右侧统一整合为可左右拖动调宽的对照侧栏（「目标边界 / 读者试读 / 精修建议」三态切换），打开试读或精修时最右侧导演台自动让位；支持在正文上方展开跨章读感曲线一键切章、点击原文锚点直接高亮左侧段落，并可将待处理精修建议一键带入「深入精修」。
- 「试读与精修」与工作台交互全面焕新：顶部栏新增无边框无缝「AI 实况」实时进度条（点击仍打开完整日志浮窗），统一全站工作台中间区宽度与全局下拉选择体验，试读、二稿与剧情推演在尚无结果或首次运行期间展示清晰的三栏功能说明，并自动在本地缓存最近试读记录（按视角独立保留，切去正文对照或刷新页面无需重跑）。
- 统一正文工作区、AI 创作助手与作品目录：章节正文支持「阅读 / 精修编辑」原地切换与不丢编辑状态的「沉浸全屏」，切章和离开共享未保存保护；「整章安全重写」已整合进章节精修右侧面板，清晰区分保原文局部打磨与重构整章；侧边助手升级为上下文感知的「AI 创作助手」，按当前章节、选中的正文片段或设定位置提供一键试读、精修（含直达选区精修）、逻辑与设定检查及跨章影响评估；左侧作品目录清晰重组为「全书概览 / 大纲与正文 / 试读与精修 / 故事资料 / 创作工具」五大分组，独立试读、二稿精修、专项审查、创作偏好、剧情推演与拆书学习均可一步直达。
- 开书时，每套方案的可选书名和评分都直接显示在当前书名下一行。点击书名即可切换，查看对应的推荐理由。

#### 修复

- 开书候选阶段（尚未立项，含「都不合适，换一批」）切换模型或温度时，会正确按临时覆盖生效，不再误报“启动配置不可修改”；并发回写冲突也会给出可读的中英文提示。同时修复顶部切换厂商被异步刷新弹回、首次引导新增自定义厂商前后端选中不一致，以及任务抽屉重试模型被顶部切换意外重置等问题。
- 精修问题连续处理时，切换「上一条 / 下一条」前会明确提示将放弃未保存修改；确认后，会回到已保存正文并清空未应用的 AI 候选，避免旧草稿带入下一条问题；英文界面下「加入精修清单」新建的计划摘要不再泄漏硬编码中文；正文侧栏连续处理队列会跳过已收口问题，无原文定位的外部条目不再显示空色块，也可直接确认已解决或有意保留；状态更新失败时会提示错误而不是误报成功。
- 自定义厂商填写的 API 根地址若返回网页或路径错误，会自动再试一次补全 `/v1` 并回填确认地址；保存时不会被慢请求覆盖刚改过的配置。英文界面下各类 `/v1` 重试失败都会显示对应英文提示，不再夹杂中文。
- 二稿未完成批次和撤回备份不再出现在版本历史或可恢复版本里；整批处理完后刷新页面不会继续显示过期建议。部分采纳后再次应用时，只会提交仍待确认的条目。排除建议后立即采纳其余项时，已排除项会按本次选择收口。整章 AI 重写会按下一章开头衔接，若生成期间正文已被改过则拒绝覆盖。
- 修复作者偏好确认时，场景 / 角色或缺少章号的“仅下一章”范围被静默扩大为全书的问题；缺少目标时会明确拒绝，角色 A 的偏好不会串用到角色 B 或无关场景。已撤销的偏好不能再添加例外；二稿精修会按本章场景和出场角色使用对应偏好。
- 修复独立试读中，重复原句跳转可能落到错误段落，以及单章独立试读会暂时藏起该章过期阅读提示的问题。请求范围末尾缺章时也会停下并提示，不再静默只读已有章节。
- 在剧情分支里选定路线后，达到条件时会马上归纳偏好候选；归纳失败仍保留记录，稍后可重试。确认场景偏好时，场景建议取自分支后的下一章。
- 专项审查跨章对比会带入邻近章节上下文，证据不足或未形成结论时不再误标为“已完成”；已完成的专项审查 / 全书体检在章节随后被改动后仍保留原结论，仅标记过期章节；若审查进行中目标章节被改写到全部过期且尚无结论，会如实标为证据不足并提示复查，不再显示为空的“已完成”。
- 修复二稿建议写入时的并发风险：如果作者在提交二稿建议的同时保存并锁定了章节，旧建议不再覆盖作者的新稿，也不会解除锁定；章节已被改动或锁定时会拒绝写入并保留候选。修改写入后，即使后续章节影响分析失败，也会返回可用的撤回凭据。同一章一次采纳多条建议后，可以单独撤回其中较早的一条；若这条与同章后续修改重叠，会提示先撤回相关修改或整批撤回。
- 剧情分支推演暂时改为只读：页面不再提供把试写内容合入正文的操作，直接调用合入接口也会被拒绝，正式章节不会被替换；路线对比和试写预览仍可使用。
- 开书界面暂时隐藏两个尚未接通的实验选项，避免勾选后没有实际效果。
- 修复 Web 端及自部署服务端在问题诊断设置、服务状态与导出的诊断报告中版本号显示不一致的问题：现在与当前应用版本保持一致，并同步展示对应的版本与构建标识，方便排查与核对问题。
- 修复上下文回放在「长度相同但内容已变」时误判为未变化的问题；缺少历史内容指纹时会明确标为未知，而不会假装一致。
- 章节正文在主模型首段输出前失败并改走备用模型后，调用明细会对应到实际完成的那次调用，不再把已经失败的主调用记成完成。
- 修改全书目标前的影响预览现在只比较作品级禁区；即使本书另有世界观禁忌或阶段红线，提交未改动的作品禁区也不会被误报为变更。撤回二稿建议或完成摘要、角色认知等资料重算后，过期提示会随之收口，不再一直显示资料已过期。长篇目标变更预览会给出全部待复核章节的准确数量，列表截断时也会说明。
- 「试读与精修」现在可以按截止章查看本书共识，并在修改全书目标前预览影响。按历史章节与角色对话时，重试评估会继续使用同一截止章，也不会把后来改过的角色身份、阵营或性格提前带进当时的对话。
- 修改全书目标前，可以预览清空结局方向、核心冲突、写法基调或全部作品禁区。刷新较后章节的角色认知时，较早章节尚未重算的过期提示会继续保留。
- 导出全书的 JSON / Markdown 时，流水线错误与载荷中的 API Key、Bearer 令牌等凭据会自动脱敏，避免把密钥写进导出文件。
- 修复收起或展开导演台时左侧「本书目录」会突然撑宽并抖动的问题；正文与对照侧栏、试读多章列表与详情之间均支持左右拖动分隔线、键盘微调、双击复位与本地宽度记忆。
- 修复世界观模板等依赖占位提示的下拉框在未选择时显示空白的问题；切换章节时对照侧栏徽标不再残留上一章分数或待修数量。
- 修复单章试读与连续试读模式不一致时，新结果被本地旧缓存覆盖的问题；调整本书共识截止章时也会保留当前页签，而不会回退到旧页签。
- 在线体验（Demo）下，试读本地缓存与分栏宽度记忆会按访客隔离，避免同一浏览器切换访客后读到前一位访客的记录。
- 英文界面下，把精修建议带入深入精修时不再夹带硬编码中文提示；试读笔记会合并展示已分类的读者观察与可能误解等条目，并去掉重复内容。
- 多个模型请求共用并发名额时，排队等待不再消耗请求超时时间；模型能力探测在排队时也不会误报超时。
- 知识库、写法提取与世界观生成等超时配置在未设置或留空时会正确使用各自默认等待时间，不再被误当成最短超时；环境变量示例也已改为实际生效的拆书超时项。
- 统一正文工作区离开保护现已覆盖助手「独立试读本章 / 打开独立试读」、改书影响复核、目录切章与审核页进入编辑等全部离开路径，确认离开后才会继续跳转；取消离开时不会误关 AI 创作助手抽屉，也不会污染试读页签状态。助手「独立试读本章」会切到该章正文并自动展开对照侧栏的读者试读页签；非沉浸全屏时 Escape 仍可关闭侧边抽屉，沉浸全屏层级也已校正。整章安全重写在「精修与续写 / 整章安全重写」之间切换时会保留候选与撤回入口，撤回不会再误标为「已修改·待核验」。

#### 致谢

- 感谢 @Evanchy88 在 PR #685 中修复限流排队消耗模型请求超时额度的问题，并补充相关回归测试。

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
