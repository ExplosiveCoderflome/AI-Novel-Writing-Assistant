import { Router } from "express";
import { z } from "zod";
import { characterRenamePreviewInput, characterRenameApplyInput } from "@ai-novel/shared/types/characters/rename";
import { prisma } from "../../../../../db/prisma";
import { novelEventBus } from "../../../../../events/publisher";
import { previewRename } from "../application/preview";
import { readRename } from "../application/read";
import { executeRename } from "../application/apply";

const address = z.object({novelId: z.string().min(1), characterId: z.string().min(1)});
const base = "/novels/:novelId/characters/:characterId/rename";

export function characterRenameRouter() {
  const router = Router();
  router.get(base, async (req, res) => {
    const owner = address.parse(req.params);
    res.json({success: true, data: await prisma.characterRenameOperation.findMany({where: owner,
      orderBy: {createdAt: "desc"}, select: {id: true, status: true, oldName: true, newName: true, createdAt: true}})});
  });
  router.post(`${base}/preview`, async (req, res) => {
    const {novelId, characterId} = address.parse(req.params);
    const id = await previewRename(prisma, novelId, characterId, characterRenamePreviewInput.parse(req.body));
    res.json({success: true, data: await readRename(prisma, novelId, characterId, id)});
  });
  router.get(`${base}/:operationId`, async (req, res) => {
    const {novelId, characterId} = address.parse(req.params);
    const cursor = z.string().optional().parse(req.query.cursor);
    res.json({success: true, data: await readRename(prisma, novelId, characterId, String(req.params.operationId), cursor)});
  });
  for (const action of ["apply", "revert"] as const) router.post(`${base}/:operationId/${action}`, async (req, res) => {
    const {novelId, characterId} = address.parse(req.params);
    const input = action === "apply" ? characterRenameApplyInput.parse(req.body) : undefined;
    const id = String(req.params.operationId);
    await executeRename(prisma, novelId, characterId, id, action === "revert", input?.selection);
    await novelEventBus.emit({type: "character:changed", payload: {novelId, characterId}});
    res.json({success: true, data: await readRename(prisma, novelId, characterId, id)});
  });
  return router;
}
