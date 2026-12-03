# 共享数据库 SaaS 多用户隔离演进方案

> 2026-12-02 路线补充：首个 Demo 采用公开匿名访客、独立 SQLite，不要求邀请，并关闭 Qdrant；以数据库、活跃实例和任务等容量上限准入，详见[独立库方案](./demo-visitor-sqlite-sandbox-plan.md)。Demo 与普通产品同仓共用核心、分启动入口，验证后 feature → beta → main，线上按固定提交及模板发布。本页保留共享数据库的正式 SaaS 演进方向；RLS、TenantMembership 及全面 tenantId 改造不作为独立库 Demo 的前置条件，后续也不强制切换共享库。

> 当前 Demo 供模已选择浏览器自备 Key、按次授权转发，不保存供应商凭据，不共用部署者 Key。本页后续关于平台供模或持久租户密钥库的讨论仅是共享库产品的可选演进，不是当前 Demo 行为。

## 1. 基线、结论与本轮范围

- 编制日期：2026-12-02。
- 已执行 `git fetch origin --prune` 和 `git fetch origin beta`。
- 代码基线：`origin/beta`，`4ee647312bcb96e95cc2f1cf3cbb9236ce1b89a6`，提交时间 2026-12-02 01:42:14 +0800。
- 分析分支：`codex/saas-demo-plan`，独立工作树，未覆盖原工作区未提交的迁移文件。
- 本轮交付为代码审计和实施方案；未实现登录、多租户或部署，未连接数据库、执行迁移或调用付费模型。

**当前 beta 适合个人或可信共享工作区，不具备把同一实例直接开放给多个独立用户的隔离条件。** 给现有页面加登录，仍会共享小说、资源、设置和后台执行链。若选择共享数据库路线，建议采用“一账号一个个人空间、平台提供默认模型”，先打通小说创作到导出的完整主线，再开放其他模块。首个公开访客 Demo 的独立库路线见页首补充。

本文结论来自静态代码及三项并行专项审计，不是全仓权限审计或运行时安全验收。具体上线容量、认证服务商和部署地区，应在实施第一阶段按实际环境确定。

## 2. 已有能力与实际缺口

下列代码链接均指向本方案所在分支。行号证据以本节基线为准，后续实现应跟随符号核对。

