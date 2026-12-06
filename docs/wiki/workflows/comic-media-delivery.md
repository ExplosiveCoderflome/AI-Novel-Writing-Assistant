# 漫画与短剧图片交付

## Background

当前图片会在同一路径覆盖写入，浏览器的强缓存与不变的 img src 会让生成成功后的页面仍显示旧图。导出长图还可能超过图片查看器能力；下载应与预览分开，不能把打开预览窗口作为导出成功的依据。

## Current Rule

- 漫画当前设计稿、表情、面部裁剪、分格、排版、角色素材与场景图片，以及短剧当前首帧、设计稿、肖像与三视图，都使用 `Cache-Control: no-cache`。Buffer 响应保留 Express ETag，磁盘文件用 `sendFile` 提供 ETag / Last-Modified 与条件请求。
- 归档版本路径内容不可变，可使用 `public, max-age=86400, immutable`。当前 URL 即使带 `v` 查询参数仍指向可覆盖资源，不得标记 immutable。
- 当前图片渲染应使用生成时间或版本号更新 URL，促使 React 的 img src 随生成结果变化；无版本的旧记录使用 `v=current`，避开旧版本未带参数的强缓存。短剧相对 API 图片路径还需通过运行时 API origin 解析，兼容桌面 file 页面。
- 未变化资源的条件请求应返回 304；覆盖写入后携带旧校验器的请求应返回 200 和新内容。不要只检查响应头字符串而忽略真实请求行为。

## Export Downloads

漫画长图由 API 客户端以 Blob 获取，交给统一下载入口；不得通过 `window.open` 让浏览器尝试解码整张长图。成功提示只说明已发起下载，不能声称知道浏览器最终保存的位置。

分段导出默认每段最大 16000px；界面允许 400–16000px。服务端保留已有 API 范围，直接请求 sliced 且未传高度时也应使用 16000px 默认值。多张产物按阅读顺序通过单一 ZIP 流下载，避免批量自动下载拦截；只有一张产物时直接下载原图。ZIP 只包含已完成任务的已记录产物，缺失文件应在响应头发送前报错。

下载入口必须沿用 API 客户端的运行时地址与会话配置，适用于网页和桌面端。Object URL 延迟释放，给浏览器或 Electron 下载处理留出接管时间；产物交付不需要新增桌面 IPC。

## Related Modules

- `server/src/modules/comic/http/comicRoutes.ts`
- `server/src/modules/drama/http/dramaRoutes.ts`
- `server/src/services/comic/ComicExportService.ts`
- `client/src/lib/constants.ts`
- `client/src/lib/download.ts`
- `client/src/pages/comic/project/export/ExportPanel.tsx`
- [漫画角色视觉资产管线](comic-character-asset-pipeline.md)
