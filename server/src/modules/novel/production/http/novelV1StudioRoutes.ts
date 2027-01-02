import type { Router } from "express";
import { z } from "zod";
import { validate } from "../../../../middleware/validate";
import { READER_PERSONA_TYPES } from "@ai-novel/shared/types/novel/independentReader";
import {
  AUTHOR_PREFERENCE_DIMENSIONS,
  AUTHOR_PREFERENCE_SCOPES,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import {
  REVISION_ISSUE_SOURCES,
  SECOND_DRAFT_PASS_TYPES,
  SECOND_DRAFT_PROPOSAL_STATUSES,
} from "@ai-novel/shared/types/novel/secondDraftEdit";
import {
  previewBookGoalChangeImpact,
  readConfirmedBookUnderstanding,
} from "../../../../services/novel/understanding";
import { analyzeHistoricalChapterManualEditImpact } from "../../../../services/novel/context";
import { readSavedReaderMemories, runIndependentReaderColdRead } from "../../../../services/novel/reader";
import {
  confirmAuthorPreference,
  proposeAuthorPreferencesFromEdits,
  resolveEffectiveAuthorPreferences,
  revokeAuthorPreference,
} from "../../../../services/novel/personalization";
import {
  applySecondDraftProposals,
  enqueueRevisionIssueIntoSecondDraftSession,
  generateAiSafeChapterRewrite,
  generateSecondDraftPlan,
  getSecondDraftSessionView,
  previewSafeChapterRewriteWithImpact,
  undoSecondDraftReceipt,
  updateSecondDraftPendingSession,
  verifySecondDraftIssueSemantically,
} from "../../../../services/novel/editing";
import {
  applyBranchScene,
  discardBranchDraft,
  latestBranchDraft,
  previewBranchScene,
  exploreIsolatedStoryBranches,
  previewStoryBranchMerge,
  STORY_BRANCH_MERGE_DISABLED_CODE,
  STORY_BRANCH_MERGE_DISABLED_MESSAGE,
} from "../../../../services/novel/branching";
import { registerModelAuditionRoutes } from "./modelAuditionRoutes";
import { registerNovelV1PreferenceRoutes } from "./novelV1PreferenceRoutes"; // Batch3-D3

const ruleParamsSchema = z.object({
  id: z.string().trim().min(1),
  ruleId: z.string().trim().min(1),
});

const chapterTargetParamsSchema = z.object({
  id: z.string().trim().min(1),
  chapterId: z.string().trim().min(1),
});

const issueTargetParamsSchema = z.object({
  id: z.string().trim().min(1),
  proposalId: z.string().trim().min(1),
});

const verifyIssueBodySchema = z.object({
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  forceRefresh: z.boolean().optional(),
});

const readerColdReadBodySchema = z.object({
  fromChapterOrder: z.number().int().min(1).optional(),
  toChapterOrder: z.number().int().min(1),
  persona: z.enum(READER_PERSONA_TYPES).optional(),
  mode: z.enum(["d1_mini_cold_read", "cumulative_chapter_read"]).optional(),
  includeCurveDiagnosis: z.boolean().optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  // Batch3-D1
  revisionId: z.string().trim().min(1).optional(),
  branchId: z.string().trim().min(1).optional(),
  standaloneMode: z.boolean().optional(),
  allowStandaloneSingleChapter: z.boolean().optional(),
}).refine(
  (v) => v.fromChapterOrder == null || v.toChapterOrder >= v.fromChapterOrder,
  { message: "结束章节号不能小于起始章节号" },
).refine(
  (v) => !(v.revisionId && v.branchId && v.branchId !== "main"),
  { message: "不支持同时指定主线历史快照与实验分支" },
);

// Batch3-D1
const readerPersonaQuerySchema = z.enum(READER_PERSONA_TYPES).default("target_reader");

const confirmPreferenceBodySchema = z.object({
  dimension: z.enum(AUTHOR_PREFERENCE_DIMENSIONS),
  title: z.string().trim().min(1).max(120),
  ruleStatement: z.string().trim().min(1).max(600),
  scope: z.enum(AUTHOR_PREFERENCE_SCOPES),
  characterId: z.string().trim().optional().nullable(),
  sceneTag: z.string().trim().optional().nullable(),
  chapterOrder: z.number().int().min(1).optional().nullable(),
  examples: z.array(z.object({
    beforeText: z.string().min(1),
    afterText: z.string().min(1),
    chapterOrder: z.number().int().min(1),
  })).max(6).optional(),
  crossBookAllowed: z.boolean().optional(),
});

const chapterChangeImpactBodySchema = z.object({
  previousContent: z.string(),
  nextContent: z.string(),
  changeKind: z.enum(["edit", "delete", "reorder", "rename", "undo"]).optional(),
  changedFactTerms: z.array(z.string().trim().min(1)).max(20).optional(),
  affectedCharacterNames: z.array(z.string().trim().min(1)).max(20).optional(),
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
}).refine(
  (v) => v.fromChapterOrder == null || v.toChapterOrder == null || v.toChapterOrder >= v.fromChapterOrder,
  { message: "结束章节号不能小于起始章节号" },
);

const secondDraftProposalItemSchema = z.object({
  proposalId: z.string().trim().min(1),
  pass: z.enum(SECOND_DRAFT_PASS_TYPES),
  priority: z.enum(["p0", "p1", "p2"]),
  chapterId: z.string().trim().min(1),
  chapterOrder: z.number().int().min(1),
  chapterTitle: z.string(),
  sourceContentHash: z.string().trim().min(1),
  sourceExactContentHash: z.string().trim().min(1).optional(),
  isWholeChapterRewrite: z.boolean(),
  targetQuote: z.string().min(1),
  replacementText: z.string(),
  quoteVerified: z.boolean(),
  quoteOccurrencesCount: z.number().int().min(0),
  reason: z.string(),
  impactWarning: z.string().nullable().optional(),
  dependsOnChapterOrders: z.array(z.number().int().min(1)).default([]),
  status: z.enum(SECOND_DRAFT_PROPOSAL_STATUSES),
  source: z.enum(REVISION_ISSUE_SOURCES).optional(),
  handoff: z.object({
    source: z.enum(REVISION_ISSUE_SOURCES),
    sourceLabel: z.string().optional(),
    readerFeedback: z.string().nullable().optional(),
    keepFacts: z.array(z.string()).optional(),
    affectedChapterOrders: z.array(z.number().int().min(1)).optional(),
    authorNote: z.string().nullable().optional(),
    modifiedContentHash: z.string().nullable().optional(),
  }).nullable().optional(),
});

const secondDraftEnqueueIssueBodySchema = z.object({
  chapterId: z.string().trim().min(1).optional(),
  chapterOrder: z.number().int().min(1),
  pass: z.enum(SECOND_DRAFT_PASS_TYPES).optional(),
  priority: z.enum(["p0", "p1", "p2"]).optional(),
  source: z.enum(REVISION_ISSUE_SOURCES),
  reason: z.string().trim().min(2).max(1200),
  targetQuote: z.string().trim().max(1200).nullable().optional(),
  replacementText: z.string().trim().max(4000).nullable().optional(),
  readerFeedback: z.string().trim().max(1200).nullable().optional(),
  keepFacts: z.array(z.string().trim().min(1).max(300)).max(8).optional(),
  affectedChapterOrders: z.array(z.number().int().min(1)).max(20).optional(),
  impactWarning: z.string().trim().max(600).nullable().optional(),
});

const secondDraftUndoEntrySchema = z.object({
  proposalId: z.string().trim().min(1),
  chapterId: z.string().trim().min(1),
  chapterOrder: z.number().int().min(1),
  beforeContent: z.string().optional(),
  afterContent: z.string().optional(),
  beforeContentHash: z.string().trim().min(1),
  afterContentHash: z.string().trim().min(1),
  beforeExactContentHash: z.string().trim().min(1).optional(),
  afterExactContentHash: z.string().trim().min(1).optional(),
});

const secondDraftUndoReceiptSchema = z.object({
  receiptId: z.string().trim().min(1),
  novelId: z.string().trim().min(1),
  snapshotId: z.string().trim().min(1),
  appliedAt: z.string().trim().min(1),
  entries: z.array(secondDraftUndoEntrySchema).min(1).max(50),
});

const secondDraftApplyBodySchema = z.object({
  proposals: z.array(secondDraftProposalItemSchema).min(1).max(50),
  excludeProposalIds: z.array(z.string().trim().min(1)).optional(),
  label: z.string().trim().max(160).optional(),
  expectedSessionId: z.string().trim().min(1).optional(),
  expectedPlanId: z.string().trim().min(1).optional(),
  expectedUpdatedAt: z.string().trim().min(1).optional(),
});

const secondDraftUndoBodySchema = z.object({
  receipt: secondDraftUndoReceiptSchema,
  proposalId: z.string().trim().min(1).optional(),
});

const safeRewritePreviewBodySchema = z.object({
  candidateContent: z.string().min(1),
  reason: z.string().trim().min(1).max(400),
});

const safeRewriteGenerateBodySchema = z.object({
  reason: z.string().trim().min(1).max(400),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const secondDraftSessionUpdateBodySchema = z.object({
  excludedProposalIds: z.array(z.string().trim().min(1)).max(50).optional(),
  proposalStatuses: z.record(z.string().trim().min(1), z.enum(SECOND_DRAFT_PROPOSAL_STATUSES)).optional(),
  clearSession: z.boolean().optional(),
  expectedSessionId: z.string().trim().min(1).optional(),
  expectedPlanId: z.string().trim().min(1).optional(),
  expectedUpdatedAt: z.string().trim().min(1).optional(),
});

const branchingExploreBodySchema = z.object({
  forkAfterChapterOrder: z.number().int().min(1),
  authorQuestion: z.string().trim().min(2).max(600),
  projectionChapters: z.number().int().min(1).max(12).optional(),
  includeTrialScene: z.boolean().optional(),
  saveDraft: z.boolean().optional(),
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

const branchDraftSchema = z.object({ sessionId: z.string().min(1) }).strict();
const branchSceneTargetSchema = branchDraftSchema.extend({
  branchId: z.string().min(1),
  targetChapterId: z.string().min(1),
});
const branchSceneSelectionSchema = branchSceneTargetSchema.extend({
  targetChapterOrder: z.number().int().positive(),
  targetHash: z.string().min(1),
  targetUpdatedAt: z.string().datetime(),
  offset: z.number().int().nonnegative(),
  original: z.string().min(1),
  confirmed: z.literal(true),
});

const storyBranchRouteSchema = z.object({
  branchId: z.string().trim().min(1),
  routeKey: z.string().trim().min(1),
  label: z.string(),
  summary: z.string(),
  advantages: z.array(z.string()).default([]),
  risksAndCosts: z.array(z.string()).default([]),
  requiredEarlierSetups: z.array(z.string()).default([]),
  futureChapterProjections: z.array(z.object({
    chapterOrder: z.number().int().min(1),
    beatSummary: z.string(),
  })).default([]),
  endingImpact: z.string().default(""),
  trialSceneDraft: z.string().nullable().optional(),
});

const storyBranchSessionSchema = z.object({
  sessionId: z.string().trim().min(1),
  novelId: z.string().trim().min(1),
  forkAfterChapterOrder: z.number().int().min(1),
  forkChapterId: z.string().trim().min(1),
  baselineChapterHash: z.string().trim().min(1),
  authorQuestion: z.string(),
  comparisonSummary: z.string(),
  routes: z.array(storyBranchRouteSchema).min(1).max(8),
  status: z.enum(["draft", "merged", "discarded"]),
  mainlineUntouched: z.boolean(),
  createdAt: z.string().trim().min(1),
});

const branchingPreviewMergeBodySchema = z.object({
  session: storyBranchSessionSchema,
  branchId: z.string().trim().min(1),
  mode: z.enum(["whole_route", "single_trial_scene"]),
  targetChapterId: z.string().trim().min(1).optional(),
});

const goalChangePreviewBodySchema = z.object({
  nextEndingDirection: z.string().trim().max(1000).nullable().optional(),
  nextCoreConflict: z.string().trim().max(1000).nullable().optional(),
  nextForbiddenDirections: z.array(z.string().trim().min(1).max(300)).max(40).optional(),
  nextStyleTone: z.string().trim().max(500).nullable().optional(),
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

  // D2: Confirmed book understanding summary (optionally scoped to asOfChapter)
  router.get("/:id/v1/understanding", validate({ params: idParamsSchema }), async (req, res, next) => {
    try {
      const asOfChapter = typeof req.query.asOfChapter === "string"
        && Number.isInteger(Number(req.query.asOfChapter))
        && Number(req.query.asOfChapter) >= 1
        ? Number(req.query.asOfChapter)
        : undefined;
      const data = await readConfirmedBookUnderstanding(
        paramStr(req.params.id),
        asOfChapter !== undefined ? { asOfChapter } : undefined,
      );
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  // D2: Read-only preview of how changing book goal affects already-written chapters & payoffs
  router.post(
    "/:id/v1/understanding/goal-change-preview",
    validate({ params: idParamsSchema, body: goalChangePreviewBodySchema }),
    async (req, res, next) => {
      try {
        const data = await previewBookGoalChangeImpact({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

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

  // Batch3-D1: saved reading memories with staleness against the current manuscript
  router.get("/:id/v1/reader/memories", validate({ params: idParamsSchema }), async (req, res, next) => {
    try {
      const data = await readSavedReaderMemories({
        novelId: paramStr(req.params.id),
        persona: readerPersonaQuerySchema.parse(req.query.persona),
      });
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  // D3: Author preference stack read, propose, confirm, revoke
  registerModelAuditionRoutes(router);
  registerNovelV1PreferenceRoutes({ router, idParamsSchema }); // Batch3-D3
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
      const revoked = await revokeAuthorPreference(paramStr(req.params.ruleId), {
        novelId: paramStr(req.params.id),
      });
      res.json({ success: true, data: { revoked } });
    } catch (error) {
      next(error);
    }
  });

  // D7: Core second-draft plan, selective apply, undo, session persistence, and safe whole-chapter rewrite (#647)
  router.get("/:id/v1/second-draft/session", validate({ params: idParamsSchema }), async (req, res, next) => {
    try {
      const data = await getSecondDraftSessionView(paramStr(req.params.id));
      res.json({ success: true, data });
    } catch (error) {
      next(error);
    }
  });

  router.put(
    "/:id/v1/second-draft/session",
    validate({ params: idParamsSchema, body: secondDraftSessionUpdateBodySchema }),
    async (req, res, next) => {
      try {
        const data = await updateSecondDraftPendingSession({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  // Stage A (A3): Enqueue a revision issue (from Independent Reader, Focused Review, etc.) into the active session
  router.post(
    "/:id/v1/second-draft/session/issues",
    validate({ params: idParamsSchema, body: secondDraftEnqueueIssueBodySchema }),
    async (req, res, next) => {
      try {
        const data = await enqueueRevisionIssueIntoSecondDraftSession({
          novelId: paramStr(req.params.id),
          issue: req.body,
        });
        res.status(201).json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  // Stage A (A9): Explicit on-demand AI semantic verification for a complex revision issue (cached by prose hash)
  router.post(
    "/:id/v1/second-draft/session/issues/:proposalId/verify",
    validate({ params: issueTargetParamsSchema, body: verifyIssueBodySchema }),
    async (req, res, next) => {
      try {
        const data = await verifySecondDraftIssueSemantically({
          novelId: paramStr(req.params.id),
          proposalId: paramStr(req.params.proposalId),
          provider: req.body.provider,
          model: req.body.model,
          forceRefresh: req.body.forceRefresh,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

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
        const data = await undoSecondDraftReceipt({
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
    "/:id/v1/chapters/:chapterId/safe-rewrite-preview",
    validate({ params: chapterTargetParamsSchema, body: safeRewritePreviewBodySchema }),
    async (req, res, next) => {
      try {
        const data = await previewSafeChapterRewriteWithImpact({
          novelId: paramStr(req.params.id),
          chapterId: paramStr(req.params.chapterId),
          candidateContent: req.body.candidateContent,
          reason: req.body.reason,
        });
        if (!data.ok) {
          res.status(409).json({ success: false, error: data.reason, uiMessage: data.uiMessage });
          return;
        }
        res.json({ success: true, data: data.preview });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/chapters/:chapterId/safe-rewrite-generate",
    validate({ params: chapterTargetParamsSchema, body: safeRewriteGenerateBodySchema }),
    async (req, res, next) => {
      try {
        const data = await generateAiSafeChapterRewrite({
          novelId: paramStr(req.params.id),
          chapterId: paramStr(req.params.chapterId),
          reason: req.body.reason,
          provider: req.body.provider,
          model: req.body.model,
        });
        if (!data.ok) {
          res.status(409).json({ success: false, error: data.reason, uiMessage: data.uiMessage });
          return;
        }
        res.json({ success: true, data: data.preview });
      } catch (error) {
        next(error);
      }
    },
  );

  // P0-3 / F4: Read-only three-layer change impact analysis for historical chapter edits
  router.post(
    "/:id/v1/chapters/:chapterId/change-impact",
    validate({ params: chapterTargetParamsSchema, body: chapterChangeImpactBodySchema }),
    async (req, res, next) => {
      try {
        const data = await analyzeHistoricalChapterManualEditImpact({
          novelId: paramStr(req.params.id),
          chapterId: paramStr(req.params.chapterId),
          ...req.body,
        });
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
        const data = await previewStoryBranchMerge({
          novelId: paramStr(req.params.id),
          ...req.body,
        });
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get("/:id/v1/branching/draft", validate({ params: idParamsSchema }), async (req, res, next) => {
    try {
      res.json({ success: true, data: await latestBranchDraft(paramStr(req.params.id)) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/:id/v1/branching/discard",
    validate({ params: idParamsSchema, body: branchDraftSchema }),
    async (req, res, next) => {
      try {
        const data = await discardBranchDraft(paramStr(req.params.id), req.body.sessionId);
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post("/:id/v1/branching/scene-target",
    validate({ params: idParamsSchema, body: branchSceneTargetSchema }),
    async (req, res, next) => {
      try {
        const data = await previewBranchScene(paramStr(req.params.id), req.body);
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post("/:id/v1/branching/apply-scene",
    validate({ params: idParamsSchema, body: branchSceneSelectionSchema }),
    async (req, res, next) => {
      try {
        const data = await applyBranchScene(paramStr(req.params.id), req.body);
        res.json({ success: true, data });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/:id/v1/branching/merge",
    validate({ params: idParamsSchema }),
    (_req, res) => {
      res.status(403).json({
        success: false,
        code: STORY_BRANCH_MERGE_DISABLED_CODE,
        error: STORY_BRANCH_MERGE_DISABLED_MESSAGE,
        uiMessage: { key: "serviceErrors:storyBranchMergeDisabled" },
        data: {
          merged: false,
          reason: STORY_BRANCH_MERGE_DISABLED_MESSAGE,
          uiMessage: { key: "serviceErrors:storyBranchMergeDisabled" },
          prerequisiteWarnings: [],
        },
      });
    },
  );
}
