import type { Router } from "express";
import { z } from "zod";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  PERSONAL_AUTHOR_PREFERENCE_SOURCES,
  PERSONAL_GENRE_TAGS_MAX,
  novelPersonalPreferencePolicyUpdateSchema,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { validate } from "../../../../middleware/validate";
import {
  createAuthorPreferenceException,
  listManagedAuthorPreferences,
  promoteAuthorPreferenceToPersonalMemory,
  removeAuthorPreferenceException,
  saveConfirmedPreferenceToPersonalMemory,
  updateAuthorPreference,
  updateAuthorPreferenceException,
  updateNovelPersonalMemoryPolicy,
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

const promoteToPersonalBodySchema = z.object({
  genreTags: z.array(z.string().trim().min(1).max(40)).max(PERSONAL_GENRE_TAGS_MAX).optional(),
  rationale: z.string().trim().max(400).nullable().optional(),
}).optional();

const confirmPersonalPreferenceBodySchema = z.object({
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
  title: z.string().trim().min(1).max(120),
  ruleStatement: z.string().trim().min(1).max(600),
  rationale: z.string().trim().max(400).nullable().optional(),
  genreTags: z.array(z.string().trim().min(1).max(40)).max(PERSONAL_GENRE_TAGS_MAX).optional(),
  source: z.enum(PERSONAL_AUTHOR_PREFERENCE_SOURCES).optional(),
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

  router.put(
    "/:id/v1/preferences/personal-policy",
    validate({ params: idParamsSchema, body: novelPersonalPreferencePolicyUpdateSchema }),
    async (req, res, next) => {
      try {
        const data = await updateNovelPersonalMemoryPolicy(String(req.params.id), req.body);
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/preferences/:ruleId/promote-to-personal",
    validate({ params: ruleParamsSchema, body: promoteToPersonalBodySchema }),
    async (req, res, next) => {
      try {
        const data = await promoteAuthorPreferenceToPersonalMemory(
          String(req.params.id),
          String(req.params.ruleId),
          req.body,
        );
        res.status(201).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/preferences/confirm-personal",
    validate({ params: idParamsSchema, body: confirmPersonalPreferenceBodySchema }),
    async (req, res, next) => {
      try {
        const data = await saveConfirmedPreferenceToPersonalMemory(String(req.params.id), req.body);
        res.status(201).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );
}
