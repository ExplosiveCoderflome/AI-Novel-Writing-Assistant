# i18n P1 Implementation Plan

> 本聊天内执行。用户已确认准备方案并授权开始开发；常规问题自行解决，保留真实阻塞与次日汇总记录。后续并行协助遵守仓库对具体委派批准和 Luna 模型的要求。

**Goal:** 为 Web/Desktop 共用客户端建立离线中英界面基础，交付启动、导航、外观设置和手机语言入口。

**Architecture:** 客户端拥有 i18next 单实例和分 namespace 的资源；偏好只保存到本机，语言变化只更新展示。Vite 将同一 bootstrap 资源内联到 HTML，React 挂载前即可读取语言偏好。

**Tech Stack:** React 19、TypeScript 5、Vite 7、i18next 27.2.10、react-i18next 18.0.3、Node test runner；本机与 CI 使用 Node 24。

**Spec:** [接入准备](../../plans/2026-11-30-i18n-preparation.md)、[语言边界](../../wiki/architecture/i18n-boundaries.md)。

## 全局约束

- 界面语言 `zh-CN/en`，中文默认与缺译回退；不修改 AI 生成语言、Prompt、小说内容或任务状态。
- 两个运行时依赖精确锁定；不安装词库网络加载器、检测插件或新的 UI 原语。
- 使用 `ai-novel.ui.locale` 本地偏好；存储被禁用时仍可切换当前界面。
- 在 `codex/i18n-foundation` 上工作；保留已有改动，按本地约定记录待提交文件，本轮不提交或发布。
- 不默认使用浏览器、截图或 Playwright 验收。代码检查和针对性测试通过后由用户验收 UI。

## Task 1：语言运行时与资源

**Files:** 新增 `client/src/i18n/{locale,resources,runtime,formatters,index,bootstrap}.ts`、`i18next.d.ts` 和 `locales/{zh-CN,en}/{common,navigation,settings,bootstrap,errors}.ts`；新增 `client/tests/i18n.test.js`；修改 `client/package.json`、`pnpm-lock.yaml`。

**Interfaces:** `UiLocale = 'zh-CN' | 'en'`；`readPreferredLocale(storage?)`、`persistLocale(locale, storage?)`；`setLocale(locale): Promise<void>`；`getLocale()`；`formatNumber(value, options?)`、`formatDateTime(value, options?)`；统一从 `@/i18n` 对外导出。

- [x] 测试先覆盖非法偏好、不可用存储、语言切换后的持久化/文档语言/标题、缺译回退、资源参数一致和格式化。
- [x] 运行 `node --experimental-strip-types --test client/tests/i18n.test.js`，确认因能力缺失失败。
- [x] 安装已核对的精确依赖版本，初始化内置资源，禁止把 locale 引入业务请求或 query key；根 engines 移除新依赖不支持的 Node 20，保留 Node 22.12+/24+ 声明。
- [x] 运行相同测试确认通过。

核心行为断言：

```js
assert.equal(readPreferredLocale({getItem: () => 'unsupported'}), 'zh-CN');
await setLocale('en');
assert.equal(document.documentElement.lang, 'en');
assert.equal(formatNumber(12345.6), '12,345.6');
```

## Task 2：首屏与导航入口

**Files:** 修改 `client/index.html`、`client/vite.config.ts`、`client/src/main.tsx`、layout 下 Navbar/Sidebar/AppLayout/AccessTokenGate/ServerStartupGate，以及 `client/src/mobile/terminal/MobileTerminal.tsx`；新增 `client/src/components/i18n/LanguageSelect.tsx`。

**Interfaces:** `createStartupLocaleScript(): string` 将 bootstrap 资源序列化为离线脚本；`LanguageSelect({compact?: boolean})` 在桌面、手机和连接界面复用。

- [x] 用 VM 执行生成脚本，断言英文偏好下的标题、说明和 html lang；存储抛错时落到中文。
- [x] 在 Vite 的 HTML transform 中内联脚本，启动文本通过 `data-i18n-bootstrap` 标记；静态 HTML 默认使用 `lang="zh-CN"`。
- [x] 导航常量改为稳定 key，渲染时翻译；不变更任何路由、徽标查询或动作。
- [x] 门禁消息保存系统消息标识，避免切换后陈旧字符串；保留未知服务端原文，连接 effect 不依赖语言。

```js
vm.runInNewContext(createStartupLocaleScript(), {document, localStorage});
assert.equal(document.documentElement.lang, 'en');
assert.equal(nodes.startupTitle.textContent, 'Loading your writing workspace');
```

## Task 3：外观设置与桌面启动固定文案

**Files:** 修改 `client/src/pages/settings/views/AppearanceSettingsPage.tsx`、`components/SettingsShell.tsx`、`client/src/components/theme/ThemeToggle.tsx`、`client/src/components/layout/DesktopBootstrapShell.tsx`；新增 `client/tests/i18n-shell.test.js`。

**Interfaces:** 外观设置加入同一 LanguageSelect；主题和语言独立保存，重置主题不重置语言。桌面启动系统状态按现有 enum 展示译文，诊断详情保留原文。

- [x] 添加真实组件 SSR 测试，先确认英文外观页和语言选择尚未实现而失败。
- [x] 迁移外观页、设置导航、主题切换可访问名称与桌面启动固定文案。
- [x] 运行 SSR 测试确认两种语言均可渲染；不增加后台请求或语言驱动的重挂载。

```js
await setLocale('en');
assert.match(renderAppearance(), /Appearance and language/);
assert.match(renderAppearance(), /<option value="en" selected="">English<\/option>/);
```

## Task 4：验证与续接

- [x] 运行两个 i18n 测试文件和现有相关合同测试；运行客户端 typecheck。
- [x] HTML 与资源装配发生变化，运行一次客户端生产构建，并检查桌面 relative base 的资源装配。
- [x] 更新 Wiki 的已落地运行时规则、准备文档状态、`.codex-local/pending-changes.md` 与 `.codex-local/i18n-progress.md`。
- [x] 核对 diff，已有非 i18n 改动保持原状；留出 API/SSE 合同、原生桌面提示和业务页面的下一批入口。

## 执行结果

2026-11-30：P1 的运行时、启动与导航、语言入口和外观设置已实现。后续批次扩展首页、系统消息合同和业务界面；当前客户端 517 项代码测试通过，生产构建（TypeScript + Vite）通过。P1 曾通过桌面 relative base 构建与实际 HTML 脚本检查；后续业务迁移后的桌面整体验证和用户 UI 验收仍另行进行。全部 i18n 目标尚未完成，剩余范围以接入准备与语言边界文档为准。