| 范围 | 已有能力 | 多人共用实例的缺口与证据 |
| --- | --- | --- |
| API 入口 | `/api` 统一访问保护，支持 Bearer 和 HttpOnly Cookie | [auth.ts](../../server/src/middleware/auth.ts) 第 21、37 行使用同一个实例令牌，未配置时放行；没有产生用户、空间或成员身份 |
| 数据模型 | PostgreSQL 与 SQLite 两套 schema，已有完整创作模型 | [schema.prisma](../../server/src/prisma/schema.prisma) 与 [schema.sqlite.prisma](../../server/src/prisma/schema.sqlite.prisma) 各 191 个模型，无统一 User/Tenant/Membership；小说等私有资源无租户归属。业务 `ownerId` 通常指资源来源或角色持有者，不能当用户权限 |
| 作品与独立资料 | 小说、世界、人物、大纲和知识库查询、引用、导出链完整 | [NovelCatalogQuery.ts](../../server/src/services/novel/catalog/queries/NovelCatalogQuery.ts) 第 13 行及 [OutlineRepository.ts](../../server/src/modules/planning/outline/infrastructure/OutlineRepository.ts) 第 9、26 行没有账号范围；所有列表、计数、详情、修改、关联和导出均需逐项收口 |
| 建书前数据 | 工作室任务、大纲预览和原稿导入已有保存、确认或重放能力 | [outlineRoutes.ts](../../server/src/modules/planning/outline/http/outlineRoutes.ts) 第 69、74 行回退 `anonymous`；[ManuscriptImportService.ts](../../server/src/modules/novel/manuscript/application/ManuscriptImportService.ts) 第 13 行导入幂等键全库共享；不能依赖建书后的 novelId 补权限 |
| 知识库与 RAG | 分块、索引作业和检索追踪已有 tenantId，向量查询有过滤 | schema 第 3631、3662、3681 行默认 `default`；[rag.ts](../../server/src/routes/rag.ts) 第 16、34 行接收请求 tenantId；[RagIndexService.ts](../../server/src/services/rag/RagIndexService.ts) 第 1016、1074 行全库收集源。错误源内容写入某租户后，检索过滤也无法补救 |
| 知识文档版本 | 同名文档可更新成新版本 | [KnowledgeService.ts](../../server/src/services/knowledge/KnowledgeService.ts) 第 232 行按标题和类型查重，需加入空间；否则两人上传同名文件可能串版本 |
| 模型和设置 | SecretStore、厂商选择、模型路由、运行参数集中管理 | schema 第 1993、2014、2021 行的 APIKey/provider、AppSetting/key、ModelRouteConfig/taskType 为全局范围；普通账号不能沿用整套设置接口权限 |
| 平台凭据与通知 | 启动兼容导入、通知渠道配置和签名回调已存在 | [RagCompatibilityBootstrapService.ts](../../server/src/services/settings/RagCompatibilityBootstrapService.ts) 第 274、302 行可将环境凭据写入数据库；[settingsAutoDirector.ts](../../server/src/routes/settingsAutoDirector.ts) 第 91 行读取通知配置，包含 webhook/callbackToken；相关读、写和公开回调都需独立管控 |
| 后台任务与恢复 | 新旧导演有租约、心跳、检查点和手动恢复状态 | [app.ts](../../server/src/app.ts) 第 353～379、447 行启动同进程后台服务；[ExecutionScope.ts](../../server/src/platform/runtime/execution/ExecutionScope.ts) 第 3 行 ALS 只有 AbortSignal；[tasks.ts](../../server/src/routes/tasks.ts) 第 69～193 行查询与恢复未带用户主体 |
| 实况与日志 | LLM 实况、章节进度、调用元数据和可选请求正文 | [llmLiveRoutes.ts](../../server/src/platform/llm/live/http/llmLiveRoutes.ts) 第 25～38 行仅按可选 taskId/interactionId 过滤全局 broker；[LlmInvocationUsageRecord](../../server/src/prisma/schema.prisma) 第 4585 行没有租户字段；开书前调用也需归属 |
| 费用保护 | 正文内核已有物理请求预算预留、调用事实和幂等记录 | [budget.ts](../../server/src/modules/production/common/budget.ts) 第 42、51 行及 [chapterBudget.ts](../../server/src/app/director/productionKernel/execution/chapterBudget.ts) 第 60 行可复用；这些保护面向章节/任务，不是租户总额度，也未覆盖所有开放收费入口 |
| 文件与图片 | 图片支持本地文件和对象存储，作品可导出 | [ImageGenerationService.ts](../../server/src/services/image/ImageGenerationService.ts) 第 499 行按资源 ID 下载；[novelExport.ts](../../server/src/modules/export/http/novelExport.ts) 第 29、45 行导出需补作品归属；对象路径和 URL 本身不能作为授权 |
| 浏览器状态 | Axios 已带 Cookie，普通聊天有 IndexedDB 历史 | [client.ts](../../client/src/api/client.ts) 第 28 行可复用；[chatStore.ts](../../client/src/store/chatStore.ts) 第 4、54 行使用固定存储键，换账号必须清理或分区 |
| 云部署 | 已支持 PrismaPg，存在 API/Web Dockerfile 和官方 PG 初始化路径 | [Dockerfile.api](../../Dockerfile.api) 第 24～26 行、[Dockerfile.web](../../Dockerfile.web) 第 22～24 行未复制 shared/utils，shared/index.ts 已导出其内容；API 镜像也未包含根目录官方 PG 部署脚本。属于待验证的构建/迁移交付风险，不能把现有镜像当作通过部署验收 |

## 3. Demo 的建议边界

### 部署路线选择

