# 校验消息的显示合同

## 职责与依赖

本模块只把 Zod 校验事实投影为可选 `UiMessage`，不加载 React、i18next、服务端或数据库。外部模块统一从 `index.ts` 导入。

- `customIssue.ts` 持有已注册的自定义约束身份。Schema 在产生 issue 时分配 `params.uiMessageKey`，投影仅接受已知身份，不按中文诊断猜测来源。
- `issue.ts` 只读取错误代码、字段路径、声明类型及数值上下界。投影不复制被拒绝的输入，也不要求开启 Zod 的输入回传。
- HTTP 适配器 `server/src/middleware/errors/validationUiMessage.ts` 组装兼容旧客户端的中文字段路径；新客户端在渲染时解析同一描述符。

## 维护规则

Zod 未提供 `input` 时，`invalid_type` 不能推断成必填错误；有明确 `input: undefined` 才可提示为空。数值下界和上界必须保留 `inclusive`，`positive()` 不能显示为允许 0。

新增自定义约束须在产生错误的位置分配稳定身份、登记两种界面语言并保留兼容原文。未知模型或外部诊断原样显示，不能扩大白名单以猜测其含义。

约束判断和消息展示相互独立。翻译不改变字段、场景 ID、章节范围、校验标准或保存请求，也不能把显示文案传入 Prompt。
