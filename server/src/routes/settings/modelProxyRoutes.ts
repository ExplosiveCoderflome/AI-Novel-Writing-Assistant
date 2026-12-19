import type { Router } from "express";
import { z } from "zod";
import { AppError } from "../../middleware/errorHandler";
import { validate } from "../../middleware/validate";
import { normalizeModelProxyUrl } from "../../platform/llm/transport/modelProxy";
import { getModelProxyUrl, isModelProxySupported, saveModelProxyUrl } from "../../services/settings/modelProxy";

const updateSchema = z.object({ proxyUrl: z.string().max(512) });

export function registerModelProxyRoutes(router: Router): void {
  router.use("/model-proxy", (_req, _res, next) => {
    next(isModelProxySupported() ? undefined : new AppError("模型网络代理仅在桌面版可用。", 404, { uiMessage: { key: "serviceErrors:modelNetworkProxiesAreAvailableOnlyInTheDesktopApp" } }));
  });
  router.get("/model-proxy", async (_req, res) => {
    res.json({ success: true, data: { proxyUrl: await getModelProxyUrl() } });
  });
  router.put("/model-proxy", validate({ body: updateSchema }), async (req, res) => {
    let proxyUrl: string;
    try {
      proxyUrl = normalizeModelProxyUrl((req.body as z.infer<typeof updateSchema>).proxyUrl);
    } catch {
      throw new AppError("请输入不含账号、密码和路径的 HTTP、HTTPS 或 SOCKS5 代理地址。", 400, { uiMessage: { key: "serviceErrors:enterAnHttpHttpsOrSocks5ProxyAddressWithoutCredentials" } });
    }
    res.json({ success: true, data: { proxyUrl: await saveModelProxyUrl(proxyUrl) } });
  });
}
