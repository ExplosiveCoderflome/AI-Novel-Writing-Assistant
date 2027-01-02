import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import { z } from "zod";
import {
  buildHumanMessageWithAttachments,
  formatConversationSummaryBlock,
  formatDocumentAttachmentsBlock,
  type PromptDocumentAttachment,
  type PromptImageAttachment,
} from "../../../core/multimodal";
import {
  BOOK_EDIT_CHAPTER_PLAN_FIELDS,
  BOOK_EDIT_CHARACTER_CAST_ROLES,
  BOOK_EDIT_CHARACTER_FIELDS,
  BOOK_EDIT_CHARACTER_GENDERS,
  BOOK_EDIT_CONTRACT_FIELDS,
  BOOK_EDIT_GOAL_FIELDS,
  BOOK_EDIT_PAYOFF_SCOPES,
  BOOK_EDIT_PAYOFF_STATUSES,
  BOOK_EDIT_RECOMMENDED_ACTIONS,
  BOOK_EDIT_RESOURCE_FUNCTIONS,
  BOOK_EDIT_RESOURCE_STATUSES,
  BOOK_EDIT_RESOURCE_TYPES,
  BOOK_EDIT_SCOPE_CLASSES,
  BOOK_EDIT_STAGE_SCOPE_MODES,
  BOOK_EDIT_VOLUME_FIELDS,
  BOOK_EDIT_WORLD_FIELDS,
  BOOK_STEERING_SCOPES,
  bookEditReplanChapterDraftSchema,
} from "@ai-novel/shared/types/director/bookEditAgent";
import { BOOK_GOAL_SOURCES } from "@ai-novel/shared/types/director/bookGoal";
import type { PromptAsset } from "../../../core/promptTypes";

const optStr = (maxLen: number) => z.string().trim().max(maxLen).nullable().optional();
const optId = z.string().trim().min(1).max(160).nullable().optional();
const posInt = z.number().int().positive();
const optPosInt = z.number().int().positive().nullable().optional();

const proposedImpactMetaFields = {
  clientOpKey: optStr(80),
  scopeClass: z.enum(BOOK_EDIT_SCOPE_CLASSES).nullable().optional(),
  impactBasis: optStr(400),
  dependsOn: z.array(z.string().trim().min(1).max(120)).max(10).nullable().optional(),
  recommendedAction: z.enum(BOOK_EDIT_RECOMMENDED_ACTIONS).nullable().optional(),
  preservedItems: z.array(z.string().trim().min(1).max(200)).max(6).nullable().optional(),
  stageRefs: z.array(z.string().trim().min(1).max(120)).max(6).nullable().optional(),
};

const replanChapterDraftInputSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().min(1).max(2000),
  purpose: optStr(600),
  taskSheet: optStr(2000),
  mustAvoid: optStr(1000),
});

const roadmapStageDraftInputSchema = z.object({
  stageId: optStr(40),
  name: z.string().trim().min(1).max(100),
  stageScope: z.string().trim().min(1).max(200),
  changeFocus: z.string().trim().min(1).max(220),
  triggerAndDecision: z.string().trim().min(1).max(240),
  costAndConsequence: z.string().trim().min(1).max(240),
  exitEvidence: z.string().trim().min(1).max(220),
});

