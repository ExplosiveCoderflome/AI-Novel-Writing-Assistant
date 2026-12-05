# i18n 接入准备

日期：2026-11-30。本文保留 P0 盘点基线和原始接入建议。P1 已按 [实施计划](../superpowers/plans/2026-11-30-i18n-foundation.md) 接入客户端运行时、离线资源、启动页、导航和语言设置。首页、通用 HTTP/校验消息合同与 SSE 展示边界也已实现；拆书、知识库、大纲、创作中枢、导演、章节、世界与写法界面按功能资源分批迁移。桌面启动画面、原生弹窗和启动前语言偏好传递已接入，尚有其余业务页、组件外展示和系统消息生产者待补齐。基础与首批迁移已通过针对性测试、类型检查和 Web 构建，不能视为全站完成。当前实现使用 i18next 27.2.10、react-i18next 18.0.3，开发和 CI 采用 Node 24。

## 1. 已确认的目标

首期提供简体中文与英文界面。用户已确认：AI 创作内容暂时保持现有规则。

界面语言只影响导航、按钮、说明、空状态、校验、系统通知及数字时间的展示；不改变小说正文、角色设定、拆书分析、Prompt、AI 输出语言、任务状态或恢复行为。已有用户数据不做翻译或回写。

P0 交付准备方案和长期边界说明，未安装依赖、修改业务代码或调整数据库。后续运行时接入另按实施计划记录。官网和公开文档站作为独立发布面评估，不自动纳入客户端首期迁移。

## 2. 盘点基线与口径

基于工作区 `codex/director-recovery-entry`，HEAD 为 `24475e7f323527c6cf894c947c8b50ce7786b176`，包含盘点时已有的未提交改动。它是现状快照，不代表干净发布版本；实施前需重新确认目标分支和冲突文件。

技术栈：pnpm workspace；客户端 React 19、Vite 7、TypeScript、React Router；服务端 Express 5、Zod 4；Electron 桌面端复用客户端。已检查根目录及 client/server/shared/desktop/site 的依赖声明，没有直接声明 `i18next`、`react-i18next`、`react-intl` 或 `@lingui/*`，扫描范围内也没有发现这些库的导入。

统计范围为下表目录中的 `.ts/.tsx/.js/.jsx/.cjs/.mjs`；排除 `node_modules`、`dist`、`generated`、`tests`、`__tests__` 目录和 `.test.*`、`.spec.*` 文件。含中文行按 Unicode Han 字符统计，**包含注释、日志、Prompt 和内容模板，不等于 UI 文案数或翻译 key 数**。格式化候选按 `toLocaleString`、`toLocaleDateString`、`toLocaleTimeString`、`Intl.DateTimeFormat/NumberFormat/RelativeTimeFormat`、`localeCompare` 的调用行粗筛，单行多次调用只计一行；不包含自定义格式化器和所有手工单位拼接。

| 范围 | 源文件数 | 含中文文件数 | 含中文行数 | 格式化候选行 |
| --- | ---: | ---: | ---: | ---: |
| `client/src` | 750 | 566 | 11,863 | 105 |
| `server/src` | 1,398 | 790 | 14,958 | 38 |
| `shared` | 97 | 31 | 458 | 1 |
| `desktop/src` | 13 | 3 | 51 | 0 |
| `site/src` | 15 | 9 | 186 | 0 |

`client/index.html` 的静态启动页和 `mintlify-docs` 不在上述源码统计内，已单独核对。文档站已有中文和英文导航配置，它与应用内语言偏好相互独立。

前端主要候选区：

| 模块 | 含中文文件数 | 含中文行数 | 迁移重点 |
| --- | ---: | ---: | --- |
| `client/src/pages/novels` | 172 | 4,229 | 书架、创建、规划、章节编辑、导出及恢复入口 |
| `client/src/pages/worlds` | 33 | 779 | 区分固定控件与世界设定内容 |
| `client/src/pages/creativeHub` | 15 | 521 | 固定系统提示与 AI 回复分离 |
| `client/src/pages/writingFormula` | 16 | 497 | UI 标签与写法规则正文分离 |
| `client/src/pages/settings` | 34 | 494 | 设置名称、说明、校验、语言偏好入口 |
| `client/src/pages/bookAnalysis` | 22 | 439 | 工作流状态与拆书正文分离 |
| `client/src/pages/directorNext` | 38 | 395 | 导演状态、阶段、来源动作与质量提示 |
| `client/src/components/layout` | 21 | 293 | 导航、首启、权限和桌面更新界面 |
| `client/src/pages/tasks` | 10 | 191 | 运行记录只读展示，操作仍回来源页 |

这张表用于安排审阅顺序，不用于直接估算译文数量或完成率。

## 3. 已识别的接入点

