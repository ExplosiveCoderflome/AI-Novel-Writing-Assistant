# v1.0 第六阶段（D6 + R1–R4）离线评测与交付就绪自查报告

- **分支范围**：`feat/v1-stage6-eval-export-and-p0-surfaces`（基于 Stage 1–5 堆叠链 `PR #655` → `PR #659`）
- **评估性质**：离线确定性代码契约、15 样本全量离线评测、180 章 50 万字多格式导出实测与 P0 HTTP 接口端到端验证；**真实外部模型 API 实测与多人匿名盲读尚未执行**（需单独授权真实 API 预算后运行）。

## 1. D6 · 15 样本全量原创评测集与五组生产方式（A–E）盲读脚手架

- **全量 15 个原创样本（E01–E15）** 已落地于 `server/tests/evaluations/fixtures/`：
  - `E01` 梅雨信箱（现实克制收尾）、`E02` 丢失的钥匙、`E03` 双重身份、`E04` 一封旧信、`E05` 三次章末、`E06` 改过的开头
  - `E07` 老街书名（都市生活悬疑）、`E08` 已归还（现实群像）、`E09` 两个名字（历史悬疑化名边界）、`E10` 一碗冷饭（家庭现实动作表达）、`E11` 边城补给（末日生存物资地理连续性）、`E12` 两封密令（古代权谋信息差）、`E13` 青云问阶（传统玄幻升级与越级代价）、`E14` 檐下听雨（慢热言情克制留白）、`E15` 零号回廊（科幻无限流跨副本规则代价）
- **五组生产方式对照与匿名盲读包生成器**：`server/scripts/writing-eval/compare-modes.cjs`
  - 覆盖 **A（模型直接创作）/ B（当前完整 V2）/ C（精简导演 F5）/ D（原文优先回读 F4）/ E（独立读者复盘 D1-mini）** 五组。
  - 按确定性种子随机洗牌匿名标签（`版本甲～版本戊`）并生成独立密封对照表，支持真人盲读与事后解盲，不提前暴露来源。

## 2. R3 · 180 章 / 50 万字以上长篇多格式导出校验

- 隔离 SQLite 验收测试：`server/tests/longFormExportR3Sqlite.test.js`
- 构造 **180 章、超 54 万字** 长篇样书，通过正式导出服务 `novelExportService.buildExportContent` 实测全部四种格式：
  - `TXT`：字数、首尾哨兵与单调顺序（第 1 → 第 90 → 第 180 章）完全一致，零 API Key / 凭据泄露。
  - `Markdown`：全量章节完整导出，顺序与首尾一致。
  - `JSON`：精确导出 180 章，章节序号严格单调 `1..180`，首尾内容无截断。
  - `ZIP`：有效 ZIP 二进制归档且中央目录包含全部 `>= 180` 独立分章条目。

## 3. P0 HTTP 接口就绪（供前端工作台直接接线）

- 新增薄路由模块 `server/src/modules/novel/production/http/novelV1StudioRoutes.ts`（挂载于 `server/src/modules/novel/http/novelRouteRegistration.ts`），暴露 10 个校验完整的 REST 端点：
  - **D2**：`GET /api/novels/:id/v1/understanding`
  - **D1**：`POST /api/novels/:id/v1/reader/cold-read`
  - **D3**：`GET /api/novels/:id/v1/preferences`、`POST /preferences/propose`、`POST /preferences/confirm`、`DELETE /preferences/:ruleId`
  - **D7**：`POST /api/novels/:id/v1/second-draft/plan`、`POST /second-draft/apply`、`POST /second-draft/undo`、`POST /chapters/:chapterId/safe-rewrite-preview`（#647）
- 端到端 Express HTTP + 隔离 SQLite 回归：`server/tests/novelV1StudioRoutesHttpSqlite.test.js`。

## 4. R1–R4 正式发布前仍需完成的硬性验收项（不遗漏、不虚报）

| 类别 | 当前状态 | 正式发布前必须完成 |
|---|---|---|
| **R1（F0–F5 + D1/D2/D3/D6/D7 P0 核心）** | 服务端引擎、PromptAsset、HTTP API 与离线测试已就绪 | 前端工作台接入 D1/D3/D7 交互面板；PR #655–#660 合入 `beta` 后联合回归 |
| **R2（P1 特性开关与退出记录）** | D4/D5/D8 均具备独立边界与零侵入草案保护 | 结合真实模型评测结果决定默认开关状态；60 万字外部手稿完整五轮二稿留待 P1/v1.0.x |
| **R3（交付与导出验收）** | 180 章 / 54 万字四格式导出已通过自动化验证 | 补全零基础首屏减法前端验收、新手首章/老用户续写/中英文改稿实机走查 |
| **R4（长期资产与桌面发布）** | 偏好去私稿导出与快照备份机制已通过离线验证 | 在 v0.9.9 / v0.9.10 数据库副本上演练升级迁移与断电恢复；执行 `pnpm verify:delivery` 与桌面发布检查后方可晋级 `main` |
| **D6 / Gate ⑥（真实模型质量与盲读）** | 15 样本与 A–E 匿名盲读脚手架已就绪 | **需明确授权真实模型 API 预算**后，执行 20 章对比、100 章连续实测与多人匿名盲读 |
