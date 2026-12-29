# API 访问令牌边界

## 背景与决策

模型密钥、小说正文和任务操作共用服务端 API。仅靠 CORS 不能保护 API，且分散在各路由内的鉴权容易漏掉新增入口。因此应用在 `/api` 总入口统一鉴权，各业务路由的既有 middleware 可继续复用同一规则。

## 当前规则

- `AI_NOVEL_ACCESS_TOKEN` 配置后，所有业务请求都需有效 Bearer 令牌或已验证的浏览器会话，包括本机请求。令牌不进入 URL、日志或前端构建变量。
- 令牌保护由部署者自行决定是否开启：未配置（或为空白）时不做访问校验，保持旧版开放行为，便于局域网与已有部署平滑升级；配置后缺失或错误凭据返回 401。
- 对公网或不受信任的局域网开放时，建议设置 `NODE_ENV=production` 和 `AI_NOVEL_ACCESS_TOKEN` 开启保护。
- Web 在连接页输入令牌，向 `POST /api/access/session` 提交 JSON 请求体 `{ token }` 验证后获得 HttpOnly、SameSite=Strict、`Path=/api` 的会话 Cookie（避免覆盖反向代理的 `Authorization: Basic` 请求头）；`POST /api/access/session` 仍兼容 `Authorization: Bearer <token>` 登录方式。JSON 请求体 `token` 仅限 `POST /api/access/session` 使用，普通业务接口一律不接受。API、资源、流式 Fetch 与 EventSource 共用会话。前后端应部署在同一站点，跨站前后端使用同源反向代理。公网由 HTTPS 终止点保护传输，Cookie 的 `Secure` 属性依赖 `req.secure` 与 `TRUST_PROXY` 配置。
- 反向代理启用 HTTP Basic Auth（如 Nginx `auth_basic`）时会向每个代理请求附加 `Authorization: Basic <token68>`：仅当 `Authorization` 缺失/空白，或为符合 RFC 9110 `token68` 的单段合法 `Basic` 头（`/^Basic[ \t]+[A-Za-z0-9._~+/-]+=*$/i`）时，才允许回退校验会话 Cookie（或在 `POST /api/access/session` 上校验显式提供的 JSON 请求体 `{ token }`）。显式 `Bearer`（含空值或错误令牌）、其他认证方案（如 `Digest`、`Token`）以及畸形/复合 `Basic` 头（非法字符、多段内容、逗号拼接多头）一律优先接管并返回 401，不会回退到 Cookie 或请求体；`POST /api/access/session` 显式携带无效的请求体 `token` 时同样直接返回 401，不回退到已有 Cookie。
- 健康检查只返回服务存活信息，允许无凭据访问。钉钉、企业微信回调仅豁免已有的回调路径和方法，继续由各渠道签名／Token 校验，不可把普通任务操作加入豁免。
- 桌面托管模式在主进程生成 32 字节随机令牌，经进程环境传给本地服务，经既有 preload runtime 传给渲染器。Electron 只向对应 loopback API 注入 Authorization，覆盖 Axios、Fetch、资源加载和 EventSource。运行时令牌无需用户配置、不写入磁盘。外接开发服务使用其配置的令牌，不擅自更改外接服务。
- 桌面的 file Origin 仅在桌面服务运行时纳入 CORS，API 令牌校验仍然生效。

## 多用户部署边界

实例访问令牌只证明请求者获准进入同一工作区，不产生用户或租户身份，也不隔离小说、知识库、模型配置、文件和后台任务。多个浏览器持有同一令牌时，仍按同一个共享工作区运行；Cookie 是该实例令牌的传输方式，不是独立账号会话。

RAG 表中的 `tenantId` 和向量过滤不能证明全站已有多租户能力：业务源读取、索引归属、后台恢复及配置边界也必须完成隔离。业务 `ownerId` 表示资源来源或角色持有者时，不能直接解释为登录用户。

因此，面向互不信任用户的共享实例，不能仅增加登录页面或发放不同展示名称的令牌。必须由服务端验证真实主体，并贯通资源授权、任务归属、文件、事件和缓存范围。以上是现有能力的适用边界，不表示仓库已经实现 SaaS 身份或隔离。

针对线上 Demo 的建议实施顺序见 [SaaS 多用户隔离方案](../../plans/saas-demo-multi-user-plan.md)。方案中的目标架构应在实现及验证后再写入各模块的当前运行规则。

独立数据库能够替代同库的行级租户划分，但不能替代访问凭据验证，也不会自动隔离进程级配置、缓存、订阅、外部向量库和文件。访客凭据必须先由服务端验证，再映射到数据库或私有实例；前端传入的 visitorId 和文件路径不是授权依据。匿名体验凭据表示沙盒访问权，不构成可恢复的账号身份。实现边界见 [Demo 运行契约](../workflows/demo-sandbox-runtime.md)，路线比较见 [访客独立 SQLite 沙盒](../../plans/demo-visitor-sqlite-sandbox-plan.md)。

公开访客与受限容量可以同时成立：凭据用于证明原沙盒的访问权，容量策略用于决定是否创建新沙盒或启动新工作，二者不能混为邀请审批。数据库名额、活跃实例和任务并发分别计数；满额不得让已有凭据指向别人的库，也不能靠删除活动作品腾位置。Demo 适配应随主仓库演进，通过显式启动入口启用，避免复制业务核心形成长期分叉；计划和当前实现状态见上述方案。

## 相关模块与验证

`middleware/auth.ts` 定义鉴权和浏览器会话；`app.ts` 负责总入口；桌面 `runtime/access.ts` 负责生成；主进程和 preload 负责注入。鉴权测试使用独立随机端口、内存配置和无数据请求，不启动后台任务或迁移应用数据库。

Electron 请求注入遵循 [WebRequest API](https://www.electronjs.org/docs/latest/api/web-request)。业务模块不得使用查询参数携带应用访问令牌。
