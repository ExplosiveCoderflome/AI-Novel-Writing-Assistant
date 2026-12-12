# 运行公开写作 Demo

访客点击“开始体验”后，会得到一个由浏览器 Cookie 标识的写作空间。每个空间有自己的 SQLite、文件目录和按需启动的 API 子进程。访客可以保存、阅读和导出作品。清除 Cookie、换浏览器或会话过期都会影响再次访问，请在到期前导出需要保留的内容。

进入空间后，在「模型设置」可按部署配置选择两种方式使用 AI：

- **内置免费体验模型（可选）**：当维护者通过 `DEMO_HOSTED_PROVIDERS_JSON` 配置了体验模型池时，访客无需填写密钥即可一键体验故事策划与章节试写。内置通道按北京时间自然日独立计量单访客、同网络、分时段与单源额度，且支持多源自动切换；额度用完或暂停时，可随时切换为自己的 API Key 或下载桌面版。
- **使用自己的 API Key**：仅支持白名单内的官方服务商预设（DeepSeek、ModelScope 魔搭、OpenAI、OpenRouter、SiliconFlow，可通过 `DEMO_ALLOWED_PROVIDER_HOSTS` 调整），禁用自定义接口地址。Key 只放在当前浏览器标签页的 sessionStorage（存储不可用时仅放页面内存），不写服务器数据库、配置、日志或子进程环境。关闭该标签页后需要重新填写；更换体验空间不会沿用其他空间的 Key。
- **公开体验合规与每晚自动清空**：网关内置请求与流式/非流式输出敏感词过滤（可通过 `DEMO_SENSITIVE_WORDS` / `DEMO_SENSITIVE_WORDS_FILE` 扩展词表），过期沙盒会定期物理清理，且默认每日北京时间 `04:00` 自动清空全部体验数据（可在 `/demo-admin` 手动清盘）；页面显著展示禁止生成违规内容声明与可配置的举报入口（`DEMO_REPORT_URL`）。

自备 Key 模式下，每次模型调用都由对应浏览器为该次请求单独提供 Key，网关只在实际转发期间临时使用；网关不维护访客 Key 缓存，也不在未授权时私自回退到平台密钥。异步创作时保持标签页打开；没有浏览器提供 Key 时不会发送付费请求，重新配置后从作品页检查并继续任务。

无需填写 Key 也可在空间保留期内回访书架、阅读和下载已保存正文。书架「导出作品」中的「下载已保存正文」提供不调用 AI 的 TXT 备份；正式全书导出仍按完稿检查要求确认。模型连接错误时可修改设置后回到原创作任务重试，灵感和已保存成果保留。书架上的首书向导会根据长篇或短篇实际进度推荐下一步。

## 本地启动

需要 Node.js 24 和 pnpm 10.6.0。在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm build:demo
```

在没有充足内存的机器上，原生构建如果只给 3072 MiB，服务端 TypeScript 编译可能耗尽内存。构建脚本默认使用 `--max-old-space-size=4096`；需要更高时可在命令前设置 `NODE_OPTIONS`。

把 [demo/.env.example](./.env.example) 复制到 `demo/.env`，填写下表中的部署参数。也可由部署平台注入同名环境变量；进程环境优先。部署不需要供应商模型密钥，模型连接由各访客在自己的浏览器配置。

| 参数 | 设置 |
| --- | --- |
| `DEMO_ADMIN_TOKEN` | 至少 32 个字符的独立随机管理凭据，可用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 在本机生成 |
| `DEMO_HOST`、`DEMO_PORT` | 默认监听 `127.0.0.1:3100` |
| `DEMO_DATA_DIR` | 访客数据的持久化目录，默认 `demo/.state`；模板放在独立的 `demo/.build` |
| `DEMO_COOKIE_SECURE` | 本机 loopback 默认 HTTP，其他监听地址默认使用 Secure Cookie；本机容器 HTTP 调试可显式设为 `false` |
| `DEMO_PUBLIC_ORIGIN` | 公网 HTTPS 来源，例如 `https://demo.example.com`，固定同源校验并启用 Secure Cookie 与 HSTS |
| `DEMO_TRUSTED_PROXY_IP` | 可选的单个反代对端 IP，只有该对端提供的 `X-Real-IP` 会用于网络限额 |
| `DEMO_HOSTED_PROVIDERS_JSON` | 可选的内置体验模型池 JSON 数组，每项包含 `id`、`label`、`baseURL`（公网 HTTPS）、`model`、`contextWindow`、`apiKey`、`dailyRequestLimit`、`dailyTokenLimit`、`priority`（数字越小优先级越高），并可选配置 `defaultParams`（如 `{"enable_thinking":false}`）控制混合思考模型默认行为；支持后续追加多个模型源自动容灾切换 |
| `DEMO_HOSTED_TRIAL_ENABLED` | 内置体验通道默认开关（默认 `true`），可在 `/demo-admin` 实时暂停或恢复 |
| `DEMO_TURNSTILE_SITE_KEY`、`DEMO_TURNSTILE_SECRET_KEY` | 可选的 Cloudflare Turnstile 密钥对；两项同时配置时，访客首次启用内置体验模型前完成一次会话验证，不影响示例阅读与自备 API Key |