| 现有入口 | 证据与实施影响 |
| --- | --- |
| `client/src/main.tsx` | 统一挂载 Web/Desktop 应用，初始化应覆盖 `DesktopBootstrapBoundary`、`ServerStartupGate`、`AccessTokenGate` 和 `Toaster`，不能只包业务页面。 |
| `client/index.html` | `lang="en"` 与中文启动文案不一致；文档标题、启动标题、启动说明需一起处理。 |
| `client/src/components/layout/Sidebar.tsx` | `navGroups` 在模块作用域保存中文标签；应保存稳定 key，在渲染时翻译，避免切换后保留旧语言。 |
| `client/src/components/layout/Navbar.tsx` | 顶栏文字、图标按钮的 `aria-label`、导航切换文字均需覆盖。 |
| `client/src/components/layout/AppLayout.tsx`、`client/src/mobile/terminal/MobileTerminal.tsx` | 手机分支使用独立终端，不渲染桌面导航；手机必须有可触达的语言入口。 |
| `client/src/api/client.ts` | 错误提示直接消费后端 `error/message/sourceActionLabel`，且存在通过中文 `title` 相等判断通用错误提示行为的逻辑。必须用错误类别或稳定标识决定行为，再翻译。 |
| `shared/types/api.ts` | `ApiResponse` 有可选 `code`，SSE 含 `error/message/inputSummary/outputSummary` 等文本，尚无统一展示消息描述。只改 Axios 拦截器无法覆盖流式提示。 |
| `server/src/middleware/errorHandler.ts` | Zod 路径、校验说明和通用错误在服务端拼成中文；公开错误详情有明确白名单，新增展示字段需显式放行。 |
| `shared/types/styleEngine.ts` | `buildStyleIntentSummary` 同时产生展示/创作上下文可能消费的中文摘要；不可直接引入客户端 i18n 或全量替换字符串。 |
| `client/src/pages/outlines/outlineNodes.ts` | `localizeOutlineText` 已有术语到中文的展示适配；需区分 schema 标签与自由文本，禁止把自由文本交给界面词库替换。 |
| `client/src/components/layout/DesktopBootstrapShell.tsx`、`DesktopUpdatePanel.tsx` | 时间展示硬编码 `zh-CN`，属于统一格式化的试点。 |
| `desktop/src/main.ts` | 原生对话框与启动状态不在 React 上下文内，需要独立、轻量的语言传递方案；诊断日志与用户提示分开。 |
| `server/src/services/world/worldInspirationService.ts` | 已有世界灵感内容转中文流程，属于 AI 内容规则，首期保持原行为。 |

## 4. 方案比较与推荐

| 方案 | 适配点 | 代价与结论 |
| --- | --- | --- |
| **i18next + react-i18next（推荐）** | 按业务 namespace 渐进迁移；React 内外均可使用；现有 Vite 构建无需先引入宏转换。 | 需要管理 key、资源类型和语言变化订阅。与本项目大量存量页面分批迁移最匹配。 |
| Lingui | 提供宏、抽取 CLI 和消息目录编译流程。 | 需要同时评估构建与提取链路。适合主动采用该工作流的团队，首期接入面更大。 |
| 自建字典与 Context | 最小演示可行。 | 复数、插值、回退、类型和非组件消息仍需自行维护，不推荐作为项目基础。 |

推荐结论来自当前代码结构与官方能力说明的匹配判断，不是已完成的性能或兼容性测试。尚未选择或安装具体包版本；P1 使用包元数据验证 React 19、TypeScript、Node 兼容性，选定版本后由 pnpm 锁定。首期只增加客户端所需的两个运行时库；不预装远端翻译服务、HTTP 资源加载器、自动语言检测插件或抽取 CLI。

