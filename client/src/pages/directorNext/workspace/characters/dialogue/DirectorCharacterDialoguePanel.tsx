import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, MessageCircle, RotateCcw, Send, Sparkles, Undo2 } from "lucide-react";
import type {
  CharacterDialogueInfluence,
  CharacterDialogueInfluenceAssessmentStatus,
  CharacterDialogueInfluenceScopeCheck,
  CharacterDialogueInfluenceStatus,
} from "@ai-novel/shared/types/characterDialogue";
import {
  activateCharacterConversationInfluence,
  checkCharacterConversationInfluenceScope,
  createCharacterConversationSession,
  dismissCharacterConversationInfluence,
  getActiveCharacterConversationSession,
  getCharacterConversationContext,
  listCharacterConversationInfluences,
  retryCharacterConversationInfluenceEvaluation,
  sendCharacterConversationTurn,
  withdrawCharacterConversationInfluence,
  type CharacterConversationSessionView,
} from "@/api/characterConversation";
import AiButton from "@/components/common/AiButton";
import { Button } from "@/components/ui/button";
import { getLocale, i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

function statusLabel(status: CharacterDialogueInfluenceStatus): string {
  const map: Record<CharacterDialogueInfluenceStatus, string> = {
    draft: uiI18n.t("dialogueAndChanges.influenceStatusDraft", { ns: "directorNext" }),
    active: uiI18n.t("dialogueAndChanges.influenceStatusActive", { ns: "directorNext" }),
    applied: uiI18n.t("dialogueAndChanges.influenceStatusApplied", { ns: "directorNext" }),
    expired: uiI18n.t("dialogueAndChanges.influenceStatusExpired", { ns: "directorNext" }),
    dismissed: uiI18n.t("dialogueAndChanges.influenceStatusDismissed", { ns: "directorNext" }),
    superseded: uiI18n.t("dialogueAndChanges.influenceStatusSuperseded", { ns: "directorNext" }),
  };
  return map[status];
}

export function DirectorCharacterDialoguePanel({
  novelId,
  characterId,
  characterName,
  onHandoffToBookEdit,
}: {
  novelId: string;
  characterId: string;
  characterName: string;
  onHandoffToBookEdit?: (prompt: string) => void;
}) {
  useUiTranslation("directorNext");
  const queryClient = useQueryClient();
  const [message, setMessage] = useState("");
  const [focusedDraftId, setFocusedDraftId] = useState<string | null>(null);
  const [lastTurnEvalStatus, setLastTurnEvalStatus] = useState<CharacterDialogueInfluenceAssessmentStatus | null>(null);
  const [windowStart, setWindowStart] = useState<number | null>(null);
  const [windowEnd, setWindowEnd] = useState<number | null>(null);
  const [confirmedConflictIds, setConfirmedConflictIds] = useState<string[]>([]);
  const [lastEvalTurnId, setLastEvalTurnId] = useState<string | null>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);

  const request = useMemo(
    () => ({
      kind: "novel_character" as const,
      id: characterId,
      scopeKind: "novel" as const,
      scopeId: novelId,
    }),
    [characterId, novelId],
  );

  const baseKey = useMemo(
    () => ["director-character-dialogue", novelId, characterId] as const,
    [novelId, characterId],
  );

  const contextQuery = useQuery({
    queryKey: [...baseKey, "context"],
    queryFn: () => getCharacterConversationContext(request),
    retry: false,
  });

  const sessionQuery = useQuery({
    queryKey: [...baseKey, "session"],
    queryFn: () => getActiveCharacterConversationSession(request),
    retry: false,
  });

  const influencesQuery = useQuery({
    queryKey: [...baseKey, "influences"],
    queryFn: () => listCharacterConversationInfluences(request),
    retry: false,
  });

  const projection = contextQuery.data?.data?.projection;
  const session: CharacterConversationSessionView | null =
    sessionQuery.data?.data ?? (contextQuery.data?.data?.activeSession as CharacterConversationSessionView | null) ?? null;
  const pendingInfluences = useMemo(() => {
    if (session?.pendingInfluences) {
      return session.pendingInfluences.filter((item) => item.status === "draft");
    }
    return session?.latestInfluence?.status === "draft" ? [session.latestInfluence] : [];
  }, [session?.pendingInfluences, session?.latestInfluence]);
  const activeDraft = useMemo(
    () => (focusedDraftId ? pendingInfluences.find((item) => item.id === focusedDraftId) ?? null : null),
    [focusedDraftId, pendingInfluences],
  );
  const otherPendingInfluences = useMemo(
    () => pendingInfluences.filter((item) => item.id !== activeDraft?.id),
    [pendingInfluences, activeDraft?.id],
  );
  const isDraftInfluence = Boolean(activeDraft);

  useEffect(() => {
    setFocusedDraftId(null);
    setLastTurnEvalStatus(null);
    setLastEvalTurnId(null);
  }, [session?.id, characterId]);

  useEffect(() => {
    if (activeDraft) {
      setWindowStart(activeDraft.targetStartChapterOrder);
      setWindowEnd(activeDraft.targetEndChapterOrder);
      setConfirmedConflictIds([]);
    } else {
      setWindowStart(null);
      setWindowEnd(null);
      setConfirmedConflictIds([]);
    }
  }, [activeDraft?.id, activeDraft?.targetStartChapterOrder, activeDraft?.targetEndChapterOrder]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [session?.turns.length]);

  const effectiveStart = windowStart ?? activeDraft?.targetStartChapterOrder ?? 1;
  const effectiveEnd = Math.max(effectiveStart, windowEnd ?? activeDraft?.targetEndChapterOrder ?? effectiveStart + 2);
  const validRange = Number.isInteger(effectiveStart)
    && Number.isInteger(effectiveEnd)
    && effectiveStart >= 1
    && effectiveEnd >= effectiveStart
    && effectiveEnd - effectiveStart <= 10;

  const scopeCheckQuery = useQuery({
    queryKey: [...baseKey, "scope-check", session?.id ?? "", activeDraft?.id ?? "", effectiveStart, effectiveEnd],
    queryFn: () =>
      checkCharacterConversationInfluenceScope(session!.id, request, {
        influenceId: activeDraft?.id,
        targetStartChapterOrder: effectiveStart,
        targetEndChapterOrder: effectiveEnd,
      }),
    enabled: Boolean(session?.id && activeDraft && validRange),
    retry: false,
  });

  const scopeCheck: CharacterDialogueInfluenceScopeCheck | null = scopeCheckQuery.data?.data ?? null;
  const currentConflictIds = useMemo(
    () => (scopeCheck?.conflictingInfluences ?? []).map((item) => item.id).sort(),
    [scopeCheck?.conflictingInfluences],
  );
  const currentConflictSignature = currentConflictIds.join(",");
  const confirmedConflictSignature = useMemo(
    () => [...confirmedConflictIds].sort().join(","),
    [confirmedConflictIds],
  );
  const confirmSupersede = currentConflictIds.length > 0 && confirmedConflictSignature === currentConflictSignature;

  useEffect(() => {
    if (confirmedConflictIds.length > 0 && confirmedConflictSignature !== currentConflictSignature) {
      setConfirmedConflictIds([]);
    }
  }, [confirmedConflictIds.length, confirmedConflictSignature, currentConflictSignature]);

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: baseKey }),
      queryClient.invalidateQueries({ queryKey: ["director-chapter-change-report", novelId] }),
    ]);
  };

  const createMutation = useMutation({
    mutationFn: () => createCharacterConversationSession(request),
    onSuccess: async () => {
      setFocusedDraftId(null);
      setLastTurnEvalStatus(null);
      await invalidateAll();
    },
  });

  const sendMutation = useMutation({
    mutationFn: ({ sessionId, content }: { sessionId: string; content: string }) =>
      sendCharacterConversationTurn(sessionId, request, {
        message: content,
        deferInfluenceEvaluation: true,
      }),
    onSuccess: async (result, variables) => {
      setMessage("");
      const createdId = result.data?.createdInfluenceId ?? result.data?.influence?.id ?? null;
      const evalStatus = result.data?.influenceAssessmentStatus ?? (createdId ? "suggested" : "none");
      const savedTurnId = result.data?.characterTurn?.id ?? null;
      setLastTurnEvalStatus(evalStatus);
      setLastEvalTurnId(savedTurnId);
      setFocusedDraftId(createdId);
      if (result.data?.session) {
        queryClient.setQueryData([...baseKey, "session"], { success: true, data: result.data.session });
      }
      await invalidateAll();
      if (evalStatus === "pending" && savedTurnId) {
        retryEvalMutation.mutate({ sessionId: variables.sessionId, turnId: savedTurnId });
      }
    },
  });

  const activateMutation = useMutation({
    mutationFn: ({ sessionId, draft }: { sessionId: string; draft: CharacterDialogueInfluence }) =>
      activateCharacterConversationInfluence(sessionId, request, {
        influenceId: draft.id,
        expectedUpdatedAt: draft.updatedAt,
        targetStartChapterOrder: effectiveStart,
        targetEndChapterOrder: effectiveEnd,
        confirmSupersede,
        confirmedConflictIds: confirmSupersede ? confirmedConflictIds : [],
      }),
    onSuccess: async () => {
      setFocusedDraftId(null);
      setConfirmedConflictIds([]);
      await invalidateAll();
    },
  });

  const dismissMutation = useMutation({
    mutationFn: ({ sessionId, draft }: { sessionId: string; draft: CharacterDialogueInfluence }) =>
      dismissCharacterConversationInfluence(sessionId, request, {
        influenceId: draft.id,
        expectedUpdatedAt: draft.updatedAt,
      }),
    onSuccess: async () => {
      setFocusedDraftId(null);
      await invalidateAll();
    },
  });

  const retryEvalMutation = useMutation({
    mutationFn: ({ sessionId, turnId }: { sessionId: string; turnId?: string }) =>
      retryCharacterConversationInfluenceEvaluation(sessionId, request, { turnId }),
    onSuccess: async (res) => {
      const result = res.data;
      setLastTurnEvalStatus(result?.influenceAssessmentStatus ?? (result?.createdInfluenceId ? "suggested" : "none"));
      setFocusedDraftId(result?.createdInfluenceId ?? null);
      if (result?.session) {
        queryClient.setQueryData([...baseKey, "session"], { success: true, data: result.session });
      }
      await invalidateAll();
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: (influenceId: string) => withdrawCharacterConversationInfluence(influenceId, request),
    onSuccess: invalidateAll,
  });

  const recordedInfluences: CharacterDialogueInfluence[] = (influencesQuery.data?.data ?? []).filter(
    (item) => item.status !== "draft",
  );

  const error =
    contextQuery.error
    ?? sessionQuery.error
    ?? createMutation.error
    ?? sendMutation.error
    ?? retryEvalMutation.error
    ?? activateMutation.error
    ?? dismissMutation.error
    ?? withdrawMutation.error;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!session || !message.trim() || sendMutation.isPending) return;
    sendMutation.mutate({ sessionId: session.id, content: message.trim() });
  };

  const buildPlotHandoffPrompt = (influence: CharacterDialogueInfluence) => {
    if (influence.longTermBookEditPrompt?.trim()) {
      return influence.longTermBookEditPrompt.trim();
    }
    const rangeText = effectiveStart === effectiveEnd ? `第 ${effectiveStart} 章` : `第 ${effectiveStart}—${effectiveEnd} 章`;
    return `我刚和角色「${characterName}」进行了对话，希望在${rangeText}体现这一剧情变化：${influence.summary}（行为倾向：${influence.behaviorGuidance}）。请评估需要调整哪些章纲、伏笔或关系，并给出修改方案。`;
  };
  const isEn = getLocale().startsWith("en");

  const needsSupersedeConfirm = (scopeCheck?.conflictingInfluences.length ?? 0) > 0 && !confirmSupersede;
  const canActivate = Boolean(
    session
    && isDraftInfluence
    && validRange
    && scopeCheck
    && !scopeCheckQuery.isFetching
    && !scopeCheckQuery.isError
    && scopeCheck.readiness !== "window_passed"
    && !needsSupersedeConfirm
    && !activateMutation.isPending,
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-1.5 border-b border-border/50 bg-muted/20 px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-medium text-primary">
            <MessageCircle className="size-3.5" aria-hidden="true" />
            <span>{projection?.chapterAnchorLabel ?? characterName}</span>
          </div>
          {session ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs text-muted-foreground"
              disabled={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              <RotateCcw className="mr-1 size-3" aria-hidden="true" />
              {uiI18n.t("dialogueAndChanges.restartDialogueButton", { ns: "directorNext" })}
            </Button>
          ) : null}
        </div>
        <p className="text-xs leading-5 text-muted-foreground">
          {uiI18n.t("dialogueAndChanges.chatOnlyHint", { ns: "directorNext" })}
        </p>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
        {contextQuery.isLoading || sessionQuery.isLoading ? (
          <p className="py-12 text-center text-sm text-muted-foreground">
            {uiI18n.t("dialogueAndChanges.startingDialogue", { ns: "directorNext" })}
          </p>
        ) : !session ? (
          <div className="flex flex-col items-center justify-center py-12 text-center">
            <div className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
              <MessageCircle className="size-5" aria-hidden="true" />
            </div>
            <h3 className="mt-4 text-base font-semibold">
              {uiI18n.t("dialogueAndChanges.startDialogueTitle", { ns: "directorNext", name: characterName })}
            </h3>
            <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
              {uiI18n.t("dialogueAndChanges.startDialogueBody", { ns: "directorNext" })}
            </p>
            <AiButton className="mt-5" onClick={() => createMutation.mutate()} disabled={createMutation.isPending}>
              <Sparkles className="mr-1.5 size-4" aria-hidden="true" />
              {createMutation.isPending
                ? uiI18n.t("dialogueAndChanges.startingDialogue", { ns: "directorNext" })
                : uiI18n.t("dialogueAndChanges.startDialogueButton", { ns: "directorNext", name: characterName })}
            </AiButton>
          </div>
        ) : (
          <div className="space-y-5">
            {session.turns.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {uiI18n.t("dialogueAndChanges.inputPlaceholder", { ns: "directorNext", name: characterName })}
              </p>
            ) : (
              session.turns.map((turn) => (
                <article
                  key={turn.id}
                  className={
                    turn.role === "author"
                      ? "ml-auto max-w-[85%] rounded-lg bg-primary px-4 py-3 text-primary-foreground"
                      : "mr-auto max-w-[90%] border-l-2 border-primary/40 pl-3.5"
                  }
                >
                  <div
                    className={`mb-1 text-xs font-medium ${
                      turn.role === "author" ? "text-primary-foreground/75" : "text-primary"
                    }`}
                  >
                    {turn.role === "author"
                      ? uiI18n.t("dialogueAndChanges.authorLabel", { ns: "directorNext" })
                      : characterName}
                  </div>
                  <p className="whitespace-pre-wrap text-sm leading-7">{turn.content}</p>
                  {turn.role === "character" && turn.uncertainty ? (
                    <p className="mt-2.5 border-t border-border/50 pt-2 text-xs leading-5 text-muted-foreground">
                      <span className="font-medium text-foreground/80">
                        {uiI18n.t("dialogueAndChanges.uncertaintyLabel", { ns: "directorNext" })}
                      </span>
                      {turn.uncertainty}
                    </p>
                  ) : null}
                  {turn.role === "character" && turn.evidence.length > 0 ? (
                    <p className="mt-2 border-t border-border/50 pt-2 text-xs leading-5 text-muted-foreground">
                      <span className="font-medium text-foreground/80">
                        {uiI18n.t("dialogueAndChanges.evidenceLabel", { ns: "directorNext" })}
                      </span>
                      {turn.evidence.map((item, idx) => (
                        <span key={`${item.label}-${idx}`}>
                          {idx > 0 ? " · " : ""}
                          {item.chapterOrder ? `第${item.chapterOrder}章 ` : ""}
                          {item.label}
                        </span>
                      ))}
                    </p>
                  ) : null}
                </article>
              ))
            )}

            {lastTurnEvalStatus === "pending" && session ? (
              <div className="rounded-lg bg-muted/30 px-3.5 py-2 text-xs leading-5 text-muted-foreground">
                {isEn
                  ? "Reply saved. Evaluating whether this turn suggests a follow-up story cue..."
                  : "角色回复已保存，正在后台评估是否需要沉淀为后续创作参考…"}
              </div>
            ) : null}

            {lastTurnEvalStatus === "failed" && session ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/35 px-3.5 py-2 text-xs leading-5 text-muted-foreground">
                <span>{uiI18n.t("dialogueAndChanges.influenceEvalFailedNotice", { ns: "directorNext" })}</span>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  disabled={retryEvalMutation.isPending}
                  onClick={() => {
                    const fallbackCharTurnId = [...session.turns].reverse().find((t) => t.role === "character")?.id;
                    retryEvalMutation.mutate({
                      sessionId: session.id,
                      turnId: lastEvalTurnId ?? fallbackCharTurnId,
                    });
                  }}
                >
                  <RotateCcw className="mr-1 size-3" aria-hidden="true" />
                  {retryEvalMutation.isPending
                    ? (isEn ? "Retrying evaluation..." : "正在重新评估...")
                    : (isEn ? "Retry impact evaluation" : "重新评估后文影响")}
                </Button>
              </div>
            ) : null}

            {isDraftInfluence && activeDraft ? (
              <section className="space-y-3 rounded-xl bg-muted/45 p-4" aria-label={uiI18n.t("dialogueAndChanges.influenceHeading", { ns: "directorNext" })}>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-medium text-foreground">
                        {uiI18n.t("dialogueAndChanges.influenceHeading", { ns: "directorNext" })}
                      </h4>
                      {activeDraft.impactTier ? (
                        <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                          {activeDraft.impactTier === "long_term"
                            ? (isEn ? "Long-term route" : "长期路线变更")
                            : activeDraft.impactTier === "medium_term"
                              ? (isEn ? "Mid-term arc & relation" : "中期关系与阶段目标")
                              : (isEn ? "Short-term chapters" : "短期章节窗口")}
                        </span>
                      ) : null}
                    </div>
                    <span className="text-xs text-muted-foreground">{statusLabel(activeDraft.status)}</span>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {activeDraft.impactTier === "long_term"
                      ? (isEn
                        ? "This change affects long-term direction. Preview cross-stage impact in Book Edit Assistant before changing outline or arcs."
                        : "这条变化牵动长期路线，建议先交给 AI 改书助手预览跨阶段影响，再决定是否调整章纲和后续规划。")
                      : uiI18n.t("dialogueAndChanges.influenceOptionalHint", { ns: "directorNext" })}
                  </p>
                </div>
                <p className="text-sm leading-6 text-foreground/90">{activeDraft.summary}</p>
                <dl className="space-y-1.5 text-xs leading-5 text-muted-foreground">
                  <div>
                    <dt className="inline font-medium text-foreground/80">
                      {uiI18n.t("dialogueAndChanges.behaviorGuidanceLabel", { ns: "directorNext" })}：
                    </dt>
                    <dd className="inline">{activeDraft.behaviorGuidance}</dd>
                  </div>
                  {activeDraft.emotionalGuidance ? (
                    <div>
                      <dt className="inline font-medium text-foreground/80">
                        {uiI18n.t("dialogueAndChanges.emotionalGuidanceLabel", { ns: "directorNext" })}：
                      </dt>
                      <dd className="inline">{activeDraft.emotionalGuidance}</dd>
                    </div>
                  ) : null}
                  {activeDraft.relationTension ? (
                    <div>
                      <dt className="inline font-medium text-foreground/80">
                        {uiI18n.t("dialogueAndChanges.relationTensionLabel", { ns: "directorNext" })}：
                      </dt>
                      <dd className="inline">{activeDraft.relationTension}</dd>
                    </div>
                  ) : null}
                  {activeDraft.mediumTermRelationFocus ? (
                    <div>
                      <dt className="inline font-medium text-foreground/80">
                        {isEn ? "Relation focus" : "关联角色关系"}：
                      </dt>
                      <dd className="inline">{activeDraft.mediumTermRelationFocus}</dd>
                    </div>
                  ) : null}
                  {activeDraft.mediumTermStageGoal ? (
                    <div>
                      <dt className="inline font-medium text-foreground/80">
                        {isEn ? "Stage goal" : "关联阶段目标"}：
                      </dt>
                      <dd className="inline">{activeDraft.mediumTermStageGoal}</dd>
                    </div>
                  ) : null}
                  {activeDraft.sourceAuthorQuote ? (
                    <div className="border-t border-border/40 pt-1.5">
                      <dt className="inline font-medium text-foreground/80">
                        {isEn ? "Source turn quote" : "来源对话原句"}：
                      </dt>
                      <dd className="inline">“{activeDraft.sourceAuthorQuote}”</dd>
                    </div>
                  ) : null}
                </dl>

                <div className="flex flex-wrap items-center gap-3 border-t border-border/50 pt-3 text-xs">
                  <span className="font-medium text-foreground/80">
                    {uiI18n.t("dialogueAndChanges.influenceScopeLabel", { ns: "directorNext" })}
                  </span>
                  <label className="inline-flex items-center gap-1.5">
                    <span className="text-muted-foreground">
                      {uiI18n.t("dialogueAndChanges.chapterFromLabel", { ns: "directorNext" })}
                    </span>
                    <input
                      type="number"
                      min={1}
                      value={effectiveStart}
                      onChange={(event) => {
                        const nextStart = Math.max(1, Number(event.target.value) || 1);
                        setWindowStart(nextStart);
                        if (nextStart > effectiveEnd) setWindowEnd(nextStart);
                        setConfirmedConflictIds([]);
                      }}
                      className="h-7 w-16 rounded border border-input bg-background px-2 text-xs tabular-nums"
                    />
                  </label>
                  <span className="text-muted-foreground">—</span>
                  <label className="inline-flex items-center gap-1.5">
                    <span className="text-muted-foreground">
                      {uiI18n.t("dialogueAndChanges.chapterToLabel", { ns: "directorNext" })}
                    </span>
                    <input
                      type="number"
                      min={effectiveStart}
                      max={effectiveStart + 10}
                      value={effectiveEnd}
                      onChange={(event) => {
                        const nextEnd = Math.max(effectiveStart, Number(event.target.value) || effectiveStart);
                        setWindowEnd(nextEnd);
                        setConfirmedConflictIds([]);
                      }}
                      className="h-7 w-16 rounded border border-input bg-background px-2 text-xs tabular-nums"
                    />
                  </label>
                </div>

                {scopeCheckQuery.isLoading || scopeCheckQuery.isFetching ? (
                  <p className="text-xs text-muted-foreground">
                    {uiI18n.t("dialogueAndChanges.checkingScope", { ns: "directorNext" })}
                  </p>
                ) : scopeCheckQuery.isError ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    <span>{uiI18n.t("dialogueAndChanges.scopeCheckError", { ns: "directorNext" })}</span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => scopeCheckQuery.refetch()}
                    >
                      {uiI18n.t("dialogueAndChanges.retryScopeCheckButton", { ns: "directorNext" })}
                    </Button>
                  </div>
                ) : scopeCheck ? (
                  <div
                    className={`space-y-2 rounded-lg px-3 py-2.5 text-xs leading-5 ${
                      scopeCheck.readiness === "character_not_scheduled" || scopeCheck.readiness === "window_passed"
                        ? "bg-warning/[0.12] text-foreground"
                        : "bg-background/70 text-muted-foreground"
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {scopeCheck.readiness === "character_not_scheduled" || scopeCheck.readiness === "window_passed" ? (
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
                      )}
                      <span>{scopeCheck.guidanceMessage}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {scopeCheck.suggestedWindow ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => {
                            setWindowStart(scopeCheck.suggestedWindow!.start);
                            setWindowEnd(scopeCheck.suggestedWindow!.end);
                            setConfirmedConflictIds([]);
                          }}
                        >
                          {uiI18n.t("dialogueAndChanges.adjustWindowToNextAppearance", {
                            ns: "directorNext",
                            start: scopeCheck.suggestedWindow.start,
                            end: scopeCheck.suggestedWindow.end,
                          })}
                        </Button>
                      ) : null}
                      {scopeCheck.bookEditPrompt && onHandoffToBookEdit ? (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => onHandoffToBookEdit(scopeCheck.bookEditPrompt!)}
                        >
                          <Sparkles className="mr-1 size-3" aria-hidden="true" />
                          {uiI18n.t("dialogueAndChanges.handoffBookEditForAppearance", { ns: "directorNext" })}
                        </Button>
                      ) : null}
                    </div>
                    {scopeCheck.conflictingInfluences.length > 0 ? (
                      <div className="space-y-1.5 border-t border-border/50 pt-2">
                        <p className="font-medium text-foreground">
                          {uiI18n.t("dialogueAndChanges.conflictHeading", { ns: "directorNext" })}
                        </p>
                        <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                          {scopeCheck.conflictingInfluences.map((item) => (
                            <li key={item.id}>
                              第 {item.targetStartChapterOrder}—{item.targetEndChapterOrder} 章：{item.summary}
                            </li>
                          ))}
                        </ul>
                        <label className="flex cursor-pointer items-center gap-2 pt-1 text-foreground">
                          <input
                            type="checkbox"
                            checked={confirmSupersede}
                            onChange={(event) => setConfirmedConflictIds(event.target.checked ? currentConflictIds : [])}
                            className="size-3.5 accent-primary"
                          />
                          <span>{uiI18n.t("dialogueAndChanges.confirmSupersedeLabel", { ns: "directorNext" })}</span>
                        </label>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={dismissMutation.isPending}
                    onClick={() => dismissMutation.mutate({ sessionId: session.id, draft: activeDraft })}
                  >
                    {dismissMutation.isPending
                      ? uiI18n.t("dialogueAndChanges.dismissingInfluenceButton", { ns: "directorNext" })
                      : uiI18n.t("dialogueAndChanges.keepChatOnlyButton", { ns: "directorNext" })}
                  </Button>
                  {activeDraft.impactTier !== "long_term" ? (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canActivate}
                      onClick={() => activateMutation.mutate({ sessionId: session.id, draft: activeDraft })}
                    >
                      {activateMutation.isPending
                        ? uiI18n.t("dialogueAndChanges.applyingInfluenceButton", { ns: "directorNext" })
                        : uiI18n.t("dialogueAndChanges.applyInfluenceButton", { ns: "directorNext" })}
                    </Button>
                  ) : null}
                  {onHandoffToBookEdit ? (
                    <Button
                      size="sm"
                      variant={activeDraft.impactTier === "long_term" ? "default" : "ghost"}
                      className={activeDraft.impactTier === "long_term" ? "text-xs" : "text-xs text-muted-foreground"}
                      onClick={() => onHandoffToBookEdit(buildPlotHandoffPrompt(activeDraft))}
                    >
                      <Sparkles className="mr-1 size-3" aria-hidden="true" />
                      {activeDraft.impactTier === "long_term"
                        ? (isEn ? "Preview cross-stage impact in Book Edit" : "转交 AI 改书（先预览跨阶段影响）")
                        : uiI18n.t("dialogueAndChanges.handoffBookEditForPlot", { ns: "directorNext" })}
                    </Button>
                  ) : null}
                </div>
              </section>
            ) : null}

            {otherPendingInfluences.length > 0 ? (
              <details className="rounded-lg bg-muted/30 px-3.5 py-2.5 text-xs">
                <summary className="cursor-pointer font-medium text-muted-foreground">
                  {uiI18n.t("dialogueAndChanges.pendingInfluencesSummary", {
                    ns: "directorNext",
                    count: otherPendingInfluences.length,
                  })}
                </summary>
                <ul className="mt-2.5 space-y-2.5">
                  {otherPendingInfluences.map((item) => (
                    <li key={item.id} className="space-y-1.5 border-t border-border/40 pt-2.5 first:border-t-0 first:pt-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-foreground">
                          {uiI18n.t("dialogueAndChanges.influenceWindowBadge", {
                            ns: "directorNext",
                            start: item.targetStartChapterOrder,
                            end: item.targetEndChapterOrder,
                          })}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-6 px-2 text-xs"
                            onClick={() => setFocusedDraftId(item.id)}
                          >
                            {uiI18n.t("dialogueAndChanges.reviewPendingInfluenceButton", { ns: "directorNext" })}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-xs text-muted-foreground"
                            disabled={dismissMutation.isPending}
                            onClick={() => dismissMutation.mutate({ sessionId: session.id, draft: item })}
                          >
                            {uiI18n.t("dialogueAndChanges.keepChatOnlyButton", { ns: "directorNext" })}
                          </Button>
                        </div>
                      </div>
                      <p className="leading-5 text-foreground/85">{item.summary}</p>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}

            <div ref={feedEndRef} />
          </div>
        )}

        <details className="mt-6 border-t border-border/50 pt-4" open={recordedInfluences.some((item) => item.status === "active")}>
          <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">
            {uiI18n.t("dialogueAndChanges.activeAndPastInfluences", { ns: "directorNext" })}
            {recordedInfluences.length > 0 ? ` (${recordedInfluences.length})` : ""}
          </summary>
          {recordedInfluences.length === 0 ? (
            <p className="mt-2.5 text-xs text-muted-foreground">
              {uiI18n.t("dialogueAndChanges.noRecordedInfluences", { ns: "directorNext" })}
            </p>
          ) : (
            <ul className="mt-3 space-y-3">
              {recordedInfluences.map((item) => (
                <li key={item.id} className="space-y-1.5 rounded-lg bg-muted/25 px-3.5 py-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-foreground">
                      {uiI18n.t("dialogueAndChanges.influenceWindowBadge", {
                        ns: "directorNext",
                        start: item.targetStartChapterOrder,
                        end: item.targetEndChapterOrder,
                      })}
                    </span>
                    <span className={item.status === "applied" || item.status === "active" ? "font-medium text-primary" : "text-muted-foreground"}>
                      {statusLabel(item.status)}
                    </span>
                  </div>
                  <p className="leading-5 text-foreground/90">{item.summary}</p>
                  {item.resolutionEvidence.length > 0 ? (
                    <p className="border-l-2 border-primary/35 pl-2.5 leading-5 text-muted-foreground">
                      {item.resolutionEvidence[0]}
                    </p>
                  ) : null}
                  {item.status === "active" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-muted-foreground"
                      disabled={withdrawMutation.isPending}
                      onClick={() => withdrawMutation.mutate(item.id)}
                    >
                      <Undo2 className="mr-1 size-3" aria-hidden="true" />
                      {withdrawMutation.isPending
                        ? uiI18n.t("dialogueAndChanges.withdrawingInfluenceButton", { ns: "directorNext" })
                        : uiI18n.t("dialogueAndChanges.withdrawInfluenceButton", { ns: "directorNext" })}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </details>
      </div>

      {error ? (
        <p role="alert" className="shrink-0 border-t border-destructive/20 bg-destructive/5 px-5 py-2.5 text-xs text-destructive">
          {error instanceof Error ? error.message : "角色对话暂时不可用，请稍后重试。"}
        </p>
      ) : null}

      {session ? (
        <form onSubmit={handleSubmit} className="shrink-0 border-t border-border/60 bg-background px-5 py-3">
          <textarea
            value={message}
            maxLength={800}
            rows={2}
            disabled={sendMutation.isPending}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && message.trim() && !sendMutation.isPending) {
                event.preventDefault();
                sendMutation.mutate({ sessionId: session.id, content: message.trim() });
              }
            }}
            placeholder={uiI18n.t("dialogueAndChanges.inputPlaceholder", { ns: "directorNext", name: characterName })}
            className="w-full resize-none rounded-lg border border-input bg-muted/20 px-3.5 py-2.5 text-sm leading-6 outline-none transition focus:border-primary/50 focus:bg-background focus:ring-2 focus:ring-primary/15"
          />
          <div className="mt-2 flex items-center justify-between gap-2">
            <span className="text-xs tabular-nums text-muted-foreground">{message.length}/800</span>
            <AiButton type="submit" size="sm" disabled={!message.trim() || sendMutation.isPending}>
              <Send className="mr-1.5 size-3.5" aria-hidden="true" />
              {sendMutation.isPending
                ? uiI18n.t("dialogueAndChanges.sendingButton", { ns: "directorNext" })
                : uiI18n.t("dialogueAndChanges.sendButton", { ns: "directorNext" })}
            </AiButton>
          </div>
        </form>
      ) : null}
    </div>
  );
}
