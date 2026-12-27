import type { Router } from "express";
import { z } from "zod";
import { validate } from "../../../../middleware/validate";
import {
  createAuthorPreferenceException,
  listManagedAuthorPreferences,
  removeAuthorPreferenceException,
  updateAuthorPreference,
  updateAuthorPreferenceException,
} from "../../../../services/novel/personalization";

const ruleParamsSchema = z.object({
  id: z.string().trim().min(1),
  ruleId: z.string().trim().min(1),
});

const exceptionParamsSchema = ruleParamsSchema.extend({
  index: z.string().regex(/^\d+$/),
});

const updatePreferenceBodySchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  ruleStatement: z.string().trim().min(1).max(600).optional(),
}).refine((value) => value.title !== undefined || value.ruleStatement !== undefined, {
  message: "请至少修改标题或具体要求",
});

const exceptionBodySchema = z.object({
  characterId: z.string().trim().max(120).nullable().optional(),
  sceneTag: z.string().trim().max(200).nullable().optional(),
  chapterOrder: z.number().int().min(1).nullable().optional(),
  note: z.string().trim().min(1).max(400),
});

/** Author-facing management of confirmed preferences: full listing, corrections and exceptions. */
export function registerNovelV1PreferenceRoutes(deps: {
  router: Router;
  idParamsSchema: z.ZodType<{ id: string }>;
}): void {
  const { router, idParamsSchema } = deps;

  router.get("/:id/v1/preferences/managed", validate({ params: idParamsSchema }), async (req, res, next) => {
    try {
      const chapterOrder = Number(req.query.chapterOrder);
      const data = await listManagedAuthorPreferences(String(req.params.id), {
        chapterOrder: Number.isInteger(chapterOrder) && chapterOrder >= 1 ? chapterOrder : undefined,
      });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.patch(
    "/:id/v1/preferences/:ruleId",
    validate({ params: ruleParamsSchema, body: updatePreferenceBodySchema }),
    async (req, res, next) => {
      try {
        const data = await updateAuthorPreference(String(req.params.id), String(req.params.ruleId), req.body);
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/preferences/:ruleId/exceptions",
    validate({ params: ruleParamsSchema, body: exceptionBodySchema }),
    async (req, res, next) => {
      try {
        const data = await createAuthorPreferenceException(String(req.params.id), String(req.params.ruleId), req.body);
        res.status(201).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.put(
    "/:id/v1/preferences/:ruleId/exceptions/:index",
    validate({ params: exceptionParamsSchema, body: exceptionBodySchema }),
    async (req, res, next) => {
      try {
        const data = await updateAuthorPreferenceException(
          String(req.params.id),
          String(req.params.ruleId),
          Number(req.params.index),
          req.body,
        );
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/:id/v1/preferences/:ruleId/exceptions/:index",
    validate({ params: exceptionParamsSchema }),
    async (req, res, next) => {
      try {
        const data = await removeAuthorPreferenceException(
          String(req.params.id),
          String(req.params.ruleId),
          Number(req.params.index),
        );
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );
}
