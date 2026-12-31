import { Router, type Request } from "express";
import { z } from "zod";
import { LOCAL_AGENTS } from "@ai-novel/shared/types/localAgents";
import { prisma } from "../db/prisma";
import {
  agentError, agentSelection, checkSelection, disableAgent, discoverAgents, requireLocalAgents, setAgent, testAgent,
} from "../llm/localAgents";
import { initializeAgentRoutes } from "../llm/modelRouter";
import { saveLLMSelectionSettings } from "../services/settings/LLMSelectionSettingsService";
import { validate } from "../middleware/validate";

const router = Router();
const localHosts = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
function isLocalRequest(req: Request) {
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "")
    || !localHosts.has(req.hostname) || req.get("x-forwarded-for") || req.get("forwarded")) return false;
  const origin = req.get("origin");
  if (!origin) return true;
  if (origin === "null") return process.env.AI_NOVEL_RUNTIME === "desktop";
  try { return localHosts.has(new URL(origin).hostname); } catch { return false; }
}

router.use((req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (!isLocalRequest(req)) {
    if (req.method === "GET") res.json({ success: true, data: { available: false, agents: [] } });
    else next(agentError("unavailable"));
    return;
  }
  if (req.method !== "GET" && !req.is("application/json")) return next(agentError("unavailable"));
  next();
});

router.get("/", async (req, res, next) => {
  try { res.json({ success: true, data: await discoverAgents(req.query.refresh === "1") }); }
  catch (error) { next(error); }
});

router.post("/test", validate({ body: agentSelection }), async (req, res, next) => {
  const controller = new AbortController();
  res.once("close", () => controller.abort());
  try {
    requireLocalAgents();
    const data = await testAgent(agentSelection.parse(req.body), controller.signal);
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

const save = agentSelection.extend({ useForWriting: z.boolean() });
router.put("/", validate({ body: save }), async (req, res, next) => {
  try {
    const { useForWriting, ...selection } = save.parse(req.body);
    const current = await checkSelection(selection);
    const data = await prisma.$transaction(async tx => {
      await setAgent(tx, selection, current);
      if (!useForWriting) return { activeSelection: null, initialized: 0 };
      const activeSelection = await saveLLMSelectionSettings(selection, { db: tx });
      const initialized = await initializeAgentRoutes(tx, selection);
      return { activeSelection, initialized };
    });
    res.json({ success: true, data });
  } catch (error) { next(error); }
});

const disable = z.object({ provider: z.enum(LOCAL_AGENTS) });
router.post("/disable", validate({ body: disable }), async (req, res, next) => {
  try {
    await disableAgent(disable.parse(req.body).provider);
    res.json({ success: true });
  } catch (error) { next(error); }
});

export default router;