```sh
pnpm start:demo
```

打开 [本地体验页](http://127.0.0.1:3100)。维护者通过同源的 `/demo-admin` 输入管理凭据修改容量、自备通道与内置体验通道限额，也可查看体验模型池当日用量与冷却状态、一键暂停/开启内置通道或重置模型冷却。策略保存在控制库，重启后继续生效。访客会话、管理凭据和子进程内部凭据各有独立用途。普通服务的 `server/.env` 不作为 Demo 网关配置来源。

历史部署中的 `DEMO_MODEL_API_KEY`、`DEMO_MODEL_BASE_URL`、`DEMO_MODEL`、`DEMO_MODEL_CONTEXT_WINDOW` 不作为访客模型来源，也不会读取主项目数据库的模型凭据。网关重启后非秘密模型元数据也需由浏览器重新登记；已有标签页可从自己的会话存储完成登记，不会把 Key 放入登记请求。

开发前端时运行 `pnpm dev:demo` 并打开终端显示的 **Vite 地址**；Vite 将 API 转给本地网关。同一浏览器会话应持续使用同一来源。修改 server、shared 或 SQLite schema 后，重新运行 `pnpm build:demo` 并重启 Demo。开发服务沿用已编译的核心。

Demo 与普通 PostgreSQL 部署应使用独立构建目录或镜像。Prisma Client 按数据库引擎生成；在同一个检出目录运行 Demo 构建后，要切回 PostgreSQL，须先按 PostgreSQL 配置重新生成 Client 并构建服务端。桌面和普通 Web 的源码仍共享，不需要维护另一份创作逻辑。

## 单机容器部署

在干净的 Git 检出中，从仓库根目录构建。提交号用于模板清单；镜像构建不需要凭据、开发数据库或 `.git`。以下命令同时适用于 PowerShell 和 POSIX shell。

```sh
docker build --network=host -f Dockerfile.demo --build-arg "APP_COMMIT=$(git rev-parse HEAD)" -t novel-demo:local .
docker run --name novel-demo -p 127.0.0.1:3100:3100 --env-file demo/.env --env DEMO_HOST=0.0.0.0 --env DEMO_PORT=3100 --env DEMO_DATA_DIR=/app/demo/.state --mount source=novel-demo-state,target=/app/demo/.state novel-demo:local
```

如果构建机的 BuildKit 默认网络无法解析软件源，使用 `--network=host` 让构建阶段复用宿主网络；在受限网络环境中也可以据此配置镜像代理。

容器以 `node` 用户运行。使用本机持久卷或已授予该用户读写权限的目录。公网入口由同源 HTTPS 反代提供，保留浏览器请求的 Host，关闭 SSE 缓冲，限制上传大小，并在边缘按真实客户端地址限速。默认按直接对端地址限制创建频率和在线空间数。使用反代时设置 `DEMO_TRUSTED_PROXY_IP`，并由该反代覆盖 `X-Real-IP` 为真实客户端地址，禁止直接绕过反代访问网关。IPv6 按 /64 归组，IPv4 映射地址会归一化。只开放网关入口，子进程使用 loopback 端口。首版运行单个网关，不需要 Qdrant、Redis 或共享业务数据库。

## 容量、备份与更新

- 初始策略最多开放 100 个有效工作区、4 个活跃实例，同时复制 2 个数据库；每个网络最多 8 个有效会话、2 个活跃实例，新会话有效期默认 24 小时。会话登记只保存身份，首次进入业务工作区时才复制模板并占工作区名额，无 Key 的阅读与备份沿用相同隔离空间。它们是可调配额，机器可承担的并发量以现场负载验收为准。
- 控制面在模型外调前按编码后请求的 UTF-8 **字节数加输出 token 上限**保守预留，拿到厂商实际 token 后结算。按访客和全站累计请求数与 token。中断或缺失 usage 时保留预留。这里统计请求和 token，不折算货币金额；供应商账户仍需设置费用告警。
- 同一访客的模型调用串行执行，全站有并发与等待队列上限；队列满或等待超时会明确返回繁忙，不无限堆积。等待期间会话到期后不再发起付费请求。
- 浏览器授权仅适用于待处理请求的访客、供应商地址、模型及配置版本。其他访客、重复授权和过期请求均被拒绝。修改供应商地址或模型需等当前创作请求结束，再安全更换实例；修改 Key 不把凭据发送到另一个已变更的上游。
- 模型地址只支持公开 HTTPS 服务，拒绝私网、loopback、云元数据地址、重定向及解析后指向内网的域名。自建网关需提供公网 HTTPS 入口，不能从页面指定本机模型服务。
- 空闲实例可以释放内存，已有作品继续保存在磁盘。创建中的工作区占有效名额，过期和失败的空间释放有效名额，文件与记录继续保留并计入磁盘用量。空闲实例在容量紧张时可让出运行位置，正在请求、生成或执行持久化任务的实例受到保护。
- 单次业务写入默认最多 2 MiB，每访客每分钟 360 次请求、16 个并发请求，模型授权轮询单独计数。压缩写入请求被拒绝，分块请求按实际字节计数。管理页可以调整这些限额。
- 存储同时检查写入前余量、所有已运行实例的增长预留和 SQLite 写连接的页数上限。每个工作区额度预留回滚日志及运行文件空间，数据库净容量约为工作区额度的三分之一。后台任务使用同一页数上限，超限写入回滚并返回 507，已保存内容可读取和导出。超过新限额的旧库保留原有页数。存储策略需等创作请求结束后保存，空闲实例随后按新限额重启。
- 保留数据持续计入磁盘用量，容量满时创建和增长会被拒绝。公共部署还需为持久卷设置物理容量，并由边缘入口限制流量；跨多个网络的分布式请求仍需边缘防护。
- 升级前停止接收新工作，待任务保存并停写后，备份整个 `DEMO_DATA_DIR` 和匹配的模板、清单及镜像标识，在单独目录验证还原。控制库 `control.sqlite`、费用账本 `usage.sqlite`、各访客的 `workspace.db` 及关联文件需一起保留；活跃 WAL 库不可只复制主文件。
- 模板来自源码 schema 的空库建表语句，并预先写入系统写法模板、反 AI 规则与起步写法档案。无 Key 回访时沙盒以只读方式打开，读取这些已存在的数据，不会在请求中补写默认资源。构建检测到旧模板 schema 不同时，会输出新的版本路径。启动时通过 `DEMO_TEMPLATE_PATH` 和 `DEMO_TEMPLATE_MANIFEST` 选择匹配文件。旧沙盒结构指纹不匹配时拒绝打开。发布时保留原版本供留存期内的旧沙盒使用，或在单独副本上验证迁移。回滚选择配套产物及兼容的数据，保留已经新增的作品。
- 体验子进程的 stderr 会转发到网关日志，并先移除凭据、请求头和完整上游 URL，再限制单行与单实例输出总量，便于定位启动失败和请求异常。

## 验证

```sh
pnpm build:demo
pnpm test:demo
node --test server/tests/demoSandbox.test.js server/tests/demoSqliteBudget.test.js
```

构建包含 shared、SQLite Prisma Client、API、Web 类型检查及静态页面。测试使用临时数据目录和模拟模型服务。CI 在相关改动进入 beta/main 的 PR 和推入 beta 时执行验证；beta 的验证另构建容器并在隔离网络内创建会话、读取书架。详见[隔离工作流](../.github/workflows/demo-isolation.yml)和[运行契约](../docs/wiki/workflows/demo-sandbox-runtime.md)。