| 路线 | 适用情况 | 本项目判断 |
| --- | --- | --- |
| 共享数据库 + 个人租户 | 希望在共享表内承载正式 SaaS | 本页演进方向，需要完成本文全部开放范围的隔离验收 |
| 每访客独立库，按需独立进程 | 公开访客、并发受限，优先保持当前单用户业务行为 | 首个 Demo 优先路线；Qdrant 关闭，数据库/实例/任务/磁盘分别限额；文件、访问入口和费用有明确边界，详见独立方案 |
| 每访客独立库，共享进程 ALS 切库 | 希望降低每访客内存成本 | 可行，但需改造 delegate/事务、全局配置/缓存、后台调度和事件，不能只切换 Prisma |
| 共享实例只加登录/userId 过滤书架 | 希望最快增加账号页面 | 无法覆盖独立资料、后台、设置和实时输出，不满足隔离条件；个人用户模型仍应落实到统一资源范围 |

独立库方案不等于本仓库已实现隔离，其独立文件、配置、事件和后台边界仍须验收。本文后续只展开共享数据库路线，不要求采用独立库的产品必须再做同一套表级租户化。

### 3.1 首版开放范围

本节为后续共享库账号产品的范围建议，每个账号自动获得一个个人空间；不展示团队、组织、成员管理或空间选择，降低新手负担。当前公开访客 Demo 不需要注册或邀请，按独立方案控制容量。

首版保留一条完整闭环：登录 → 开书/规划 → 小说内人物与世界资料 → 章节生产与保存 → 来源页恢复 → 阅读、编辑与导出 → 本人的运行记录和用量。

- 自动导演先选择一条完成隔离验收的执行路径开放；不能只关前端 V1/V2 选择后保留可绕过的旧路由、旧恢复入口或旧 worker。
- RAG 对完整体验有价值，应作为明确的独立交付项；如果未完成源读取、索引、检索、删除与重建全链隔离，首轮 Demo 应在服务端关闭相关入口和后台作业，不允许继续读取默认租户知识。
- 拆书、原稿修订、独立大纲、创作中枢、通用聊天、图片、漫画、剧本、市场雷达及外部通知逐模块验收后开放。主线实际依赖的能力必须完成隔离，不能通过关闭其页面跳过依赖改造。
- 建立服务端能力清单，控制路由挂载、业务入口及 worker 启动；前端基于同一能力清单展示入口。未开放模块的 API、下载、SSE、回调和后台补偿均不可绕过。

首版暂缓：开放注册、支付订阅、团队协作、资源市场、复杂套餐、多区域、多副本自动扩容。**租户隔离、费用上限、鉴权下载和后台恢复归属不能后置。**

### 3.2 模型供给选择

推荐平台提供有限模型列表和体验额度，用户登录后直接开始写作。管理员管理凭据和默认路由，普通用户只在允许范围内选择写作策略和模型。

首版不开放任意自定义 baseURL、模型探测、代理、S3 endpoint、通知 webhook 或平台密钥修改。隐藏设置页不足以建立边界，必须在后端授权。若以后开放 BYOK，另加租户凭据存储、加密和版本、使用授权以及租户配置缓存；不能通过每个请求改 `process.env` 或全局 factory 配置实现。

托管模式还需审查启动兼容逻辑，避免将平台环境密钥自动复制到可被普通账号操作的 APIKey 记录。平台凭据采用受控 secret 或独立密钥引用；现有 DatabaseSecretStore 的抽象本身不代表已具备加密和租户隔离。关闭通知配置的普通用户读取，并在渠道授权、签名、动作对象归属全链验收前，关闭钉钉/企微等公开动作回调。

## 4. 核心设计

### 4.1 身份与租户

建议最小模型：

| 概念 | 作用 | 首版要求 |
| --- | --- | --- |
| User / 外部身份映射 | 区分真实账号和操作者 | 若使用 OIDC，以 issuer + subject 唯一映射，不能只凭邮箱合并身份；暂停账号可撤销会话 |
| Tenant | 作品、文件、任务及额度的隔离单位 | 每个新账号自动创建一个个人租户；前端称“我的作品”，不暴露架构术语 |
| TenantMembership | 证明用户可以进入空间 | 首版只需个人 owner；跨空间选择必须重新验证成员关系；平台管理员权限独立判断 |
| Session | 浏览器登录状态 | 推荐成熟认证组件或服务验证身份，应用建立可撤销的服务端会话；Cookie 仅放随机会话凭据，保存其哈希、过期时间、撤销状态 |
| AdmissionPolicy | 控制注册/资源创建准入 | 公开入口按速率、容量和预算检查；账号、个人空间、成员关系事务化建立，不要求邀请 |

