# 运行公开写作 Demo

访客点击“开始体验”后，会得到一个由浏览器 Cookie 标识的写作空间。每个空间有自己的 SQLite、文件目录和按需启动的 API 子进程。访客可以保存、阅读和导出作品。清除 Cookie、换浏览器或会话过期都会影响再次访问，请在到期前导出需要保留的内容。

进入空间后，在「模型设置」填写自己的 API Key、公开 HTTPS 的 OpenAI 兼容地址、模型名和上下文窗口。Key 只放在当前浏览器标签页的 sessionStorage（存储不可用时仅放页面内存），不写服务器数据库、配置、日志或子进程环境。关闭该标签页后需要重新填写；更换体验空间不会沿用其他空间的 Key。

每次模型调用都由对应浏览器为该次请求单独提供 Key，网关只在实际转发期间临时使用。网关不维护访客 Key 缓存，也不使用平台 Key 兜底。异步创作时保持标签页打开；没有浏览器提供 Key 时不会发送付费请求，重新配置后从作品页检查并继续任务。

无需填写 Key 也可在空间保留期内回访书架、阅读和下载已保存正文。书架「导出作品」中的「下载已保存正文」提供不调用 AI 的 TXT 备份；正式全书导出仍按完稿检查要求确认。模型连接错误时可修改设置后回到原创作任务重试，灵感和已保存成果保留。书架上的首书向导会根据长篇或短篇实际进度推荐下一步。

## 本地启动