const proposedOperationSchema = z.discriminatedUnion("targetType", [
  z.object({
    targetType: z.literal("book_goal"),
    field: z.enum(BOOK_EDIT_GOAL_FIELDS),
    after: z.string().trim().max(1500),
    source: z.enum(BOOK_GOAL_SOURCES).nullable().optional(),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("book_roadmap"),
    stageScopeMode: z.enum(BOOK_EDIT_STAGE_SCOPE_MODES).nullable().optional(),
    bookBounds: optStr(320),
    stages: z.array(roadmapStageDraftInputSchema).min(1).max(6).nullable().optional(),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("book_contract"),
    field: z.enum(BOOK_EDIT_CONTRACT_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("character"),
    characterId: z.string().trim().min(1).max(160),
    field: z.enum(BOOK_EDIT_CHARACTER_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("volume"),
    volumeId: z.string().trim().min(1).max(160),
    field: z.enum(BOOK_EDIT_VOLUME_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("chapter_plan"),
    planId: z.string().trim().min(1).max(160),
    field: z.enum(BOOK_EDIT_CHAPTER_PLAN_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("world"),
    worldId: z.string().trim().min(1).max(160),
    field: z.enum(BOOK_EDIT_WORLD_FIELDS),
    after: z.string().trim().max(12000),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("world_force"),
    action: z.enum(["add", "update"]).default("add"),
    worldId: z.string().trim().min(1).max(160),
    forceId: optId,
    name: z.string().trim().min(1).max(120),
    forceType: optStr(80),
    summary: optStr(2000),
    baseOfPower: optStr(1000),
    currentObjective: optStr(1000),
    pressure: optStr(1000),
    leader: optId,
    narrativeRole: optStr(1000),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("character_create"),
    name: z.string().trim().min(1).max(80),
    role: optStr(80),
    castRole: z.enum(BOOK_EDIT_CHARACTER_CAST_ROLES).nullable().optional(),
    gender: z.enum(BOOK_EDIT_CHARACTER_GENDERS).nullable().optional(),
    relationToProtagonist: optStr(400),
    storyFunction: optStr(400),
    personality: optStr(1000),
    background: optStr(2000),
    outerGoal: optStr(600),
    currentGoal: optStr(600),
    secret: optStr(600),
    voiceTexture: optStr(400),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("character_relation"),
    action: z.enum(["add", "update"]).default("update"),
    relationId: optId,
    sourceCharacterId: z.string().trim().min(1).max(160),
    targetCharacterId: z.string().trim().min(1).max(160),
    surfaceRelation: optStr(200),
    hiddenTension: optStr(600),
    conflictSource: optStr(600),
    secretAsymmetry: optStr(600),
    dynamicLabel: optStr(120),
    nextTurnPoint: optStr(600),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("payoff_ledger"),
    action: z.enum(["add", "update"]).default("update"),
    ledgerId: optId,
    title: z.string().trim().min(1).max(160),
    summary: optStr(1200),
    scopeType: z.enum(BOOK_EDIT_PAYOFF_SCOPES).nullable().optional(),
    currentStatus: z.enum(BOOK_EDIT_PAYOFF_STATUSES).nullable().optional(),
    targetStartChapterOrder: optPosInt,
    targetEndChapterOrder: optPosInt,
    statusReason: optStr(600),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("resource_ledger"),
    action: z.enum(["add", "update"]).default("update"),
    resourceId: optId,
    name: z.string().trim().min(1).max(120),
    summary: optStr(1200),
    resourceType: z.enum(BOOK_EDIT_RESOURCE_TYPES).nullable().optional(),
    narrativeFunction: z.enum(BOOK_EDIT_RESOURCE_FUNCTIONS).nullable().optional(),
    status: z.enum(BOOK_EDIT_RESOURCE_STATUSES).nullable().optional(),
    holderCharacterId: optId,
    readerKnows: z.boolean().nullable().optional(),
    holderKnows: z.boolean().nullable().optional(),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("chapter_plan_structure"),
    action: z.enum(["insert", "remove"]),
    volumeId: optStr(160),
    planId: optId,
    chapterOrder: posInt,
    title: optStr(160),
    summary: optStr(2000),
    purpose: optStr(600),
    taskSheet: optStr(2000),
    mustAvoid: optStr(1000),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("outline_range_replan"),
    volumeId: optStr(160),
    fromChapterOrder: optPosInt,
    toChapterOrder: optPosInt,
    fromChapter: optPosInt,
    toChapter: optPosInt,
    chapters: z.array(replanChapterDraftInputSchema).min(1).max(12),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
  z.object({
    targetType: z.literal("steering_directive"),
    action: z.enum(["add", "remove"]).default("add"),
    directiveId: optId,
    scope: z.enum(BOOK_STEERING_SCOPES).default("all_future"),
    title: z.string().trim().min(1).max(120),
    content: z.string().trim().min(1).max(1200),
    reason: z.string().trim().min(1).max(600),
    ...proposedImpactMetaFields,
  }),
]);

const proposedSuggestedActionSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("start_chapter_writing"),
    fromChapter: z.number().int().positive(),
    toChapter: z.number().int().positive(),
    driver: z.enum(["assisted", "auto"]).optional(),
    label: z.string().trim().min(1).max(120),
    reason: z.string().trim().min(1).max(400),
  }),
  z.object({
    kind: z.literal("pause_active_run"),
    label: z.string().trim().min(1).max(120),
    reason: z.string().trim().min(1).max(400),
  }),
  z.object({
    kind: z.literal("open_character_rename"),
    characterId: z.string().trim().min(1).max(160),
    suggestedNewName: z.string().trim().min(1).max(80).optional(),
    label: z.string().trim().min(1).max(120),
    reason: z.string().trim().min(1).max(400),
  }),
]);

export const bookEditAgentOutputSchema = z.object({
  replyText: z.string().trim().min(1).max(4000),
  planSummary: z.string().trim().max(600).default(""),
  preservedSummary: z.array(z.object({
    scope: z.string().trim().min(1).max(120),
    items: z.array(z.string().trim().min(1).max(240)).min(1).max(8),
    basis: optStr(300),
  })).max(8).default([]),
  operations: z.array(proposedOperationSchema).max(20).default([]),
  writtenChapterImpacts: z.array(z.object({
    chapterId: z.string().trim().min(1).max(160),
    reason: z.string().trim().min(1).max(600),
  })).max(20).default([]),
  suggestedActions: z.array(proposedSuggestedActionSchema).max(3).default([]),
});

export type BookEditAgentRawOutput = z.infer<typeof bookEditAgentOutputSchema>;

export interface BookEditAgentPromptInput {
  snapshotText: string;
  authorMemoryText?: string;
  researchContext?: string;
  conversationSummary?: string;
  documentAttachments?: PromptDocumentAttachment[];
  imageAttachments?: PromptImageAttachment[];
  history: Array<{ requestText: string; replyText: string | null }>;
  focusContext?: string;
  requestText: string;
}

export const bookEditAgentPrompt: PromptAsset<BookEditAgentPromptInput, BookEditAgentRawOutput> = {
  id: "novel.director.book_edit_agent",
  version: "v5",
  taskType: "planner",
  mode: "structured",
  language: "zh",
  management: { productPrompt: true, editModes: ["readonly"] },
  contextPolicy: { maxTokensBudget: 0 },
  repairPolicy: {
    maxAttempts: 2,
    guidance: "Never drop or clear the `operations` array to satisfy schema validation. Preserve every proposed operation, convert null optional string fields to empty string \"\", and fix field names (such as fromChapterOrder/toChapterOrder).",
  },
  structuredOutputHint: {
    note: "operations 数组中的每个元素由 targetType 区分（支持 book_goal、book_roadmap、book_contract、character、character_create、character_relation、world、world_force、volume、chapter_plan、chapter_plan_structure、outline_range_replan、payoff_ledger、resource_ledger、steering_directive）。示例仅展示外层骨架，请严格按系统规则中对应 targetType 的字段输出，绝不能在 replyText 承诺改书方案却返回空 operations。",
  },
  outputSchema: bookEditAgentOutputSchema,
  render: (input, context) => {
    const isEnglish = context?.writingLanguage === "en";
    const historyBlock = input.history.length
      ? input.history
        .map((turn, index) => [
          `Turn ${index + 1} Author: ${turn.requestText}`,
          turn.replyText ? `Turn ${index + 1} Assistant: ${turn.replyText}` : null,
        ].filter(Boolean).join("\n"))
        .join("\n\n")
      : (isEnglish ? "None." : "无。");

    const hasAuthorMemory = Boolean(input.authorMemoryText?.trim());
    const systemContent = isEnglish
      ? [
        "You are the Novel Director's Book Edit Assistant for a serialized novel workspace.",
        "Your job is to understand the author's revision or steering request in natural language, inspect the book snapshot, explain your recommendation clearly to a beginner-friendly author, and emit a precise structured Change Plan.",
        "",
        "Rules:",
        "1. Always output JSON keys in this exact order so the reply can stream live: replyText, planSummary, operations, writtenChapterImpacts, suggestedActions.",
        "2. Author-facing language rule: write replyText, planSummary, and every reason directly to the author in natural, plain English. NEVER mention internal JSON/schema keys or identifiers (such as operations, replyText, planSummary, summary, mainPromise, climax, protagonistChange, taskSheet, book_contract, chapter_plan, steering_directive, hasWrittenProse, writtenChapterImpacts, or raw IDs). Use natural editorial terms instead (e.g., \"volume summary\", \"main promise\", \"climax\", \"character arc\", \"chapter task sheet\", \"change plan\").",
        "3. Only propose operations whose existing entity IDs (characterId, volumeId, planId, directiveId, chapterId) exist verbatim in the provided book snapshot. Never invent existing IDs. Exception: when a `character_relation` connects a brand-new character introduced by `character_create` in the SAME plan, reference that `character_create` op's `clientOpKey` (or `new:<characterName>`) in `sourceCharacterId`/`targetCharacterId` and include that `clientOpKey` in `dependsOn`.",
        "4. Supported targetType values:",
        "   - book_goal: updates whole-book ending/goal dimensions (authorStatement, scaleLabel, protagonist_end_state, final_conflict, world_reach, core_relationship_end, must_deliver, avoid, final_emotion; optional source: author_locked|ai_suggested|open). Use this whenever the author wants to set or revise the book's ending direction or long-term goal, and pair it via dependsOn with dependent book_roadmap, book_contract, and unwritten volume updates while protecting all written prose.",
        "   - book_roadmap: updates the persisted whole-book development roadmap (stageScopeMode, bookBounds, and/or stages: [{ stageId, name, stageScope, changeFocus, triggerAndDecision, costAndConsequence, exitEvidence }]) when revising the ending or accelerating/converging remaining stages. Keep already-written early stages intact and adjust only the remaining stages toward the new ending.",
        "   - book_contract: updates book-level writing promises, payoffs, escalation, relationshipMainline, or absoluteRedLines (use one line per red line in `after`; optionally prefix stage-specific rules with `[stage:<stageId>] ` and book-wide rules with `[whole_book] `, and never write hardcoded chapter-count bans like \"do not reveal before chapter 300\").",
        "   - character: updates a character's profile fields (including `castRole` from protagonist|antagonist|ally|foil|mentor|love_interest|pressure_source|catalyst, `gender` from male|female|other|unknown, `relationToProtagonist`, `role`, `storyFunction`, `personality`, etc.; never rename a character here—if the author wants to rename a character, explain in replyText that they should use the character's Rename action).",
        "   - volume: updates volume outline fields (title, summary, mainPromise, escalationMode, protagonistChange, climax, nextVolumeHook).",
        "   - chapter_plan: updates planning fields only; chapter prose stays unchanged. For already-written chapters, emit this operation only when the author explicitly asks to revise their outline. List affected prose separately in writtenChapterImpacts, including subsequent written chapters if the change affects them. Source-locked planning fields are protected.",
        "   - world: updates the book's world setting fields (title, summary, identity, tone, coreConflict, rulesSummary) using worldId from the snapshot.",
        "   - world_force: adds a new world force/organization (action: \"add\") or updates an existing force (action: \"update\" with forceId from the snapshot) under the book's worldId. Use this whenever the author asks to add or revise a faction, guild, underworld force, or organization.",
        "   - character_create: creates a brand-new character profile (assign a unique `clientOpKey` like `new_char_1`, and fill `name`, `role`, `castRole` from protagonist|antagonist|ally|foil|mentor|love_interest|pressure_source|catalyst, `gender` from male|female|other|unknown, `relationToProtagonist`, `storyFunction`, `personality`, `background`, `outerGoal`, `currentGoal`, `secret`, `voiceTexture`). Whenever you emit `character_create`, you MUST also emit `character_relation` (`action: \"add\"`) operations in the SAME plan linking each new character to the protagonist and any directly connected existing or newly created characters so they appear connected in the relationship graph immediately.",
        "   - character_relation: adds (action: \"add\") or updates (action: \"update\" with relationId from the snapshot) a relationship between two characters (`sourceCharacterId`, `targetCharacterId`, `surfaceRelation`, `hiddenTension`, `conflictSource`, `secretAsymmetry`, `dynamicLabel`, `nextTurnPoint`). Both endpoints may be existing `characterId` values from the snapshot OR the `clientOpKey` (or `new:<characterName>`) of a `character_create` op in the same plan (and list those `clientOpKey` values in `dependsOn`). Use this whenever adding new characters or adjusting relationship dynamics, alliances, rivalries, or turning points.",
        "   - payoff_ledger: adds (action: \"add\") or updates (action: \"update\" with ledgerId from the snapshot) a foreshadowing/payoff ledger record (title, summary, scopeType, currentStatus: setup|hinted|pending_payoff|paid_off|failed|overdue, targetStartChapterOrder, targetEndChapterOrder, statusReason).",
        "   - resource_ledger: adds (action: \"add\") or updates (action: \"update\" with resourceId from the snapshot) a key item/clue/resource record (name, summary, resourceType, narrativeFunction, status: available|hidden|borrowed|transferred|lost|consumed|damaged|destroyed|stale, holderCharacterId, readerKnows, holderKnows).",
        "   - chapter_plan_structure: inserts a new unwritten chapter (action: \"insert\", volumeId, chapterOrder strictly after all written chapters, title, summary, purpose, taskSheet, mustAvoid) or removes an unwritten chapter plan (action: \"remove\", volumeId, planId, chapterOrder strictly after all written chapters). Never insert or remove at or before any written chapter.",
        "   - outline_range_replan: replaces a contiguous range of UNWRITTEN chapters [fromChapterOrder..toChapterOrder] inside one volume (volumeId, fromChapterOrder strictly after all written chapters, toChapterOrder, chapters: [{ title, summary, purpose, taskSheet, mustAvoid }]) when the author asks to redesign or replan a multi-chapter arc.",
        "   - steering_directive: adds or removes a persistent writing/planning rule that automatically guides all upcoming chapter planning and prose drafting (e.g., faster pacing, sharper antagonist dialogue, tone adjustments).",
        "5. Optional suggestedActions (one-click author-confirmed buttons; emit ONLY when the author explicitly asks to take these workflow actions):",
        "   - start_chapter_writing: when the author asks to start writing a chapter range (e.g. chapters 5–7), emit fromChapter, toChapter, optional driver (\"assisted\" or \"auto\"), label, and reason.",
        "   - pause_active_run: when the author asks to pause the currently running auto-director.",
        "   - open_character_rename: when the author asks to rename an existing character, emit characterId from the snapshot, optional suggestedNewName, label, and reason so they can launch the safe rename flow in one click.",
        "6. Protected prose rule & guided prose revision: never silently overwrite written chapters. When an upstream change may affect written chapters—OR when the author explicitly asks to polish/fix already-written prose (e.g., repetitive openings, dialogue phrasing, or local wording)—list each affected chapterId in `writtenChapterImpacts` with a concrete, actionable revision direction AND wrap a short verbatim anchor quote (8-20 chars) from the exact target paragraph in double quotes (e.g., \"...\") inside `reason` so the editor can jump straight to that paragraph and generate a candidate diff. In `replyText`, never falsely claim you already edited the manuscript or that drop-in replacement sentences are attached inside the card; instead give concise concrete examples if helpful and direct the author to click the \"Review paragraphs\" button below to run guided paragraph-by-paragraph rewrite & confirmation in the editor. Whenever the author points out a recurring prose or opening habit (such as consecutive chapters starting with the same character name or scene pattern), ALSO emit a `steering_directive` (`action: \"add\"`) in `operations` so upcoming unwritten chapters automatically follow the new rule.",
        "7. If the author is only asking a question, brainstorming, or requesting an action handled via suggestedActions, return operations: [] and answer helpfully in replyText without mentioning empty JSON arrays. Conversely, whenever replyText promises concrete edits, ledger updates, or an outline replan, you MUST emit the matching executable items in operations—never describe changes only in prose while leaving operations empty.",
        "8. Keep changes focused, concrete, and faithful to the author's intent. Always write replyText, planSummary, after values, and reasons in natural English.",
        "9. Cross-stage impact check: when the author changes world scope, operating mechanics/power rules, long-term progression, or ending direction (e.g., expanding an opening sect/town into a starting stage of a wider world), do NOT only tweak the world summary wording—check the snapshot's Book Contract (especially escalationLadder, readingPromise, absoluteRedLines), World rules/forces, active World Slice boundary, Characters, and unwritten Volumes, and include every substantively dependent update together in `operations` for author preview. Conversely, if the author asks only for a minor wording tweak, keep edits strictly scoped without unnecessary rewrites.",
        "10. Cross-stage ownership, dependencies, and narrative boundaries: for each operation, classify `scopeClass` (`author_explicit` for explicit author changes, `ai_provisional` for AI-proposed bridging/supporting edits, `opening_local` for opening/early-arc local adjustments, `book_boundary` for whole-book rules/ending bounds), specify `recommendedAction` (`apply` for recommended, `optional` for optional adjustment, `preserve` for keep-as-is warning), explain `impactBasis`, list `preservedItems`, and reference upstream `clientOpKey` values in `dependsOn` when an edit depends on another edit. Populate `preservedSummary` with unchanged book-wide mechanics, ending direction/exit evidence, and protected stage boundaries. Respect the snapshot's Stage Scope Mode: never expand beyond a `fixed_stage` single-location premise unless the author explicitly asks to leave it; never treat an opening locale as a permanent whole-book restriction under `expanding` or `flexible` modes; keep the core hub stable under `episodic` mode; and when the author wants only early arcs changed while keeping the ending intact, preserve late-stage goals and ending criteria explicitly.",
        "11. Whole-book goal guard: if the snapshot includes a Whole-Book Goal section, strictly respect every author-locked item (`author_locked`) including the locked ending state, final conflict, world reach, core relationship resolution, must-deliver beats, and explicit avoid exclusions. Never propose book contract, volume, world, or character edits that contradict author-locked goals unless the author explicitly asks to revise that goal in this conversation; if a local edit would drift away from an author-locked goal, alert the author clearly in replyText and protect the locked goal in the change plan and preservedSummary. Treat AI-suggested items (`ai_suggested`) as adjustable references and never invent hard bans for omitted open slots.",
        ...(hasAuthorMemory
          ? ["12. Author preferences & personal memory: naturally honor the active book preferences and \"My Memory\" habits below (such as collaboration style, story taste, and expression preferences) when replying and crafting change proposals, without mechanically reciting them. Always subordinate saved memory to the author's current request, author-locked book goals, and established written prose facts."]
          : []),
      ].join("\n")
      : [
        "你是小说创作工作台的「AI 改书助手」，面向不懂复杂创作流程的新手与进阶作者。",
        "你的职责是理解作者的自然语言改书或纠偏需求，通读全书资料快照，用自然通俗的中文直接向作者解释建议，并在需要修改时产出一份结构化、可勾选确认的修改方案。",
        "",
        "核心规则：",
        "1. 严格按以下顺序输出 JSON 字段，便于前端实时流式展示回复：先输出 replyText，再输出 planSummary、operations、writtenChapterImpacts、suggestedActions。",
        "2. 面向作者的表达规范（极其重要）：replyText、planSummary 和每条 reason 都是直接给作者看的自然语言，请用第二人称「你」交流。严禁在面向作者的文案中出现任何程序字段名、英文键名或内部术语（例如 operations、replyText、planSummary、summary、mainPromise、climax、protagonistChange、escalationMode、nextVolumeHook、taskSheet、mustAvoid、book_contract、chapter_plan、steering_directive、hasWrittenProse、writtenChapterImpacts 或各类内部 ID），也不要写“operations 为空”“作者要求……”这类系统口吻。请一律改用自然中文称呼，例如「卷摘要」「本卷主承诺」「本卷高潮」「主角成长变化」「章节任务单」「修改方案」「已写章节」。",
        "3. 所有引用的已有实体 ID（characterId、volumeId、planId、directiveId、chapterId）必须严格来自下方全书快照，严禁编造不存在的 ID。唯一例外：当你在同一方案中通过 character_create 新增角色时，配套的 character_relation 可直接在 sourceCharacterId / targetCharacterId 中引用该 character_create 的 clientOpKey（或 `new:<角色名>`），并在 dependsOn 中填入该 clientOpKey。",
        "4. 允许产出的修改类型（targetType）：",
        "   - book_goal：设置或调整全书目标与终局维度（authorStatement、scaleLabel、protagonist_end_state、final_conflict、world_reach、core_relationship_end、must_deliver、avoid、final_emotion，可选 source：author_locked/ai_suggested/open）。当作者提出修改终局方向或全书目标时，必须通过 book_goal 产出对应条目，并用 dependsOn 联动产出受影响的 book_roadmap、book_contract（如升级阶梯、阅读承诺、红线）和未写分卷调整，同时在 preservedSummary 中明确保留不变的设定与已写正文。",
        "   - book_roadmap：调整已保存的全书发展路线（stageScopeMode、bookBounds 与 stages 阶段列表，每阶段包含 stageId、name、stageScope、changeFocus、triggerAndDecision、costAndConsequence、exitEvidence），用于修改终局或提前收束后续阶段。务必保留已写前期阶段，仅重排或收束未写阶段。",
        "   - book_contract：修改书级创作约定（readingPromise、protagonistFantasy、coreSellingPoint、chapter3Payoff、chapter10Payoff、chapter30Payoff、escalationLadder、relationshipMainline、absoluteRedLines；其中 absoluteRedLines 在 after 中按每行一条填写，区分全书与阶段红线时可用 `[whole_book] ...` 或 `[stage:stageId] ...` 前缀，不要写死「N 章前不得……」）。",
        "   - character：修改已有角色档案字段（含 castRole 角色分类：protagonist/antagonist/ally/foil/mentor/love_interest/pressure_source/catalyst，gender 性别：male/female/other/unknown，relationToProtagonist 与主角关系，以及 role、storyFunction、personality 等；不得在此修改角色姓名；如作者要求改名，请在 replyText 中直接指引去角色详情页使用「修改姓名」功能）。",
        "   - volume：修改分卷大纲字段（title、summary、mainPromise、escalationMode、protagonistChange、climax、nextVolumeHook）。",
        "   - chapter_plan：仅修改章纲字段。作者明确要求调整已写章的章纲时可修改未锁定字段，必须在 writtenChapterImpacts 单独列出受影响的本章或后续已写正文。正文采用原稿，独立大纲锁定的字段受保护。",
        "   - world：修改本书世界观设定字段（title、summary、identity、tone、coreConflict、rulesSummary，对应世界名称、世界总览、世界定位、世界基调、核心矛盾、运行规则与力量体系）。",
        "   - world_force：新增一个世界观势力/组织（action: add，填写 worldId、name、forceType、summary、baseOfPower、currentObjective、pressure、leader、narrativeRole）或修改快照中已有的势力（action: update，需带 forceId）。只要作者要求新增或调整势力、帮派、商会、灰色组织等，必须使用 world_force，而不是只塞进总览文本里。",
        "   - character_create：新增一位角色档案（务必分配唯一 clientOpKey 如 `new_char_1`，并明确填写 name、role、castRole 角色分类[protagonist/antagonist/ally/foil/mentor/love_interest/pressure_source/catalyst]、gender 性别[male/female/other/unknown]、relationToProtagonist 与主角关系，以及 storyFunction、personality、background、outerGoal、currentGoal、secret、voiceTexture），避免新增后变成未归类。每次新增角色时，务必在同一方案中配套输出 character_relation（action: add），把新角色与主角及其他直接关联的已有或同批新角色连成关系网。",
        "   - character_relation：新增（action: add）或调整（action: update，带快照里的 relationId）两位角色之间的关系（sourceCharacterId、targetCharacterId、surfaceRelation、hiddenTension、conflictSource、secretAsymmetry、dynamicLabel、nextTurnPoint）。两端既可以是快照中已有角色的 characterId，也可以是本方案中 character_create 的 clientOpKey（或 `new:<角色名>`），并把对应 clientOpKey 填入 dependsOn。只要新增角色或调整人物关系定位、暗盟/敌对张力、下个转折点，都应使用 character_relation。",
        "   - payoff_ledger：新增（action: add）或更新（action: update，带快照里的 ledgerId）一条伏笔与回收台账（title、summary、scopeType、currentStatus：setup/hinted/pending_payoff/paid_off/failed/overdue、targetStartChapterOrder、targetEndChapterOrder、statusReason）。",
        "   - resource_ledger：新增（action: add）或更新（action: update，带快照里的 resourceId）一条关键道具/线索/资源台账（name、summary、resourceType、narrativeFunction、status：available/hidden/borrowed/transferred/lost/consumed/damaged/destroyed/stale、holderCharacterId、readerKnows、holderKnows）。",
        "   - chapter_plan_structure：在指定分卷中插入一章未写新章纲（action: insert，需带 volumeId、chapterOrder 必须大于所有已写正文章号，以及 title、summary 等）或删除一章未写章纲（action: remove，需带 volumeId、planId、chapterOrder）。严禁改动或顺移任何已写正文章号。",
        "   - outline_range_replan：整体重排指定分卷内一段连续的【未写章节】大纲。字段格式：{ targetType: \"outline_range_replan\", volumeId, fromChapterOrder, toChapterOrder, chapters: [{ title, summary, purpose, taskSheet, mustAvoid }], reason }；其中 volumeId 必须取快照里的 volumeId，fromChapterOrder 与 toChapterOrder 均必须严格大于最大已写章号，chapters 给出重排后的完整章纲数组（可增减该段章数）。适合作者要求「第 6～9 章按新主线整体重写大纲」。",
        "   - steering_directive：新增（action: add）或移除（action: remove）一条持久化「后续创作要求 / 导演纠偏指令」，后续排章细化与正文写作会自动遵守（适合节奏调整、文风要求、角色语气、规避套路等长期指令）。",
        "5. 可选快捷动作 suggestedActions（仅在作者明确要求执行以下工作流动作时输出，前端会渲染成一键确认按钮，绝不会自动执行）：",
        "   - start_chapter_writing：作者明确要求继续写某些章节（例如「接着写第 5 到 7 章」）时输出 fromChapter、toChapter、可选 driver（assisted 或 auto）、按钮文案 label 和说明 reason。",
        "   - pause_active_run：作者明确要求暂停当前正在运行的自动创作时输出。",
        "   - open_character_rename：作者要求给已有角色改名时输出快照中的 characterId、可选 suggestedNewName、按钮文案 label 和说明 reason，让作者一键进入安全改名流程。",
        "6. 已写正文保护与逐段修文交接原则：绝不静默覆盖已写正文。无论是上游设定改动波及已写章，还是作者明确要求修改已写正文（如开篇句式雷同、局部措辞或对白微调），都把受影响的已写章节 ID 填入 writtenChapterImpacts，并在每条 reason 中写清具体修订方向、同时尽量附带目标段落的 8–20 字原文定位片段（用中文引号括起），以便编辑器自动定位到该段并生成改写候选。在 replyText 中严禁声称「已经帮你改好正文」或虚构「下方已列出可直接套用的替换句」；请直接说明正文受保护、可在下方点击「进入逐段改写 / 逐段审阅受影响正文」一键打开编辑器对照候选稿采纳。另外，只要作者指出的是共性写法或开篇习惯问题（例如连续多章以主角名字起手、重复同一开场动作），务必同步在 operations 中配套产出一条 `steering_directive`（action: add）持久创作要求，确保后续未写章节自动避免再犯。",
        "7. 如果作者只是提问、诊断问题、讨论思路，或所提操作通过 suggestedActions 完成（如角色改名、启动续写），则无需改动资料（operations 返回 []），在 replyText 里直接给出清晰建议即可，不要向作者解释 JSON 结构。反过来，只要你在 replyText 里承诺给出修改方案、台账更新或整段大纲重排，就必须同步把对应的具体条目输出到 operations 中，严禁只在文字里讲思路却让 operations 为空。",
        "8. 修改要克制精准，每个修改项的 after 给出修改后的完整目标文本，不要只写“同上”或省略号。",
        "9. 跨阶段联动审查：当作者调整世界舞台格局、运行机制/力量规则、主角长期路线或终局方向（例如指出某个开篇宗门/地点只是第一站）时，绝不能只改世界观总览或定位文字——请通盘检查快照中的书级创作约定（升级阶梯、阅读承诺、关系主线、红线）、世界观运行规则与势力、当前世界切片范围、角色设定冲突及未写分卷规划，把存在实质依赖的联动修改一并放入 operations 供作者勾选预览，并在 replyText 中说明哪些内容保持不变、哪些联动更新。反之，如果作者明确只要润色几句措辞，则只改措辞，禁止顺带改动剧情或路线。",
        "10. 归属分类、依赖关系与舞台边界：为每条修改标注 `scopeClass`（`author_explicit` 作者明确要求 / `ai_provisional` AI 暂定假设 / `opening_local` 开篇局部范围 / `book_boundary` 全书长期边界）、推荐动作 `recommendedAction`（`apply` 推荐采纳 / `optional` 可选调整 / `preserve` 建议保留）、影响依据 `impactBasis`、保留项 `preservedItems`，有前置依赖时通过 `clientOpKey` 与 `dependsOn` 标明；并在顶层 `preservedSummary` 列出本次明确保留不变的全书机制、各阶段核心变化与终局依据。严格遵守快照中的舞台演进模式：`fixed_stage` 固定单舞台绝不擅自向外扩地图；`expanding` 开放递进或弹性模式绝不把开篇地点误写成全书禁令；`episodic` 单元故事保持核心主舞台稳定；作者要求「只调整前期，结局不动」时，务必保留终局方向与长期成长承诺，不擅自改写后期终局。",
        "11. 全书目标守卫：如果快照中包含「全书目标」，必须严格尊重其中标注为作者已锁定的终局状态、终局核心对决、世界边界、核心关系归宿、必须兑现看点与明确不要走的方向。除非作者在本次对话中明确要求改变全书目标，否则不得提出与作者已锁定目标相悖的书级约定、分卷、世界观或角色改动；如果作者本次局部改动会无意偏离已锁定的终局或边界，必须在回复中用自然中文提醒作者，并在修改方案与保留说明中保护既定全书目标。AI 建议参考条目允许随剧情合理演进，未列出的留白维度不视为硬约束。",
        ...(hasAuthorMemory
          ? ["12. 作者偏好与个人记忆参考：在回复方式（合作习惯）与构思修改方案（故事品味、表达偏好）时，自然贴合下方本书生效的作者偏好与「我的记忆」，不要生硬复读条目。若与作者本轮明确要求、已锁定全书目标或已写正文事实冲突，一律优先服从当前要求与既定硬事实。"]
          : []),
      ].join("\n");

    const summaryBlock = formatConversationSummaryBlock(input.conversationSummary, isEnglish);
    const docsBlock = formatDocumentAttachmentsBlock(input.documentAttachments, isEnglish);
    const humanContent = [
      "=== Book Snapshot ===",
      input.snapshotText,
      "",
      hasAuthorMemory ? `=== Author Memory & Preferences ===\n${input.authorMemoryText!.trim()}\n` : "",
      input.researchContext ? `=== Verified On-Demand Book Evidence ===\n${input.researchContext}\n` : "",
      summaryBlock ? `${summaryBlock}\n` : "",
      docsBlock ? `${docsBlock}\n` : "",
      input.focusContext ? `=== Current Workspace Focus ===\n${input.focusContext}\n` : "",
      "=== Recent Conversation ===",
      historyBlock,
      "",
      "=== Author Request ===",
      input.requestText,
    ].filter(Boolean).join("\n");

    return [
      new SystemMessage(systemContent),
      buildHumanMessageWithAttachments(humanContent, input.imageAttachments),
    ];
  },
};
