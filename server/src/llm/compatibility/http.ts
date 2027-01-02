import type { Router } from "express";
import { z } from "zod";
import { llmProviderSchema } from "../providerSchema";
import { inspectProviderResolution, resolveLLMClientOptions } from "../factory";
import { resolveModelCapacitySummary } from "../modelCapabilities";
import { capabilityProfileSchema, capacityOverridePatchSchema } from "./profile";
import { clearCapabilityOverride, loadCapability, saveCapability, saveCapacityOverride } from "./store";
import { autoProbeEnabled, setAutoProbe, probeStatus, startProbe } from "./probe";
import {
  assertProviderBaseUrlKeyGuard,
  loadProviderBaseUrlGuardRecord,
} from "../../services/settings/ProviderBaseUrlGuard";
import { validate } from "../../middleware/validate";

const params = z.object({ provider: llmProviderSchema });
const querySchema = z.object({ model: z.string().trim().min(1).optional() });
const probeBody = z.object({ model: z.string().trim().min(1), baseURL: z.string().url().optional(), allowNetwork: z.literal(true) });
const putBody = z.object({
  model: z.string().trim().min(1).optional(),
  autoProbe: z.boolean().optional(),
  override: capabilityProfileSchema.nullable().optional(),
  capacityOverride: capacityOverridePatchSchema.optional(),
});

export function registerModelCompatibilityRoutes(router: Router): void {
  router.get("/model-compat/:provider/resolution", validate({ params }), async (req, res, next) => {
    try {
      const data = await inspectProviderResolution(params.parse(req.params).provider);
      res.set("Cache-Control", "no-store").json({ success: true, data });
    } catch (error) { next(error); }
  });
  router.get("/model-compat/:provider", validate({ params, query: querySchema }), async (req, res, next) => {
    try {
      const provider = params.parse(req.params).provider;
      const requestedModel = querySchema.parse(req.query).model;
      const resolved = await resolveLLMClientOptions(provider, requestedModel ? { model: requestedModel } : {});
      const identity = { provider, model: resolved.model, baseURL: resolved.baseURL, requestProtocol: resolved.requestProtocol };
      const loadedProfile = await loadCapability(identity, { fresh: true });
      const profile = resolved.requestProtocol === "anthropic"
        ? { ...loadedProfile, structuredModes: ["prompt_only" as const], failedModes: [] }
        : loadedProfile;
      const capacity = resolveModelCapacitySummary(identity);
      res.json({
        success: true,
        data: {
          model: resolved.model,
          profile,
          capacity,
          status: await probeStatus(identity),
          autoProbe: await autoProbeEnabled(provider),
        },
      });
    } catch (error) { next(error); }
  });
  router.post("/model-compat/:provider/probe", validate({ params, body: probeBody }), async (req, res, next) => {
    try {
      const provider = params.parse(req.params).provider;
      const input = probeBody.parse(req.body);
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
  router.put("/model-compat/:provider", validate({ params, body: putBody }), async (req, res, next) => {
    try {
      const provider = params.parse(req.params).provider;
      const input = putBody.parse(req.body);
      const resolved = await resolveLLMClientOptions(provider, input.model ? { model: input.model } : {});
      const identity = { provider, model: resolved.model, baseURL: resolved.baseURL, requestProtocol: resolved.requestProtocol };
      if (input.autoProbe !== undefined) {
        await setAutoProbe(provider, input.autoProbe);
        if (input.autoProbe) await startProbe(identity, true);
      }
      if (input.override === null) await clearCapabilityOverride(identity);
      else if (input.override) await saveCapability(identity, { ...input.override, source: "user_override" });
      if (input.capacityOverride !== undefined) {
        await saveCapacityOverride(identity, input.capacityOverride);
      }
      const loadedProfile = await loadCapability(identity, { fresh: true });
      const profile = resolved.requestProtocol === "anthropic"
        ? { ...loadedProfile, structuredModes: ["prompt_only" as const], failedModes: [] }
        : loadedProfile;
      const capacity = resolveModelCapacitySummary(identity);
      res.json({
        success: true,
        data: {
          model: resolved.model,
          profile,
          capacity,
          status: await probeStatus(identity),
          autoProbe: await autoProbeEnabled(provider),
        },
      });
    } catch (error) { next(error); }
  });
}