需要 Node.js 24 和 pnpm 10.6.0。在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm build:demo
```

把 [demo/.env.example](./.env.example) 复制到 `demo/.env`，填写下表中的部署参数。也可由部署平台注入同名环境变量；进程环境优先。部署不需要供应商模型密钥，模型连接由各访客在自己的浏览器配置。

| 参数 | 设置 |
| --- | --- |
| `DEMO_ADMIN_TOKEN` | 至少 32 个字符的独立随机管理凭据，可用 `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` 在本机生成 |
| `DEMO_HOST`、`DEMO_PORT` | 默认监听 `127.0.0.1:3100` |
| `DEMO_DATA_DIR` | 访客数据的持久化目录，默认 `demo/.state`；模板放在独立的 `demo/.build` |
| `DEMO_COOKIE_SECURE` | 公网 HTTPS 部署设为 `true`；本机 HTTP 体验保留 `false` |

```sh
pnpm start:demo
```

打开 [本地体验页](http://127.0.0.1:3100)。维护者通过同源的 `/demo-admin` 输入管理凭据修改容量与调用限额。策略保存在控制库，重启后继续生效。访客会话、管理凭据和子进程内部凭据各有独立用途。普通服务的 `server/.env` 不作为 Demo 网关配置来源。

历史部署中的 `DEMO_MODEL_API_KEY`、`DEMO_MODEL_BASE_URL`、`DEMO_MODEL`、`DEMO_MODEL_CONTEXT_WINDOW` 不作为访客模型来源，也不会读取主项目数据库的模型凭据。网关重启后非秘密模型元数据也需由浏览器重新登记；已有标签页可从自己的会话存储完成登记，不会把 Key 放入登记请求。

开发前端时运行 `pnpm dev:demo` 并打开终端显示的 **Vite 地址**；Vite 将 API 转给本地网关。同一浏览器会话应持续使用同一来源。修改 server、shared 或 SQLite schema 后，重新运行 `pnpm build:demo` 并重启 Demo。开发服务沿用已编译的核心。

Demo 与普通 PostgreSQL 部署应使用独立构建目录或镜像。Prisma Client 按数据库引擎生成；在同一个检出目录运行 Demo 构建后，要切回 PostgreSQL，须先按 PostgreSQL 配置重新生成 Client 并构建服务端。桌面和普通 Web 的源码仍共享，不需要维护另一份创作逻辑。

## 单机容器部署

在干净的 Git 检出中，从仓库根目录构建。提交号用于模板清单；镜像构建不需要凭据、开发数据库或 `.git`。以下命令同时适用于 PowerShell 和 POSIX shell。

```sh
docker build -f Dockerfile.demo --build-arg "APP_COMMIT=$(git rev-parse HEAD)" -t novel-demo:local .
docker run --name novel-demo -p 127.0.0.1:3100:3100 --env-file demo/.env --env DEMO_HOST=0.0.0.0 --env DEMO_PORT=3100 --env DEMO_DATA_DIR=/app/demo/.state --mount source=novel-demo-state,target=/app/demo/.state novel-demo:local
```

容器以 `node` 用户运行。使用本机持久卷或已授予该用户读写权限的目录。公网入口由同源 HTTPS 反代提供，保留浏览器请求的 Host，关闭 SSE 缓冲，限制上传大小，并在边缘按真实客户端地址限速。网关的建库限频按其直接对端地址计算。只开放网关入口，子进程使用 loopback 端口。首版运行单个网关，不需要 Qdrant、Redis 或共享业务数据库。

## 容量、备份与更新

- 初始策略最多保留 100 个沙盒、4 个活跃实例，同时复制 2 个数据库；新会话有效期默认 24 小时。它们是可调配额，机器可承担的并发量以现场负载验收为准。
- 控制面在模型外调前按编码后请求的 UTF-8 **字节数加输出 token 上限**保守预留，拿到厂商实际 token 后结算。按访客和全站累计请求数与 token。中断或缺失 usage 时保留预留。这里统计请求和 token，不折算货币金额；供应商账户仍需设置费用告警。
- 同一访客的模型调用串行执行，全站有并发与等待队列上限；队列满或等待超时会明确返回繁忙，不无限堆积。等待期间会话到期后不再发起付费请求。
- 浏览器授权仅适用于待处理请求的访客、供应商地址、模型及配置版本。其他访客、重复授权和过期请求均被拒绝。修改供应商地址或模型需等当前创作请求结束，再安全更换实例；修改 Key 不把凭据发送到另一个已变更的上游。
- 模型地址只支持公开 HTTPS 服务，拒绝私网、loopback、云元数据地址、重定向及解析后指向内网的域名。自建网关需提供公网 HTTPS 入口，不能从页面指定本机模型服务。
- 空闲实例可以释放内存，已有作品继续保存在磁盘。过期、创建中及失败的记录都占总沙盒名额。当前没有自动删除访客数据库的任务。
- 升级前停止接收新工作，待任务保存并停写后，备份整个 `DEMO_DATA_DIR` 和匹配的模板、清单及镜像标识，在单独目录验证还原。控制库 `control.sqlite`、费用账本 `usage.sqlite`、各访客的 `workspace.db` 及关联文件需一起保留；活跃 WAL 库不可只复制主文件。
- 模板来自源码 schema 的空库建表语句。构建检测到旧模板 schema 不同时，会输出新的版本路径。启动时通过 `DEMO_TEMPLATE_PATH` 和 `DEMO_TEMPLATE_MANIFEST` 选择匹配文件。旧沙盒结构指纹不匹配时拒绝打开。发布时保留原版本供留存期内的旧沙盒使用，或在单独副本上验证迁移。回滚选择配套产物及兼容的数据，保留已经新增的作品。

## 验证

```sh
pnpm build:demo
pnpm test:demo
node --test server/tests/demoSandbox.test.js
```

构建包含 shared、SQLite Prisma Client、API、Web 类型检查及静态页面。测试使用临时数据目录和模拟模型服务。CI 在相关改动进入 beta/main 的 PR 和推入 beta 时执行验证；beta 的验证另构建容器并在隔离网络内创建会话、读取书架。详见[隔离工作流](../.github/workflows/demo-isolation.yml)和[运行契约](../docs/wiki/workflows/demo-sandbox-runtime.md)。
