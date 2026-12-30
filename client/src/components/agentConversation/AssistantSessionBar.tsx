import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderCog, MessageSquarePlus, Pencil, ShieldAlert, Trash2 } from "lucide-react";
import type {
  AssistantKind,
  AssistantSessionCleanupResult,
  AssistantSessionRetentionPolicy,
  AssistantSessionSummary,
} from "@ai-novel/shared/types/assistantEnhancements";
import {
  cleanupAssistantSessions,
  createAssistantSession,
  deleteAssistantSession,
  getAssistantRetentionPolicy,
  listAssistantSessions,
  saveAssistantRetentionPolicy,
  updateAssistantSession,
} from "@/api/assistantSessions";
import SelectControl from "@/components/common/SelectControl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

function resolveSessionDisplayTitle(
  session: Pick<AssistantSessionSummary, "title" | "customTitle" | "fallbackTitleKind">,
): string {
  if (session.customTitle) return session.customTitle;
  if (session.fallbackTitleKind === "default") {
    return uiI18n.t("sessionDefaultTitle", { ns: "agentConversation" });
  }
  if (session.fallbackTitleKind === "new") {
    return uiI18n.t("sessionNewClean", { ns: "agentConversation" });
  }
  return session.title;
}

export function AssistantSessionBar({
  assistantKind,
  resourceId,
  activeSessionId,
  onSelectSession,
  onSessionsChanged,
  onCreateSession,
  compact,
}: {
  assistantKind: AssistantKind;
  resourceId: string;
  activeSessionId: string;
  onSelectSession: (sessionId: string) => void;
  onSessionsChanged?: () => void;
  onCreateSession?: () => void;
  compact?: boolean;
}) {
  useUiTranslation("agentConversation");
  const queryClient = useQueryClient();
  const [manageOpen, setManageOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState("");
  const [cleanupDays, setCleanupDays] = useState(30);
  const [keepLatest, setKeepLatest] = useState(10);
  const [keepLaunched, setKeepLaunched] = useState(true);
  const [cleanupPreview, setCleanupPreview] = useState<AssistantSessionCleanupResult | null>(null);

  const sessionsQueryKey = ["assistant-sessions", assistantKind, resourceId] as const;
  const sessionsQuery = useQuery({
    queryKey: sessionsQueryKey,
    queryFn: async () => {
      const response = await listAssistantSessions(assistantKind, resourceId);
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
      }
      return response.data;
    },
    staleTime: 10_000,
  });

  const policyQuery = useQuery({
    queryKey: ["assistant-retention-policy"],
    queryFn: async () => {
      const response = await getAssistantRetentionPolicy();
      if (!response.success || !response.data) {
        throw new Error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
      }
      return response.data;
    },
    enabled: manageOpen,
  });

  const [policyDraft, setPolicyDraft] = useState<AssistantSessionRetentionPolicy>({
    autoCleanupEnabled: false,
    retentionDays: 30,
    maxSessionsPerScope: 30,
    keepLaunchedOpeningSessions: true,
  });

  useEffect(() => {
    if (policyQuery.data) {
      setPolicyDraft(policyQuery.data);
    }
  }, [policyQuery.data]);

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: sessionsQueryKey });
    if (assistantKind === "book_opening") {
      void queryClient.invalidateQueries({ queryKey: ["director-book-opening-sessions"] });
    }
    onSessionsChanged?.();
  };

  const createMutation = useMutation({
    mutationFn: () => createAssistantSession(assistantKind, resourceId),
    onSuccess: (response) => {
      if (!response.success || !response.data) {
        toast.error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
        return;
      }
      toast.success(uiI18n.t("sessionCreatedToast", { ns: "agentConversation" }));
      onSelectSession(response.data.sessionId);
      invalidateAll();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
    },
  });

  const renameMutation = useMutation({
    mutationFn: ({ sessionId, title }: { sessionId: string; title: string }) =>
      updateAssistantSession(assistantKind, resourceId, sessionId, { title: title.trim() || null }),
    onSuccess: (response) => {
      if (!response.success) {
        toast.error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
        return;
      }
      setEditingId(null);
      toast.success(uiI18n.t("sessionRenamedToast", { ns: "agentConversation" }));
      invalidateAll();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: ({ sessionId, force }: { sessionId: string; force?: boolean }) =>
      deleteAssistantSession(assistantKind, resourceId, sessionId, { force }),
    onSuccess: (response, variables) => {
      if (!response.success) {
        toast.error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
        return;
      }
      toast.success(uiI18n.t("sessionDeletedToast", { ns: "agentConversation" }));
      setCleanupPreview(null);
      if (variables.sessionId === activeSessionId) {
        if (assistantKind === "book_opening") {
          onCreateSession?.();
        } else {
          onSelectSession("default");
        }
      }
      invalidateAll();
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
    },
  });

  const savePolicyMutation = useMutation({
    mutationFn: (policy: AssistantSessionRetentionPolicy) => saveAssistantRetentionPolicy(policy),
    onSuccess: (response) => {
      if (!response.success) {
        toast.error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
        return;
      }
      toast.success(uiI18n.t("sessionRetentionSavedToast", { ns: "agentConversation" }));
      void queryClient.invalidateQueries({ queryKey: ["assistant-retention-policy"] });
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
    },
  });

  const cleanupMutation = useMutation({
    mutationFn: (dryRun: boolean) =>
      cleanupAssistantSessions({
        assistantKind,
        resourceId,
        olderThanDays: cleanupDays > 0 ? cleanupDays : undefined,
        keepLatestCount: keepLatest >= 0 ? keepLatest : undefined,
        keepLaunchedOpeningSessions: keepLaunched,
        dryRun,
      }),
    onSuccess: (response) => {
      if (!response.success || !response.data) {
        toast.error(response.error || uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
        return;
      }
      if (response.data.dryRun) {
        setCleanupPreview(response.data);
      } else {
        setCleanupPreview(null);
        toast.success(uiI18n.t("sessionCleanupDoneToast", {
          ns: "agentConversation",
          count: response.data.deletedCount,
        }));
        if (response.data.deletedSessionIds.includes(activeSessionId)) {
          if (assistantKind === "book_opening") {
            onCreateSession?.();
          } else {
            onSelectSession("default");
          }
        }
        invalidateAll();
      }
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : uiI18n.t("sessionActionFailed", { ns: "agentConversation" }));
    },
  });

  const sessions = sessionsQuery.data ?? [];
  const hasActiveInList = sessions.some((item) => item.sessionId === activeSessionId);

  const handleDeleteClick = (session: AssistantSessionSummary) => {
    const needsForce = session.protectionReason === "launched_book" || session.protectionReason === "pending_proposal";
    const promptText = needsForce
      ? uiI18n.t("sessionForceDeleteConfirm", { ns: "agentConversation" })
      : uiI18n.t("sessionDeleteConfirm", { ns: "agentConversation", title: resolveSessionDisplayTitle(session) });
    if (!window.confirm(promptText)) return;
    deleteMutation.mutate({ sessionId: session.sessionId, force: needsForce });
  };

  const protectionLabel = (reason: AssistantSessionSummary["protectionReason"]) => {
    if (reason === "running") return uiI18n.t("sessionProtectedRunning", { ns: "agentConversation" });
    if (reason === "launched_book") return uiI18n.t("sessionProtectedLaunched", { ns: "agentConversation" });
    if (reason === "queued_edits") return uiI18n.t("sessionProtectedQueued", { ns: "agentConversation" });
    if (reason === "pending_proposal") return uiI18n.t("sessionProtectedPendingProposal", { ns: "agentConversation" });
    return null;
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        <SelectControl
          aria-label={uiI18n.t("sessionSwitcherAria", { ns: "agentConversation" })}
          value={hasActiveInList ? activeSessionId : activeSessionId}
          onChange={(event) => {
            if (event.target.value) onSelectSession(event.target.value);
          }}
          className={compact
            ? "h-7 w-[156px] rounded-md border border-input bg-background px-2 text-[11px] text-foreground"
            : "h-8 w-[188px] rounded-md border border-input bg-background px-2.5 text-xs text-foreground"}
        >
          {!hasActiveInList ? (
            <option value={activeSessionId}>
              {activeSessionId === "default"
                ? uiI18n.t("sessionDefaultTitle", { ns: "agentConversation" })
                : uiI18n.t("sessionNewClean", { ns: "agentConversation" })}
            </option>
          ) : null}
          {sessions.map((item) => (
            <option key={item.sessionId} value={item.sessionId}>
              {resolveSessionDisplayTitle(item)} ({uiI18n.t("sessionTurnCount", { ns: "agentConversation", count: item.turnCount })})
            </option>
          ))}
        </SelectControl>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className={compact ? "h-7 gap-1 px-2 text-[11px]" : "h-8 gap-1 px-2.5 text-xs"}
          disabled={createMutation.isPending}
          onClick={() => {
            if (onCreateSession) {
              onCreateSession();
            } else {
              createMutation.mutate();
            }
          }}
        >
          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{uiI18n.t("sessionNewClean", { ns: "agentConversation" })}</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={compact ? "h-7 gap-1 px-2 text-[11px] text-muted-foreground" : "h-8 gap-1 px-2 text-xs text-muted-foreground"}
          onClick={() => {
            setCleanupPreview(null);
            setManageOpen(true);
            void sessionsQuery.refetch();
          }}
        >
          <FolderCog className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{uiI18n.t("sessionManageButton", { ns: "agentConversation" })}</span>
        </Button>
      </div>

      <Dialog open={manageOpen} onOpenChange={setManageOpen}>
        <DialogContent className="max-h-[85dvh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{uiI18n.t("sessionManageTitle", { ns: "agentConversation" })}</DialogTitle>
            <DialogDescription>{uiI18n.t("sessionManageDesc", { ns: "agentConversation" })}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              {sessions.length === 0 ? (
                <p className="rounded-lg bg-muted/40 p-3 text-muted-foreground">
                  {uiI18n.t("sessionEmptyList", { ns: "agentConversation" })}
                </p>
              ) : (
                <ul className="max-h-60 divide-y divide-border/50 overflow-y-auto rounded-lg bg-muted/20">
                  {sessions.map((item) => {
                    const badge = protectionLabel(item.protectionReason);
                    const blockedDelete = item.protectionReason === "running" || item.protectionReason === "queued_edits";
                    const isActive = item.sessionId === activeSessionId;
                    return (
                      <li key={item.sessionId} className={`flex items-center justify-between gap-2 px-3 py-2 ${isActive ? "bg-primary/5" : ""}`}>
                        <div className="min-w-0 flex-1">
                          {editingId === item.sessionId ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={editingTitle}
                                onChange={(event) => setEditingTitle(event.target.value)}
                                placeholder={uiI18n.t("sessionRenamePlaceholder", { ns: "agentConversation" })}
                                className="h-7 flex-1 rounded-md border border-input bg-background px-2 text-xs"
                              />
                              <Button
                                type="button"
                                size="sm"
                                className="h-7 px-2 text-[11px]"
                                disabled={renameMutation.isPending}
                                onClick={() => renameMutation.mutate({ sessionId: item.sessionId, title: editingTitle })}
                              >
                                {uiI18n.t("sessionSave", { ns: "agentConversation" })}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => setEditingId(null)}
                              >
                                {uiI18n.t("sessionCancel", { ns: "agentConversation" })}
                              </Button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectSession(item.sessionId);
                                setManageOpen(false);
                              }}
                              className="block w-full text-left"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate font-medium text-foreground">{resolveSessionDisplayTitle(item)}</span>
                                <span className="text-[10px] text-muted-foreground">
                                  {uiI18n.t("sessionTurnCount", { ns: "agentConversation", count: item.turnCount })}
                                </span>
                                {item.hasCompressedSummary ? (
                                  <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                                    {uiI18n.t("sessionCompressedBadge", { ns: "agentConversation" })}
                                  </span>
                                ) : null}
                                {badge ? (
                                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-800 dark:text-amber-300">
                                    {badge}
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                                {new Date(item.updatedAt).toLocaleString()}
                              </div>
                            </button>
                          )}
                        </div>
                        {editingId !== item.sessionId ? (
                          <div className="flex shrink-0 items-center gap-1">
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7 text-muted-foreground hover:text-foreground"
                              aria-label={uiI18n.t("sessionRename", { ns: "agentConversation" })}
                              onClick={() => {
                                setEditingId(item.sessionId);
                                setEditingTitle(item.customTitle || resolveSessionDisplayTitle(item));
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              className="h-7 w-7 text-muted-foreground hover:text-destructive"
                              disabled={blockedDelete || deleteMutation.isPending}
                              aria-label={uiI18n.t("sessionDelete", { ns: "agentConversation" })}
                              onClick={() => handleDeleteClick(item)}
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="space-y-2.5 border-t border-border/60 pt-3">
              <div className="font-medium text-foreground">
                {uiI18n.t("sessionCleanupSection", { ns: "agentConversation" })}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-muted-foreground">
                    {uiI18n.t("sessionCleanupDaysLabel", { ns: "agentConversation" })}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={cleanupDays}
                    onChange={(event) => {
                      setCleanupDays(Number(event.target.value) || 30);
                      setCleanupPreview(null);
                    }}
                    className="h-7 w-16 rounded-md border border-input bg-background px-2 text-xs"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-muted-foreground">
                    {uiI18n.t("sessionCleanupKeepLatestLabel", { ns: "agentConversation" })}
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={200}
                    value={keepLatest}
                    onChange={(event) => {
                      setKeepLatest(Math.max(0, Number(event.target.value) || 0));
                      setCleanupPreview(null);
                    }}
                    className="h-7 w-16 rounded-md border border-input bg-background px-2 text-xs"
                  />
                </label>
                {assistantKind === "book_opening" ? (
                  <label className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      className="h-3.5 w-3.5 accent-primary"
                      checked={keepLaunched}
                      onChange={(event) => {
                        setKeepLaunched(event.target.checked);
                        setCleanupPreview(null);
                      }}
                    />
                    <span>{uiI18n.t("sessionCleanupKeepLaunched", { ns: "agentConversation" })}</span>
                  </label>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs"
                  disabled={cleanupMutation.isPending}
                  onClick={() => cleanupMutation.mutate(true)}
                >
                  {uiI18n.t("sessionCleanupPreviewButton", { ns: "agentConversation" })}
                </Button>
                {cleanupPreview && cleanupPreview.candidateSessions.length > 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="h-7 text-xs"
                    disabled={cleanupMutation.isPending}
                    onClick={() => cleanupMutation.mutate(false)}
                  >
                    {uiI18n.t("sessionCleanupExecuteButton", {
                      ns: "agentConversation",
                      count: cleanupPreview.candidateSessions.length,
                    })}
                  </Button>
                ) : null}
              </div>
              {cleanupPreview ? (
                <div className="space-y-1 rounded-lg bg-muted/40 p-2.5 text-[11px]">
                  {cleanupPreview.candidateSessions.length === 0 ? (
                    <p className="text-muted-foreground">
                      {uiI18n.t("sessionCleanupNoCandidates", { ns: "agentConversation" })}
                    </p>
                  ) : (
                    <ul className="space-y-0.5 text-foreground">
                      {cleanupPreview.candidateSessions.map((candidate) => (
                        <li key={candidate.sessionId} className="truncate">
                          • {candidate.title} ({uiI18n.t("sessionTurnCount", { ns: "agentConversation", count: candidate.turnCount })})
                        </li>
                      ))}
                    </ul>
                  )}
                  {cleanupPreview.skippedProtected > 0 ? (
                    <p className="flex items-center gap-1 text-amber-700 dark:text-amber-300">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {uiI18n.t("sessionCleanupSkippedProtected", {
                          ns: "agentConversation",
                          count: cleanupPreview.skippedProtected,
                        })}
                      </span>
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="space-y-2.5 border-t border-border/60 pt-3">
              <div className="font-medium text-foreground">
                {uiI18n.t("sessionRetentionSection", { ns: "agentConversation" })}
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  className="h-3.5 w-3.5 accent-primary"
                  checked={policyDraft.autoCleanupEnabled}
                  onChange={(event) => setPolicyDraft((prev) => ({ ...prev, autoCleanupEnabled: event.target.checked }))}
                />
                <span>{uiI18n.t("sessionRetentionToggle", { ns: "agentConversation" })}</span>
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-muted-foreground">
                    {uiI18n.t("sessionRetentionDays", { ns: "agentConversation" })}
                  </span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={policyDraft.retentionDays}
                    onChange={(event) => setPolicyDraft((prev) => ({
                      ...prev,
                      retentionDays: Math.min(365, Math.max(1, Number(event.target.value) || 30)),
                    }))}
                    className="h-7 w-16 rounded-md border border-input bg-background px-2 text-xs"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <span className="text-muted-foreground">
                    {uiI18n.t("sessionRetentionMaxSessions", { ns: "agentConversation" })}
                  </span>
                  <input
                    type="number"
                    min={5}
                    max={200}
                    value={policyDraft.maxSessionsPerScope}
                    onChange={(event) => setPolicyDraft((prev) => ({
                      ...prev,
                      maxSessionsPerScope: Math.min(200, Math.max(5, Number(event.target.value) || 30)),
                    }))}
                    className="h-7 w-16 rounded-md border border-input bg-background px-2 text-xs"
                  />
                </label>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 text-xs"
                  disabled={savePolicyMutation.isPending}
                  onClick={() => savePolicyMutation.mutate(policyDraft)}
                >
                  {uiI18n.t("sessionRetentionSave", { ns: "agentConversation" })}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
