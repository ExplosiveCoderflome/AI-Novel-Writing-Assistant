import type { Router } from "express";
import { z } from "zod";
import { validate } from "../../../../middleware/validate";
import { READER_PERSONA_TYPES } from "@ai-novel/shared/types/novel/independentReader";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  AUTHOR_PREFERENCE_SCOPES,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { SECOND_DRAFT_PASS_TYPES } from "@ai-novel/shared/types/novel/secondDraftEdit";
import { readConfirmedBookUnderstanding } from "../../../../services/novel/understanding";
import { runIndependentReaderColdRead } from "../../../../services/novel/reader";
import {
  confirmAuthorPreference,
  proposeAuthorPreferencesFromEdits,
  resolveEffectiveAuthorPreferences,
  revokeAuthorPreference,
} from "../../../../services/novel/personalization";
import {
  applySecondDraftProposals,
  generateSecondDraftPlan,
  prepareSafeChapterRewriteCandidate,
  undoSecondDraftReceipt,
} from "../../../../services/novel/editing";
import {
  exploreIsolatedStoryBranches,
  mergeStoryBranchSceneToChapter,
  previewStoryBranchMerge,
} from "../../../../services/novel/branching";

const ruleParamsSchema = z.object({
  id: z.string().trim().min(1),
  ruleId: z.string().trim().min(1),
});

const chapterTargetParamsSchema = z.object({
  id: z.string().trim().min(1),
  chapterId: z.string().trim().min(1),
});

