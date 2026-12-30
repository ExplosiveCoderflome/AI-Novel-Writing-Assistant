import type { Router } from "express";
import { z } from "zod";
import { llmProviderSchema } from "../providerSchema";
import { resolveLLMClientOptions } from "../factory";
import { capabilityProfileSchema } from "./profile";
import { clearCapabilityOverride, loadCapability, saveCapability } from "./store";
import { autoProbeEnabled, setAutoProbe, probeStatus, startProbe } from "./probe";
import {
  assertProviderBaseUrlKeyGuard,
  loadProviderBaseUrlGuardRecord,
} from "../../services/settings/ProviderBaseUrlGuard";
import { validate } from "../../middleware/validate";

const params = z.object({ provider: llmProviderSchema });
const body = z.object({ model: z.string().trim().min(1), baseURL: z.string().url().optional(), allowNetwork: z.literal(true) });
export function registerModelCompatibilityRoutes(router: Router): void {
  router.get("/model-compat/:provider", validate({ params }), async (req, res, next) => {
    try {
      const provider = params.parse(req.params).provider;
      const resolved = await resolveLLMClientOptions(provider);
      const identity = { provider, model: resolved.model, baseURL: resolved.baseURL, requestProtocol: resolved.requestProtocol };
      const loadedProfile = await loadCapability(identity);
      const profile = resolved.requestProtocol === "anthropic"
        ? { ...loadedProfile, structuredModes: ["prompt_only" as const], failedModes: [] }
        : loadedProfile;
      res.json({ success: true, data: { profile, status: await probeStatus(identity), autoProbe: await autoProbeEnabled(provider) } });
    } catch (error) { next(error); }
  });
  router.post("/model-compat/:provider/probe", validate({ params, body }), async (req, res, next) => {
    try {
      const provider = params.parse(req.params).provider;
      const input = body.parse(req.body);
      if (input.baseURL !== undefined) {
        const guardRecord = await loadProviderBaseUrlGuardRecord(provider);
        assertProviderBaseUrlKeyGuard({
          provider,
          record: guardRecord,
          requestedBaseURL: input.baseURL,
          includeInactiveStoredKey: false,
        });
      }
      const resolved = await resolveLLMClientOptions(provider, { model: input.model, baseURL: input.baseURL });
      await startProbe({ provider, model: resolved.model, baseURL: resolved.baseURL, requestProtocol: resolved.requestProtocol }, input.allowNetwork);
      res.status(202).json({ success: true, data: { state: "running" } });
    } catch (error) { next(error); }
  });
  router.put("/model-compat/:provider", validate({ params, body: z.object({ autoProbe: z.boolean().optional(), override: capabilityProfileSchema.nullable().optional() }) }), async (req, res, next) => {
    try {
      const provider = params.parse(req.params).provider;
      const resolved = await resolveLLMClientOptions(provider);
      if (req.body.autoProbe !== undefined) {
        await setAutoProbe(provider, req.body.autoProbe);
        if (req.body.autoProbe) await startProbe({ provider, model: resolved.model, baseURL: resolved.baseURL }, true);
      }
      const identity = { provider, model: resolved.model, baseURL: resolved.baseURL };
      if (req.body.override === null) await clearCapabilityOverride(identity);
      else if (req.body.override) await saveCapability(identity, { ...req.body.override, source: "user_override" });
      res.json({ success: true });
    } catch (error) { next(error); }
  });
}
