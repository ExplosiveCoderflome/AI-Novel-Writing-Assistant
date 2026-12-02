# 首个线上 Demo：访客独立 SQLite 沙盒

## 1. 判断与适用范围

日期：2026-12-02。基于 `origin/beta` 的 `4ee647312bcb96e95cc2f1cf3cbb9236ce1b89a6` 静态审计，作为[共享数据库 SaaS 演进方案](./saas-demo-multi-user-plan.md)的首版替代路线。本页为建议，尚未实现或运行验证。

**访客独立 SQLite 可行，更适合小规模、短期保留、无团队协作的首个 Demo。** 以数据库为单位隔离，可以避免为现有 191 个业务模型全面补 tenantId 及查询谓词，保留单用户数据模型。正式 SaaS 也可以继续采用独立数据库，不要求未来必须迁到共享库；长期保留、备份、统一升级、跨节点调度和成本需要另行设计。

需要修正三个预期：

- 物理库隔离降低同库查询遗漏的风险，但**选错库、全局内存、文件、向量索引和事件通道仍会造成混用**，不能声称“物理分开就绝不串数据”。
- ALS 是进程内上下文工具，Prisma 代理只是数据入口；当前仓库还需处理启动扫描、后台任务、配置缓存和实况订阅，不能承诺只改一个代理、所有业务零改。
- 浏览器持有访客凭据意味着匿名沙盒访问权，不等于账户体系。清 Cookie/缓存、换浏览器或过期可能失去入口，需要在体验页清楚说明保留期限，并提供导出。

## 2. 两种实现及建议

| 方式 | 主要改动 | 收益与代价 |
| --- | --- | --- |
| 单 Node 进程 + 每访客 SQLite + ALS | 动态 DB facade、后台逐库调度、全局缓存与事件分区、文件范围 | 业务 CRUD 大多可复用，内存较省；切库和进程状态边界需专项验证 |
| 网关 + 每活跃访客独立 Node 子进程 + 独立 SQLite | 访客控制面、子进程管理、按会话代理全部 API、独立目录或受限容器、入口权限与成本控制 | 现有 Prisma/服务单例/定时 worker 保持一访客一套，业务变化较小；冷启动和内存更高，需并发硬上限 |

**若首要目标是尽快给少量受邀访客演示，并尽量保留开源核心行为，优先第二种。** 每位访客按需启动完整 API 和内嵌 worker，网关验证访客凭据后选择固定实例；进程在一段时间内复用，不为每条请求创建新进程。子进程只监听私有/loopback 地址，不能绕过网关直接访问。

若内存预算要求多个访客共享进程，则采用第一种，但必须完成下面的 ALS、配置、事件和后台专项。不能以“用了独立库”跳过这些工作。

两种方式都属于应用隔离；同一操作系统用户下的子进程不是文件访问的强安全沙箱。需要保护宿主机和抵御文件系统访问风险时，采用独立挂载/受限容器、最小权限和出口限制。容量上限以实际内存、CPU、文件描述符和模型并发测试确定，不预设一台服务器能支持多少人。

## 3. 访客控制面与请求流程

控制面使用一个独立、显式访问的小型注册库，不经访客 Prisma 代理选库。至少维护：

- 访客随机 ID、tokenHash、创建时间、最近访问/工作时间、过期时间和 revoked 状态。
- 沙盒状态 `provisioning / ready / draining / expired / failed`、模板版本、服务端生成的库/文件目录。
- 活跃请求、在途任务及实例/客户端租约；费用预留、实际使用和全局额度。

```text
显式创建体验会话（邀请/速率/容量检查）
  → 服务端生成随机访问凭据与 visitorId
  → 幂等创建目录，复制静态模板并校验
  → 标记 ready，浏览器获得会话
  → 每次 API / 图片 / 下载 / SSE 验证 tokenHash、状态与期限
  → 按服务端映射进入该访客子进程，或建立其 ALS 范围
  → 在该范围内读写独立库和文件
```

token 是高熵随机 bearer secret，建议使用 32 字节安全随机值；visitorId 是内部标识，**不能仅凭 visitorId、数据库名、URL 或 Header 任意选择他人的库**。控制库保存摘要，凭据不出现在 URL、日志、分析事件和错误信息中。目录由服务端生成并限制在固定沙盒根目录，拒绝客户端路径和 SQLite ATTACH 等可逃逸访问。