const readerColdReadBodySchema = z.object({
  fromChapterOrder: z.number().int().min(1).optional(),
  toChapterOrder: z.number().int().min(1),
  persona: z.enum(READER_PERSONA_TYPES).optional(),
  mode: z.enum(["d1_mini_cold_read", "cumulative_chapter_read"]).optional(),
  includeCurveDiagnosis: z.boolean().optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const confirmPreferenceBodySchema = z.object({
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
  title: z.string().trim().min(1).max(120),
  ruleStatement: z.string().trim().min(1).max(600),
  scope: z.enum(AUTHOR_PREFERENCE_SCOPES),
  characterId: z.string().trim().optional().nullable(),
  sceneTag: z.string().trim().optional().nullable(),
  chapterOrder: z.number().int().min(1).optional().nullable(),
  crossBookAllowed: z.boolean().optional(),
});

const proposePreferenceBodySchema = z.object({
  observations: z.array(z.object({
    observationId: z.string().trim().min(1),
    chapterOrder: z.number().int().min(1),
    signalSource: z.enum([
      "active_edit",
      "active_approval",
      "rejected_suggestion",
      "route_choice",
      "model_auto_repair",
      "passive_retention",
    ]),
    beforeText: z.string().min(1),
    afterText: z.string().min(1),
    authorReason: z.string().optional().nullable(),
    characterId: z.string().optional().nullable(),
    sceneTag: z.string().optional().nullable(),
  })).min(1).max(40),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const secondDraftPlanBodySchema = z.object({
  fromChapterOrder: z.number().int().min(1).optional(),
  toChapterOrder: z.number().int().min(1).optional(),
  passes: z.array(z.enum(SECOND_DRAFT_PASS_TYPES)).optional(),
  skippedPasses: z.array(z.enum(SECOND_DRAFT_PASS_TYPES)).optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const secondDraftApplyBodySchema = z.object({
  proposals: z.array(z.any()).min(1).max(50),
  excludeProposalIds: z.array(z.string()).optional(),
  label: z.string().trim().max(160).optional(),
});

const secondDraftUndoBodySchema = z.object({
  receipt: z.any(),
  proposalId: z.string().trim().optional(),
});

const safeRewritePreviewBodySchema = z.object({
  candidateContent: z.string().min(1),
  reason: z.string().trim().min(1).max(400),
});

const branchingExploreBodySchema = z.object({
  forkAfterChapterOrder: z.number().int().min(1),
  authorQuestion: z.string().trim().min(2).max(600),
  projectionChapters: z.number().int().min(1).max(12).optional(),
  includeTrialScene: z.boolean().optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const branchingPreviewMergeBodySchema = z.object({
  session: z.any(),
  branchId: z.string().trim().min(1),
  mode: z.enum(["whole_route", "single_trial_scene"]),
});

const branchingMergeBodySchema = z.object({
  session: z.any(),
  branchId: z.string().trim().min(1),
  targetChapterId: z.string().trim().min(1),
  mode: z.enum(["whole_route", "single_trial_scene"]),
});

function paramStr(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

/**
 * Thin HTTP route registration for v1.0 P0 Studio Capabilities (D2 / D1 / D3 / D7).
 * Strictly delegates to tested domain services with zero inline prompts or business logic.
 */
export function registerNovelV1StudioRoutes(deps: {
  router: Router;
  idParamsSchema: z.ZodType<{ id: string }>;
}): void {
  const { router, idParamsSchema } = deps;

  // D2: Confirmed book understanding summary
  router.get("/:id/v1/understanding", validate({ params: idParamsSchema }), async (req, res, next) => {
    try {
      const data = await readConfirmedBookUnderstanding(paramStr(req.params.id));
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  // D1: Independent AI reader cold read & reading curve
  router.post(
    "/:id/v1/reader/cold-read",
    validate({ params: idParamsSchema, body: readerColdReadBodySchema }),
    async (req, res, next) => {
      try {
        const data = await runIndependentReaderColdRead({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  // D3: Author preference stack read, propose, confirm, revoke
  router.get("/:id/v1/preferences", validate({ params: idParamsSchema }), async (req, res, next) => {
    try {
      const chapterOrder = typeof req.query.chapterOrder === "string" && Number.isFinite(Number(req.query.chapterOrder))
        ? Number(req.query.chapterOrder)
        : undefined;
      const data = await resolveEffectiveAuthorPreferences({
        novelId: paramStr(req.params.id),
        chapterOrder,
        characterId: typeof req.query.characterId === "string" ? req.query.characterId : undefined,
        sceneTag: typeof req.query.sceneTag === "string" ? req.query.sceneTag : undefined,
        crossBookOptIn: req.query.crossBookOptIn === "true",
      });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/:id/v1/preferences/propose",
    validate({ params: idParamsSchema, body: proposePreferenceBodySchema }),
    async (req, res, next) => {
      try {
        const novelId = paramStr(req.params.id);
        const data = await proposeAuthorPreferencesFromEdits({
          novelId,
          observations: req.body.observations.map((obs: Record<string, unknown>) => ({
            ...obs,
            novelId,
          })),
          provider: req.body.provider,
          model: req.body.model,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/preferences/confirm",
    validate({ params: idParamsSchema, body: confirmPreferenceBodySchema }),
    async (req, res, next) => {
      try {
        const data = await confirmAuthorPreference({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.status(201).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete("/:id/v1/preferences/:ruleId", validate({ params: ruleParamsSchema }), async (req, res, next) => {
    try {
      const revoked = await revokeAuthorPreference(paramStr(req.params.ruleId));
      res.json({ success: true, data: { revoked } });
    } catch (error) {
      next(error);
    }
  });

  // D7: Core second-draft plan, selective apply, undo, and safe whole-chapter rewrite preview (#647)
  router.post(
    "/:id/v1/second-draft/plan",
    validate({ params: idParamsSchema, body: secondDraftPlanBodySchema }),
    async (req, res, next) => {
      try {
        const data = await generateSecondDraftPlan({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/second-draft/apply",
    validate({ params: idParamsSchema, body: secondDraftApplyBodySchema }),
    async (req, res, next) => {
      try {
        const data = await applySecondDraftProposals({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/second-draft/undo",
    validate({ params: idParamsSchema, body: secondDraftUndoBodySchema }),
    async (req, res, next) => {
      try {
        const data = await undoSecondDraftReceipt(req.body);
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/chapters/:chapterId/safe-rewrite-preview",
    validate({ params: chapterTargetParamsSchema, body: safeRewritePreviewBodySchema }),
    async (req, res, next) => {
      try {
        const data = await prepareSafeChapterRewriteCandidate({
          novelId: paramStr(req.params.id),
          chapterId: paramStr(req.params.chapterId),
          candidateContent: req.body.candidateContent,
          reason: req.body.reason,
        });
        if (!data.ok) {
          res.status(409).json({ success: false, error: data.reason });
          return;
        }
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  // D5: Isolated multi-route story branching explore, merge preview, and safe merge
  router.post(
    "/:id/v1/branching/explore",
    validate({ params: idParamsSchema, body: branchingExploreBodySchema }),
    async (req, res, next) => {
      try {
        const data = await exploreIsolatedStoryBranches({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/branching/preview-merge",
    validate({ params: idParamsSchema, body: branchingPreviewMergeBodySchema }),
    async (req, res, next) => {
      try {
        const data = await previewStoryBranchMerge(req.body);
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/branching/merge",
    validate({ params: idParamsSchema, body: branchingMergeBodySchema }),
    async (req, res, next) => {
      try {
        const data = await mergeStoryBranchSceneToChapter(req.body);
        if (!data.merged) {
          res.status(409).json({ success: false, error: data.reason, data });
          return;
        }
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );
}