认证服务商和登录方式在实施前按部署地区及现有身份设施选择，避免先自研密码找回与验证码基础设施。平台内部管理员设置入口也必须有独立角色校验。

请求进入后由服务端得到不可变 `Principal { userId, tenantId, roles, sessionId }`。客户端传来的 tenantId、userId、Header、资源 ID 或 LLM 输出都不是授权证明；需要先验证身份和成员关系。已有 `req.user` 的局部约定需统一，SaaS 模式禁止 `anonymous` 或 `default` 回退。

SaaS 模式缺少认证配置应拒绝启动；请求缺少主体应拒绝访问。桌面/个人部署保留现有实例令牌路径，由显式运行模式区分，不能把 SaaS 失败隐式降级成个人模式。

HTTPS、HttpOnly/Secure/SameSite Cookie、可信反向代理配置，以及写请求的 CSRF 防护/Origin 校验一起交付；CORS 只限制浏览器跨域读取，不代替身份与权限。

### 4.2 数据归属与访问边界

先对全部 191 个模型及全部挂载路由建立归属清单，再按 Demo 开放范围分阶段改造。每项标注“租户私有、平台只读、平台管理、暂未开放”之一，未分类默认不开放。

| 数据类型 | 建议规则 |
| --- | --- |
| 私有根资源 | Novel、独立 OutlineProject、ManuscriptProject、World、BaseCharacter、KnowledgeDocument、拆书项目、创作线程、图片等显式 tenantId；建书前任务也直接归属租户 |
| 小说/项目子资源 | 章节、卷、人物快照、正文版本、修订、提案和引用沿可信父链授权；开放表若需要独立查询/RLS，则显式冗余 tenantId，并由复合约束和事务保证与父资源一致 |
| 横切与后台数据 | WorkflowTask、GenerationJob、DirectorRun/Command/Event/Artifact、SideEffectJob、AgentRun、RAG 作业、用量、payload、诊断、归档等应可独立确定租户，不能仅依赖 nullable novelId 或 JSON 里的用户 ID |
| 公共资源 | 平台预置流派、写法、人物/世界示例明确标记为平台只读；普通用户的新增内容默认私有。需要修改示例时复制进个人空间，禁止任意 tenantId=NULL 即视为公共 |
| 平台配置 | 连接参数、服务凭据、平台默认模型、索引基础设施、保留策略由管理员管理；租户偏好另存 TenantSetting，不能覆写全局 AppSetting |

具体约束：

1. 所有列表、总数、搜索、详情、创建、更新、删除、批量操作、复制、引用、导入、导出和下载均带同一租户边界。只过滤列表不算完成。
2. 读取子项时同时验证 tenant、父 ID、子 ID。跨资源绑定在同一事务验证两端，例如“把某文档绑定到小说”“按大纲开书”“引用人物/世界”。批量混入无权 ID 时整批不写入。
3. 对需要防止交叉父链的关联，保留全局主键，同时加 `(tenantId, id)` 唯一约束及 `(tenantId, parentId)` 复合外键；不能只靠 UI 传正确 ID。
4. 私有资源的名称查重、文档版本匹配、幂等键、任务归档、缓存和业务唯一约束都按租户定义。已有全局 ID 唯一性无需机械改成租户唯一。
5. 应用服务通过模块拥有的 scope-aware repository/能力端口访问私有数据。Prisma 入口可增加缺少范围即拒绝的守卫，但不能用通用扩展自动补 `where` 冒充完整授权；嵌套写、relation include、聚合、raw SQL、事务及跨资源引用需显式审查。
6. 身份权限是确定性安全校验，不交给 LLM 判断；意图、规划和创作决策仍遵循项目的 AI-first 结构化协议。

复合外键需逐关系保留原有删除语义，不能机械沿用 `onDelete: SetNull` 后连 tenantId 一起清空。例如小说删除关联世界后应保留作品及租户，只解绑 worldId；优先采用双引擎均可验证的限制删除加事务内显式解绑。对于原稿 project/source 等多父关联，还要验证 source 确实属于所选 project，单纯“都在本租户”不足以证明关系正确。