官方依据：[React 接入](https://www.i18next.com/react/getting-started)、[类型约束](https://www.i18next.com/overview/typescript)、[namespace](https://www.i18next.com/principles/namespaces)、[回退](https://www.i18next.com/principles/fallback)、[复数](https://www.i18next.com/translation-function/plurals)、[Lingui 工作流](https://lingui.dev/introduction)。核对日期：2026-11-30。

### 4.1 语言偏好与资源

- 支持值建议为 `zh-CN`、`en`；默认和缺失译文回退均为 `zh-CN`，保留既有中文使用体验。首期采用用户显式选择，不根据浏览器语言自动切换。
- 建议独立持久化键 `ai-novel.ui.locale`，通过产品内语言选择器修改。无效值和存储不可用时安全回退；不增加仅开发者能改的 `.env` 开关，不写入全站共享的语言状态。
- 切换语言更新 `document.documentElement.lang` 和文档标题，不刷新路由、不重置表单、不重新提交创作请求、不清空 AI 对话或任务进度。Web 和桌面各自保留本地偏好，首期不承诺跨设备同步。
- 中英文资源随应用打包，离线可用；P1 同步载入小规模基础资源，后续业务 namespace 增大时再采用构建内的分块加载。不能依赖远端词库才能启动桌面应用。
- React 挂载前的启动文字也应覆盖。建议由同一份 `bootstrap` 资源在构建时内联最小字典到 HTML，早期脚本读取偏好；避免另写一套长期手工词库。此项纳入 P1，不能到最终验收时才发现首屏始终中文。

建议模块结构，以下路径均为待实现：

```text
client/src/i18n/
  index.ts                 # 初始化、对外入口
  locale.ts                # 支持语言、偏好读取与切换
  formatters.ts            # 显式 locale 的展示格式化
  i18next.d.ts             # 资源类型声明
  locales/
    zh-CN/                 # 与 en 按 namespace 对应
    en/
```

P1 namespace 使用 `bootstrap/common/navigation/settings/errors`；后续随迁移引入 `novels/director/tasks/bookAnalysis/creativeHub/worlds` 等模块资源，资源较多时按业务子目录组织，遵循项目目录规模规则。`common` 只收跨模块通用动作，不能变成全项目文案堆积区。

建议先使用带 `as const` 的 TypeScript 资源以支持 key 与插值类型；语言形状检查比较 key 和参数，不要求英文值等于中文值。后续如有独立译者工作流，再评估 JSON 和类型生成工具。

### 4.2 文案与展示规范

- 使用语义 key，例如 `navigation:novels`、`errors:networkUnavailable`，不使用中文整句、文件行号或数组下标作 key。
- 完整句子整体翻译，动态值用具名插值；数量采用 `count` 和语言对应的复数形式，不拼接“数字 + 中文量词”。富文本链接在组件中受控组合，译文不得当作任意 HTML 注入。
- React 组件使用订阅语言变化的 hook。模块常量保存 key，非组件代码在实际调用时读取当前翻译器；memo/view model 中不能缓存永不刷新的译文。
- 日期、数字、百分比和相对时间走显式 locale 的格式化入口。切换只改展示，不改变时区、货币币种、存储值、排序和字数统计规则；中文“字数”指标在英文中应准确表述为字符数，不能误称 words。
- 术语初稿：运行记录 → Run History；自动导演 → AI Director；拆书 → Book Analysis；简易创作 → Simple Creation；专业创作 → Advanced Workspace。英文需结合完整界面审校，新手可理解优先于逐字翻译。
- 系统按钮、placeholder、tooltip、`title/aria-label`、图表图例、编辑器内置控件、空状态和错误恢复指引都属于 UI 范围；项目名、小说名、用户输入、AI 正文和第三方原始错误详情不算漏翻。

### 4.3 后端消息与兼容边界

建议先由客户端负责展示翻译，不在服务端业务流程中引入全局可变语言或翻译器。复用现有稳定 `code` 作为错误到资源的映射入口；缺少 code 的系统消息再补充可选的展示描述，例如 `uiMessage: { key, params }`，具体类型与第一批生产者/消费者在 P3 一起落地。

- HTTP 响应、SSE、任务投影和桌面状态都要分别审查，不能假定它们经过同一个 Axios 入口。
- 增量增加可选字段，保留 `error/message` 供旧客户端和历史任务使用；`code`、HTTP 状态、事件类型、路由、任务 ID、恢复动作和状态枚举不翻译。
- 展示优先级建议为：已知且参数有效的展示描述 → 已知稳定 code 对应的完整消息 → 原有可读文本 → 通用错误。只有映射能表达完整语义时才替代原文，避免通用标题遮盖具体失败原因。
- 参数使用受控的展示字段，不能透传任意内部详情。保留 `requestId` 与必要诊断信息；未知 key/code 要能显示已有消息，不能只露出资源 key。
- `sourceActionLabel` 等动作标题需要展示映射，`sourceRoute` 和动作权限保持原样。扩展 `errorHandler` 时同步检查 `PUBLIC_ERROR_DETAIL_KEYS` 白名单，避免声明了新字段却被响应过滤。
- SSE 仅翻译系统进度、阶段名和固定错误提示；`chunk/fullContent`、AI 推理、工具内容摘要和自由文本按来源分类，不盲目翻译。历史纯文本记录保持可读，不回写或批量迁移。
- 单独完成 P1 不代表错误和历史进度已全部英文。P3 的兼容回退允许显示原始中文，这种限制要计入英文验收范围，不能宣称整站已完成双语。

## 5. 分期与完成条件

| 阶段 | 交付范围 | 完成条件 |
| --- | --- | --- |
| P0：准备（本次） | 范围、现状盘点、选型建议、长期边界与迁移清单 | 文档相互链接；事实、建议和未实现能力分清；没有混入业务改动。 |
| P1：基础与壳层试点 | 初始化、偏好、资源类型、格式化入口、HTML 启动页、导航、首启/权限、系统设置语言入口和手机入口 | 中英切换立即生效并可持久化；离线资源完整；回退可用；运行中的任务和表单不因切换重启。 |
| P2：主要创作入口 | 首页、书架/创建、导演入口、运行记录外壳和对应来源页按钮 | 一条“首页 → 开书 → 看进度 → 回来源页处理”的固定 UI 文案成套迁移；已有中文内容不变；运行记录保持只读。 |
| P3：系统消息合同 | 稳定错误 code 映射、校验参数、HTTP/SSE/任务投影、桌面启动与更新状态、原生对话框语言传递 | 新旧服务端/客户端消息兼容；未知消息有可读回退；任务状态和恢复动作不受译文影响；原生提示与用户选择一致。 |
| P4：业务页面扩展 | 章节编辑、大纲、拆书、世界、角色、写法、知识库、创作中枢及其余页面 | 每批按业务 namespace 完整迁移；内容字段与固定控件分离；补齐第三方组件自带文案。 |
| P5：英文发布验收 | 按页面覆盖清单核对译文、布局、可访问文案、离线启动和兼容限制 | 已迁移范围无裸 key、无缺参；术语一致；用户完成 UI 验收后再随正常分支流程集成。 |

P2 与 P3 应相邻推进；P3 是英文端到端体验的必要条件，不能无限延后。P4 可按业务模块拆小批次，不要求所有页面一次重写。

实施在独立功能分支推进，按项目 feature → beta → main 流程集成。准备文档不改变当前分支；实施前需评估本次盘点涉及的既有改动，选取适当基线，不能把整个现有工作区顺手归入 i18n。

## 6. 验证安排

本次只有文档变更：验证 Markdown 相对链接、现有路径引用、变更范围和空白错误；不运行完整构建、数据库命令或 UI 验收。

正式接入后采用最小充分验证：

- 资源检查：namespace 对应、语义 key 覆盖、插值参数一致、空译文、缺失 key 和英文复数。复数按各语言类别校验，不能要求中文与英文的 `_one/_other` 文件结构逐字相同。
- 偏好检查：合法/非法存储值、存储访问失败、缺译回退、切换后非组件提示与 memo 数据更新、`html lang` 和标题同步。
- 合同检查：HTTP/SSE 新旧字段组合、未知 key/code、校验参数与错误详情白名单、任务投影重放时的展示；确认恢复决定只读取结构化状态。
- P1/P2 前端检查：`pnpm --filter @ai-novel/client typecheck`，运行新增 i18n 测试和受影响合同测试。当前客户端测试脚本未匹配 `tests/*.test.mjs`，新增该扩展名测试时需显式运行或调整匹配范围，不能默认认为它被执行。
- P3 涉及 shared/server 时，先 `pnpm --filter @ai-novel/shared build`，再执行服务端类型检查和受影响的错误/SSE/任务合同测试；具体命令随实现文件确定。服务端现有 typecheck 会先生成 Prisma client，须计入验证副作用。
- Web 与桌面资源引入、HTML 启动资源或打包路径变化后，执行一次对应客户端构建检查；仅文本修订不反复全量 build。原生桥接变动时补桌面类型检查。
- UI 验收由用户执行，默认不开展浏览器、截图或 Playwright 验证。验收清单包括语言选择入口、首屏、手机导航、长英文文本、复数、tooltip/aria-label、日期数字、错误恢复、离线桌面和运行中切换。

后续覆盖率应采用“已审阅 UI 项/路由/namespace 清单”，中文行粗筛只负责发现候选，不能作为阻止所有中文源码进入仓库的门禁。

## 7. 实施前需要保持明确的事项

- 已确定：界面简中/英文；AI 创作内容语言不变。
- 方案建议：i18next 组合、中文默认与回退、显式选择语言、本地偏好、随包资源；本次尚未实施这些行为。
- P1 开工时落实：准确依赖版本、基础 namespace 的完整词条、启动字典生成方式和目标分支基线。
- 需独立立项才扩展：AI 多语言创作、自动翻译已有小说、跨设备偏好同步、官网多语言和公开文档翻译维护。
- 迁移超长文件前应处理模块边界：盘点发现 `client/src/pages/novels/NovelEdit.tsx` 约 2,869 行、`client/src/pages/comic/project/CharactersPanel.tsx` 约 1,310 行。不要借接入词库继续扩展这些大文件，也不在 P0 顺手重构。

## 8. 相关文档

- [界面语言与创作内容边界](../wiki/architecture/i18n-boundaries.md)
- [配置项归属与可见性规范](../wiki/architecture/configuration-conventions.md)
- [Prompt Registry 与结构化输出](../wiki/prompts/prompt-registry-and-structured-output.md)
- [工作台状态表达与下一步合同](../wiki/product/workspace-status-expression.md)