首次创建应有明确 bootstrap 入口和幂等/互斥保护，避免多标签页为同一会话反复建库。缺失、过期或失效凭据返回明确状态，不能每个失败 API 请求都偷偷创建新库。

沙盒创建本身就消耗资源，须限制邀请使用、创建频率、总沙盒数、活跃实例数和磁盘容量。费用在控制面累计，不能靠换 token/清浏览器缓存反复重置体验额度。

## 4. token 放浏览器的方式

**推荐 HttpOnly + Secure + SameSite Cookie。** 对用户仍是自动记住体验空间，但页面脚本读不到凭据；配合同源 HTTPS、可信代理及写请求 CSRF/Origin 防护。现有 Axios 已带 Cookie，原生 EventSource 也使用 `withCredentials`，图片和下载可共用会话。

如果坚持 localStorage 存 bearer token，技术上可实现，但需接受脚本可读取它的边界，并补齐 Axios、Fetch 流、SSE、图片和下载的认证传递。原生 EventSource 不能像 Fetch 那样任意附加 Authorization Header，不应把 token 拼入查询字符串；可用 Fetch 流读取或由 bearer 换取可撤销 HttpOnly 会话。sessionStorage 同样可被页面脚本读取，只是保留时间不同。[OWASP 的浏览器存储建议](https://cheatsheetseries.owasp.org/cheatsheets/HTML5_Security_Cheat_Sheet.html)明确区分这些边界。

这里的访客 token 与模型供应商 API Key 是两回事。平台模型 Key 留在服务端受控配置，模板不含真实密钥；即使不同访客库物理隔离，仍不能允许其将平台 Key 配合任意 baseURL 发往外部地址。若以后提供用户自己的 Key，需单独设计凭据管理，不因数据库独立而把平台秘密下发前端。

更换访客会话时，中止旧请求和 SSE、清除查询/实况内存，按访客分区 IndexedDB 与草稿，防止旧请求迟到后写回新界面。现有普通聊天和 `llm-live:global` 等浏览器缓存不会随后端切库自动隔离。

## 5. 当前代码必须处理的边界

| 代码事实 | 单进程 ALS 路线要求 | 独立子进程路线要求 |
| --- | --- | --- |
| [db/prisma.ts](../../server/src/db/prisma.ts) 第 29、47 行导入时固定 URL/adapter/client | Demo 模式导入稳定 facade，按受信范围定位客户端；本地模式保留原 client，缺访客范围拒绝 | 子进程启动前配置独立绝对 DATABASE_URL，不在共享进程内轮换 env |
| [InvocationPayloadStore.ts](../../server/src/platform/llm/usage/infrastructure/InvocationPayloadStore.ts) 第 84 行及 [director/services.ts](../../server/src/app/director/services.ts) 第 14、29 行提前持有 delegate | 不能只 Proxy 顶层 get；稳定 delegate/method facade 在操作调用时选库，避免捕获第一位访客的真实 delegate | 每进程只有一个访客，保留现有 delegate 绑定 |
| [ledgers.ts](../../server/src/app/director/workspace/ledgers.ts) 第 21 行数组事务，多个 repository 用交互事务 | 保留原生 PrismaPromise、method receiver 和同 client 的事务；跨库 Promise 拒绝混入 | 延用原生单 client 事务，仍测试运行路径 |
| [app.ts](../../server/src/app.ts) 第 352、424、447 行启动、加载配置并起全套后台服务 | 启动流程与每库初始化分开；注册库逐库调度，不能给进程默认绑一个访客 | 每访客进程初始化自己的库、缓存和 worker；网关控制进程数量 |
| [factory.ts](../../server/src/llm/factory.ts) 第 96 行按 provider 缓存密钥；[RagRuntimeSettingsService.ts](../../server/src/services/settings/RagRuntimeSettingsService.ts) 第 109 行修改全局 ragConfig；InvocationPayloadStore 第 15 行缓存历史设置 | 平台设置固定只读；个性化项按访客取值/缓存，不能轮换修改进程全局配置 | 内存自然按进程分开；仍关闭平台设置变更、任意 endpoint 和秘密读取 |
| [LlmLiveBroker.ts](../../server/src/platform/llm/live/LlmLiveBroker.ts) 全局 sessions/listeners；[ChapterGenerationFeed.ts](../../server/src/services/novel/production/observation/ChapterGenerationFeed.ts) 按 novelId 分发；[ManuscriptTasks.ts](../../server/src/modules/novel/manuscript/application/ManuscriptTasks.ts) 按 taskId 管取消 | 分区键包含 visitorId，初始快照、增量、取消和清理均分区；客户端不能只凭 ID 跨访客订阅 | 全部 API/流固定代理到该访客进程；禁止网关层跨进程聚合未授权实况 |
| [appPaths.ts](../../server/src/runtime/appPaths.ts) 第 61 行 Web 图片根默认是 serverRoot 下共享目录 | 增加受信范围内的文件路径解析，所有导入/图片/导出适配此规则 | 独立工作目录本身不足以改变绝对 serverRoot；需沙盒挂载/文件路径适配，或关闭该类入口 |
| RAG 使用外部 Qdrant，默认 tenantId=default | 使用真实访客范围强制隔离索引/查询/删除及缓存，不能只切 SQLite | 使用每访客 collection/受限向量访问层，或首版关闭 RAG；独立进程不会自动隔离共享 Qdrant |

模板复制会保留所有种子 ID。因此 novelId/taskId 即使在各库内合法，也可能在不同库重复；共享进程内缓存、文件名和事件不能以“随机 ID 大概不会重复”作为隔离。

### ALS 与代理的专项约束

- HTTP、worker、显式唤醒、定时器、事件回调与重启恢复都必须从受信 registry/envelope 重建范围。ALS 不是跨进程/跨重启的身份载体；事件 emitter 的回调也不能盲目假设仍处于订阅者范围。
- 普通服务依赖可以持有稳定 facade；不能在构造时缓存具体访客的真实 client/delegate。对 `$queryRaw`、`$executeRaw`、`$transaction` 等同样检查范围。
- 不把每个代理方法写成通用 `async` 包装。Prisma 的查询返回惰性 PrismaPromise，数组事务依赖其特性；提前转换成普通 Promise 会破坏事务语义，见 [Prisma 官方说明](https://www.prisma.io/docs/orm/v7/reference/prisma-client-reference#prismapromise-behavior)。
- 在操作调用时绑定访客 client，并保证惰性执行前后范围一致；交互事务回调只使用传入的 tx。数组事务检查所有查询来自同一访客/client，不允许在 A 范围创建查询后交给 B 的事务执行。
- 保留现有执行取消扩展 `assertExecutionActive` 和生产租约/预算保护。`$disconnect` 由池管理器在无在途工作的状态执行，不暴露为普通请求任意可调用的路由。

## 6. 模板、版本与资源回收

模板从独立构建过程生成，只包含当前 schema、已应用迁移记录和允许公开的静态种子。不从开发库、真实用户库或正在执行任务的实例直接复制；不包含 APIKey、通知 token、任务/租约、调用正文、个人作品或指向宿主机的文件路径。

模板发布前校验完整性、外键、秘密缺失及任务队列为空，并完成 WAL checkpoint、关闭连接后作为不可变文件发布。复制到访客临时目录并校验成功后原子标记 ready；并发请求复用同一个 provisioning 结果。运行中的库要导出一致快照时，使用 SQLite backup 等受支持方式，不能只复制活跃 `.db`；WAL 属于持久状态，详见 [SQLite Backup API](https://www.sqlite.org/backup.html) 和 [WAL 文档](https://www.sqlite.org/wal.html)。

记录模板版本和应用构建版本。短期 Demo 优先固定一个兼容版本运行；发布新版本时，新访客使用新模板，老沙盒继续使用兼容版本，或在停写、备份及验证后逐库迁移。不能让新代码直接打开所有旧模板库并假定兼容，也不能在一个进程里同时使用不兼容的 Prisma schema。

空闲回收与数据到期是不同操作：

- **回收 client/子进程**：释放内存与文件句柄，数据库及文件保留。按请求和任务引用计数，只有无事务、无在途模型调用、无持久化待执行/待核对工作且流已关闭或显式结束时才回收。不能以“浏览器断开”认定导演任务结束。
- **工作中的沙盒**：控制面更新工作活跃状态，按已有质量策略保存章节边界；显式手动暂停不得因巡检、实例重启或重新访问自动继续。实例休眠与任务恢复采用既有明确恢复规则。
- **到期清理**：先标记 draining、阻止新请求/任务，再结束并核对在途工作，关闭 client/进程和订阅，核对保存内容与费用。按授权范围完成可验证备份后，再清理该访客 DB、WAL/SHM、文件、向量和缓存并作失效记录。任务仍运行或远端收费结果未知时不得直接删除。

“每晚删除过期库”应落成上述状态机及可审查清单。仓库规则要求任何实际删除前有具体操作授权和已验证备份；本页只提出策略，不授权或执行清理。所有文件删除须核对解析后的绝对路径位于沙盒根目录，不跟随不受信链接，也不删模板或控制库。

每访客通常对应一个缓存的 PrismaClient/SQLite adapter；实际连接、临时连接、WAL 句柄与内存占用以适配器和测试为准，不能简单承诺“一访客只占一个连接”。SQLite 文件放本机持久盘，避免多台机器通过网络文件系统共享同一 WAL 数据库；水平扩容需 visitor→node 路由和迁移策略。

## 7. 最小工作包与验收

| 阶段 | 必做工作 | 验收证据 |
| --- | --- | --- |
| A：入口与供给 | 选定子进程/ALS；访客 registry、凭据、创建互斥、静态模板、能力白名单；镜像和路径交付 | 两访客并发创建独立库，失败不返回 ready，不复制秘密；任意 visitorId/路径不能越权选库 |
| B：执行隔离 | 子进程管理及同源代理，或双层 Prisma facade 与事务专项；文件和内存/向量范围 | A/B 使用刻意相同的资源 ID，CRUD、导出、事件、取消互不影响；数组及交互事务正确，缺范围不回退默认库 |
| C：后台与费用 | 访客 envelope/逐库调度或独立进程 worker；任务生命周期、恢复和控制面额度 | 浏览器断开、实例冷启动、重启、同 taskId、暂停/继续不串库；费用不因换 token 重置，超时与重放不双扣 |
| D：资源与交付 | client/进程回收、TTL 状态机、备份路径与还原、模板版本固定、告警和并发硬上限 | 工作中不回收，过期不误删；恢复同一库保留结果；真实资源占用与冷启动有测量；单用户/桌面路径定向回归 |

单进程路线额外验证：提前持有 delegate、跨 `await` 并发、Promise 延迟消费、混库数组事务、raw SQL、事件 callback 上下文，以及 A 保存设置后 B 的模型/密钥/RAG 行为不变。

子进程路线额外验证：网关所有 API、SSE、文件下载都绑定同一访客；子进程端口对公网不可达；错误 visitor→port 映射被拒绝；进程退出后端口/实例代次失效，旧请求不能落到复用端口上的另一位访客；一份代码目录不会造成共享存储。

默认不执行浏览器/截图/Playwright，UI 交互由用户验收；后端双访客与事务测试必须实际运行，不能用“物理独立”替代。当前本轮仅完成静态分析和文档检查，未运行原型、复制/删除数据库、启动子进程或计费调用。

## 8. 与正式 SaaS 及开源核心的关系

访客沙盒应作为独立的 Demo 部署适配层。子进程方式可最大限度复用当前单用户核心；ALS 方式至少改变数据入口和若干进程状态适配点。两者都需要单用户/桌面回归，因此不能提前宣称“完全不受影响”。

首版无需注册/团队/订阅/RLS/业务表 tenantId，但仍需会话验证、独立文件与向量范围、平台秘密保护、服务端入口管控、费用和生命周期。长期正式 SaaS 可继续独立库并补账号/备份/迁移/节点路由，或另行选择共享库与 RLS；[共享库方案](./saas-demo-multi-user-plan.md)的全面表级改造不再作为本 Demo 的前置条件。