建议开放的租户表同时具备 PostgreSQL RLS 兜底，并将其纳入 Demo 上线门槛；应用授权仍然负责资源操作语义。具体覆盖表清单在阶段 0 固化，不以“核心表已开 RLS”代表所有子表和日志安全。

RLS 使用普通非 owner、非 superuser、无 BYPASSRLS 的业务账号；迁移账号分离。租户上下文在**同一个数据库事务和连接**内用事务局部设置建立，读写均包含策略检查，缺上下文默认拒绝。不能在连接池全局 `SET tenant`，也不能持有数据库事务等待漫长模型流；分成短事务后逐次重建身份上下文。表 owner 默认可能绕过 RLS，参见 [PostgreSQL 官方 RLS 文档](https://www.postgresql.org/docs/17/ddl-rowsecurity.html)。SQLite 依靠应用授权及相同归属约束，保持本地版本兼容。

### 4.3 后台任务与恢复

HTTP ALS 只用于进程内传递便利，不能代替持久身份和授权。应在可信创建路径写入任务归属，至少包含 tenantId、发起 actorId、受影响资源和配置引用/版本；恢复时使用保存的归属，不接受客户端覆盖。

```text
会话验证 → 成员/资源授权 → 同事务保存命令与租户归属
  → worker 原子领取/租约 → 验证任务及父资源同属一个租户
  → 重建 TenantScope → 加载获准配置 → 费用预留 → 执行
  → 带租户写产物/用量/事件 → 来源页查询与显式恢复
```

- 新旧导演、单章生产、RAG、图片、拆书、稿件处理、副作用和启动修复中，所有开放链路都要遵循相同规则；没有租户的旧任务保持隔离，不能自动认领给访问者。
- system 仅允许受控启动扫描、到期租约领取和平台维护。扫描全租户后，必须逐任务进入其已验证租户范围；system 不是业务路径缺上下文的默认补救。
- RLS 下的启动引导采用明确边界：调度器只读平台租户目录，再逐租户以普通受 RLS 角色在短事务中领取；或使用独立最小权限领取端口，仅返回 taskId/tenantId/lease 等必要元数据。HTTP 业务角色不能获得跨租户扫描权限，缺上下文时不能靠临时关闭 RLS 领取任务。
- 复用已有租约 CAS、heartbeat、version、checkpoint、原子正文提交和回执机制，将租户加入验证条件。新导演命令、原稿导入等幂等范围需检查租户及请求内容，避免同键读到别人的结果。
- 账号/租户停用、额度不足、租约失效在后续外调与写入前检查，明确保存暂停原因；已经生成的可用内容和费用事实需妥善保存。
- 保持 completion-first 的局部质量债非阻塞；显式 quality-first 的 `pause_for_manual` 和 pending-manual-recovery 只能由用户从来源页恢复。租户/额度问题不得伪装成 replan。
- “运行记录”只提供本人状态、历史和来源页导航；所有继续、恢复、重试、取消、修复等操作留在有创作上下文的来源页。越权查询不能通过恢复候选、归档、错误详情或 sourceRoute 泄漏他人作品。

### 4.4 RAG、事件、缓存和文件

RAG 必须从源头隔离：

1. HTTP、工具和后台消费者统一由主体获取 tenantId；拒绝将请求中任意 tenantId 作为权限依据。
2. 索引、删除、重建、知识文档同名版本匹配、内容哈希、chunk ID 和作业去重都绑定真实租户。全库 source collector 改为该租户可见源；共享模板需要显式只读授权。
3. Qdrant 查询和按 payload 选择的更新/删除强制租户过滤；按 point ID 操作也先验证归属。当前关系库关键词查询、向量后的正文回查与结果拼接同样过滤。Qdrant 多租户能力仍要求每次查询、更新、删除携带范围，见 [官方说明](https://qdrant.tech/documentation/deploy-and-scale/multitenant-search/)。
4. 检索缓存、正文生产准备指纹、重放快照、Prompt 组装缓存至少包含 tenant、资源版本、模型/配置版本及授权范围；不可跨租户仅按相同内容哈希命中私有内容。

LLM 实况和章节事件在初始 snapshot、增量推送、历史回放、重连游标及取消订阅各层强制租户过滤，并校验请求的 taskId/novelId。诊断正文可能包含全文、提示词和秘密，首版保持原始调用 payload 关闭，普通用户只获得自己的必要用量信息，管理员诊断访问另行审计。

文件放在私有 bucket 的 `tenants/<tenantId>/...` 路径，数据库记录同一归属；下载由后端授权代理或授权后签发短时、单对象签名 URL。预览、缩略图、导出、原稿及对象删除适用相同规则。不能公开整个 storage 目录，也不能把永久 URL 或不可猜的文件名作为隔离。

浏览器换号时先中止旧请求和 SSE、清除 QueryClient/内存状态；IndexedDB、localStorage、草稿、LLM 实况缓存、下载缓存按用户与空间分区。并发旧请求返回时还须核对会话代次，防止重新填入前一账号数据。私有接口与文件由浏览器/CDN 按 `private`/`no-store` 策略处理，不能被共享缓存公开。

### 4.5 额度与共享容量

复用已有生产内核的物理请求预算接口，增加租户级 QuotaPolicy、UsageReservation 和 UsageLedger；这些名称表达责任，实际建模可结合现有表，不要求机械新增三套独立服务。

- 真实收费请求前，通过短事务原子检查并预留租户可用额度；唯一键包含租户、逻辑请求/attempt 身份。并发请求不能各自读取同一余额后超扣。
- 真实 usage 以 invocationId 幂等结算；已有预算预留与用量事实做关联。超时且供应商是否收费未知时保留待核对状态，不自动释放后无限重试；只有有“未发出请求”的可靠证据才释放对应预留。
- 覆盖主文本模型、重试/修复、embedding、rerank、图片及其他开放的付费入口。只限制自动导演不能保护通用聊天或模型探测。
- 租户并发、队列积压、上传大小、存储、SSE 连接和 IP/账号请求频率均设上限；全局 provider 并发也保留。调度按租户轮转，避免一个整本生成任务占满共享容量。
- 用户可见额度和租户写作偏好持久化到数据库并在产品中说明；平台成本/并发策略由管理员设置。连接信息和凭据才留在部署配置，不把可调业务参数全部藏进 env。
- 对长篇逐阶段/逐章预留，边界暂停应保留已保存章节并给出来源页继续条件；首次开书即说明体验范围和剩余额度，不能承诺未知额度足以完成任意长度小说。

## 5. 最小部署拓扑与上线准备

```text
浏览器
  └─ HTTPS 同源入口 / Nginx
       ├─ 静态 Web
       └─ /api → 单个 Node API 进程（只启动一套内嵌 worker）
                    ├─ PostgreSQL（应用角色 / 迁移角色分离）
                    ├─ 私有对象存储
                    ├─ Qdrant（仅在 RAG 全链验收后启用）
                    └─ 认证服务及获准的模型供应商
```

首版沿用现有数据库队列和单进程 broker，不为 Demo 引入微服务、Redis 队列或 Kubernetes。这里的“单实例”仅控制多副本竞态和部署复杂度，不能替代同一实例内的租户隔离。

- **镜像与启动**：补齐 shared 构建输入、Prisma 生成产物、迁移脚本、必要资源和可写目录。运行正式构建，生产进程不使用 `pnpm dev`。无状态路由 readiness 应区分进程存活和 DB/配置可用，公开健康响应不暴露连接细节。
- **文件目录**：核对镜像挂载 `/app/storage/generated-images` 与 Web 运行时代码实际解析的 `/app/server/storage/generated-images`；以运行时路径合同统一，并覆盖仍写本地文件的漫画/剧本导出。通用图片切换 S3 不能证明所有文件已持久化。资产响应只返回必要的授权资源标识，避免透出本机 localPath 和供应商原始 sourceUrl。
- **迁移**：已有 [官方 PG 部署脚本](../../scripts/deploy-prisma-postgres.cjs) 处理空库 baseline 和已管理库增量迁移，保持历史 SQL/checksum；不要直接对空库猜测运行裸 `migrate deploy`，也不要在各 API 副本启动时竞争执行部署迁移。使用单独迁移步骤和明确目标库。
- **代理**：正确传递可信 Forwarded 信息，限制 trust proxy 来源；检查 Secure Cookie、SSE 禁缓冲/超时、上传限制和长任务断连行为。数据库、Qdrant 和内部管理端口不对公网开放。
- **出口**：服务端请求模型、图片远程来源和通知渠道时收紧出站目的地及重定向；首版禁止普通账号自选 endpoint。复核 DNS/私网地址和媒体大小限制，防止 SSRF 及任意下载消耗。
- **数据**：使用全新的 Demo 数据库和对象前缀，默认不复制本地真实小说或凭据。公共示例必须为可公开材料；首次登录只初始化本人的必要数据。
- **运维**：秘密通过部署 secret 注入；日志带 tenant/task/request 标识，但不记录 Cookie、token、密钥或全文。设置每日/总费用告警、错误率和队列积压告警；准备 DB 与对象文件备份、保留策略及还原演练。
- **回退**：限制新登录/新任务，保留已保存结果和账本，停止不兼容 worker 后再回滚应用。回滚版本若不理解 tenant 或新契约，不可接回 SaaS 数据库。不得用回滚旧库覆盖多用户新增内容。

**扩容前的额外门槛**：API/worker role 开关；共享授权事件流或已授权数据库快照轮询；RAG 原子领取、lease owner/generation fence 及仅回收过期租约。当前 [RagWorker.ts](../../server/src/services/rag/RagWorker.ts) 第 55、89、105 行会启动时回排 running、再按 ID 领取，不能直接同时启动第二套。旧导演的进程内并发门和所有外调/业务写入的失权栅栏也必须复核。

## 6. 分阶段实施与验收

以下是建议工作包和依赖顺序，不是固定工期承诺。每阶段保持独立分支上的可核查提交，遵循 feature → beta → 集成验收流程；业务未完成闭环前不能宣称可公开部署。

| 阶段 | 交付范围 | 完成证据 |
| --- | --- | --- |
| 0：锁定开放面 | 模型/路由/worker/付费入口归属矩阵；Demo 功能清单；认证/地区/容量选择；镜像与迁移交付检查 | 每个开放入口有数据 owner、授权路径、任务/文件/费用去向；未改造入口后端默认关闭；范围在此固化 |
| 1：身份与空间 | User/Tenant/Membership、会话、主体注入、云端 fail-closed、平台管理员边界 | A/B 账号能登录与退出；会话撤销生效；无身份和停用成员不能进入；本地/桌面运行模式保持明确 |
| 2：数据访问主线 | 小说及所有已开放依赖、归属查询、绑定与批量、RLS、文件下载和导出；两套 schema 同步 | A 不能读/改/关联/导出 B 的资源；相同名字独立保存；父链约束、raw/嵌套/聚合及连接池复用通过；未建书任务可归属 |
| 3：后台与衍生隔离 | Director/Production/Agent/SideEffect tenant envelope；恢复/租约/幂等；RAG（若开放）；SSE 与缓存 | 任务创建后登出、worker 重启、租约过期、同幂等键、跨空间恢复均不串数据；初始和增量流都隔离；手动暂停不会被巡检清除 |
| 4：费用和体验闭环 | 物理调用额度预留结算、租户并发与公平调度、只读运行记录、账号切换清理、能力驱动导航 | 两人并发不会超额或互相阻塞；未知费用可核对、重试不双扣；只能回本人作品来源页操作；同浏览器换号无前人草稿/实况 |
| 5：预发布与 Demo | 镜像、官方 PG 部署、HTTPS、私有文件、备份还原、费用告警、预发布端到端验收 | 在独立预发布环境由两账号完成建书→规划→写章→中断恢复→编辑→导出；关停入口不可绕过；beta 验收通过后再部署 |

阶段 3、4 可在阶段 1 的主体和阶段 2 的归属契约稳定后并行，但上线以完整闭环为准。阶段 0 的只读镜像检查可提前；当前方案不宣称镜像已构建通过。

建议新增能力归属：身份放 `server/src/modules/identity/{domain,application,infrastructure,http}`；可信租户上下文和数据范围基础设施放 `server/src/platform/tenancy`；业务授权与 repository 留在各自模块。通过 `index.ts` 暴露能力，不给现有高密度目录继续平铺同前缀文件，不把跨域业务全部堆进 auth middleware，也不趁本轮重写导演架构。

### 必须执行的定向验证

1. **对象权限矩阵**：A/B 两租户及平台管理员覆盖列表/计数/详情/增删改/引用/下载；跨 tenant、跨父项、混合 ID 批量请求全部拒绝且无部分写入。
2. **隐蔽入口**：同名知识文档、开书前工作室任务、大纲预览、原稿导入幂等、调用历史/正文、图片缩略图、恢复候选、事件初始快照和增量流。
3. **数据库与池化**：PG 普通应用角色真实验证 RLS；事务复用、缺租户、失败回滚后连接再分配均不串范围；worker 从无上下文启动后能经受限引导领取，HTTP 不能跨租户扫描；关联删除仅解绑目标、不清空租户。同步验证 SQLite 应用权限和 schema 兼容。内存 mock/SQLite 测试不能代替 PG RLS 证据。
4. **后台与费用**：任务重放、重启、并发领取、失权写入、租户停用、同幂等键、超时未知扣费、取消后 usage 事实持久化；检查质量债继续和显式手动暂停两条行为。
5. **构建部署**：定向类型检查及受影响模块测试，再执行 API/Web 镜像构建、全新 PG 初始化和已有库增量迁移验证，全部使用可丢弃的隔离环境。

按仓库规则，UI 工作默认由用户做页面交互验收；实现阶段应提供双账号验收清单，不默认运行浏览器、截图或 Playwright。权限矩阵和后端契约不能用人工 UI 验收替代。

## 7. 历史数据与迁移原则

推荐新建 Demo 环境，避免把“产品隔离改造”和“用户本地数据迁入云端”绑成同一上线条件。若确实需要搬迁历史资料：

1. 明确源数据库、文件和目标租户，停写并完成备份，记录具体路径、大小和校验值，验证可还原。
2. 使用独立迁移程序完成“新增归属 → 按可信父链回填 → 检查孤儿/交叉引用 → 增加约束/RLS → 切换读取”，不重写历史 migration。
3. 历史 AppSetting/APIKey 分拆为平台配置和明确的租户偏好；密钥不默认复制给体验账号。历史任务和调用记录不能凭首次访问自动归属用户。
4. 原有 `default` 向量不能直接开放给所有租户；按确定归属从源重建，保留原数据到核验结束。无法归属的记录保持隔离并出报告。
5. 涉及删库、清空、重置、覆盖或旧数据清理时，必须另行取得具体操作授权，并先完成已验证备份。本轮方案不授权任何此类执行。

## 8. 上线判断与来源

满足上述身份、数据、异步、文件/事件/缓存、费用和部署六方面验收后，才适合让互不信任的用户进入共享数据库实例。部分模块尚未改造可以后续开放，但相关服务端入口及后台任务必须封闭。

隔离上下文从服务端已验证身份派生，并贯穿查询、队列、缓存和文件的原则参考 [OWASP 多租户安全指南](https://cheatsheetseries.owasp.org/cheatsheets/Multi_Tenant_Security_Cheat_Sheet.html)。本方案的个人空间、阶段安排及单实例选择，是结合本仓库现状作出的工程建议，尚未实现。

相关项目约束：

- [API 访问令牌边界](../wiki/architecture/access-token-boundary.md)
- [配置项归属与可见性](../wiki/architecture/configuration-conventions.md)
- [自动导演 Runtime 与恢复](../wiki/workflows/auto-director-runtime.md)
- [知识库与上下文组装](../wiki/rag/knowledge-and-context-assembly.md)
- [自动导演执行面隔离计划](./auto-director-execution-plane-isolation-plan.md)

本轮只新增方案和澄清已有鉴权能力边界，不改变用户可用功能；因此跳过 Release Notes 与 README“最新更新”。未来实现阶段按实际用户可见结果更新发布说明，并将已落实的租户运行契约维护到 Wiki。
