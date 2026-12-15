import { z } from "zod";

const shortText = z.string().trim().min(1).max(260);

export const characterConversationEvidenceOutputSchema = z.object({
  label: z.string().trim().min(1).max(160),
  detail: z.string().trim().min(1).max(360),
  sourceType: z.string().trim().min(1).max(80),
  sourceRef: z.string().trim().max(160).nullable().optional(),
  chapterOrder: z.number().int().positive().nullable().optional(),
});

export const characterConversationInfluenceDraftSchema = z.object({
  summary: shortText,
  behaviorGuidance: shortText,
  emotionalGuidance: z.string().trim().max(220).optional().default(""),
  relationTension: z.string().trim().max(220).optional().default(""),
  impactTier: z.enum(["short_term", "medium_term", "long_term"]).optional().default("short_term"),
  mediumTermRelationFocus: z.string().trim().max(240).optional().default(""),
  mediumTermStageGoal: z.string().trim().max(240).optional().default(""),
  longTermBookEditPrompt: z.string().trim().max(420).optional().default(""),
  evidence: z.array(z.string().trim().min(1).max(220)).min(1).max(3),
  confidence: z.number().min(0).max(1),
}).nullable();

export const characterConversationTurnResponseSchema = z.object({
  characterReply: z.string().trim().min(1).max(1200),
  evidence: z.array(characterConversationEvidenceOutputSchema).max(3).default([]),
  uncertainty: z.string().trim().max(260).nullable().default(null),
  influenceDraft: characterConversationInfluenceDraftSchema,
});

export const characterConversationReplyResponseSchema = z.object({
  characterReply: z.string().trim().min(1).max(1200),
  uncertainty: z.string().trim().max(260).nullable().default(null),
});

export const characterConversationInfluenceEvalResponseSchema = z.object({
  shouldSuggest: z.boolean().default(false),
  reason: z.string().trim().max(260).optional().default(""),
  influenceDraft: characterConversationInfluenceDraftSchema.default(null),
}).superRefine((value, ctx) => {
  if (value.shouldSuggest && !value.influenceDraft) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["influenceDraft"],
      message: "当 shouldSuggest 为 true 时必须提供完整的 influenceDraft。",
    });
  }
  if (!value.shouldSuggest && value.influenceDraft !== null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["influenceDraft"],
      message: "当 shouldSuggest 为 false 时 influenceDraft 必须为 null。",
    });
  }
});

export type CharacterConversationInfluenceDraft = z.infer<typeof characterConversationInfluenceDraftSchema>;
export type CharacterConversationTurnResponse = z.infer<typeof characterConversationTurnResponseSchema>;
export type CharacterConversationReplyResponse = z.infer<typeof characterConversationReplyResponseSchema>;
export type CharacterConversationInfluenceEvalResponse = z.infer<typeof characterConversationInfluenceEvalResponseSchema>;
