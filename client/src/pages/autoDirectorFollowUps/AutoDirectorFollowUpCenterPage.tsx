import { presentDirectorLabel } from "@/lib/directorPresentation";
import UiText from "@/components/i18n/LocalizedText";
import { localizeMessage, presentUiFeedback, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AutoDirectorAction,
  AutoDirectorFollowUpItem,
  AutoDirectorFollowUpReason,
  AutoDirectorChannelType,
  AutoDirectorMutationActionCode,
} from "@ai-novel/shared/types/autoDirectorFollowUp";
import {
  AUTO_DIRECTOR_CHANNEL_TYPES,
  AUTO_DIRECTOR_FOLLOW_UP_REASONS,
} from "@ai-novel/shared/types/autoDirectorFollowUp";
import {
  AUTO_DIRECTOR_FOLLOW_UP_SECTIONS,
  type AutoDirectorFollowUpSection,
} from "@ai-novel/shared/types/autoDirectorValidation";
import type { TaskStatus } from "@ai-novel/shared/types/task";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  executeAutoDirectorFollowUpAction,
  executeAutoDirectorFollowUpBatchAction,
  getAutoDirectorFollowUpDetail,
  getAutoDirectorFollowUpOverview,
  listAutoDirectorFollowUps,
  revalidateAutoDirectorFollowUpDetail,
} from "@/api/autoDirectorFollowUps";
import { queryKeys } from "@/api/queryKeys";
import { getCurrentDirectorTask } from "@/api/novelDirector";
import { stripLegacyTaskUrlParams } from "@/lib/legacyTaskUrlParams";
import { getTaskSourceHref } from "@/lib/novelRoutes";
import { AutoDirectorFollowUpBatchBar } from "./components/AutoDirectorFollowUpBatchBar";
import { AutoDirectorFollowUpDetailPanel } from "./components/AutoDirectorFollowUpDetail";
import { AutoDirectorFollowUpListPanel } from "./components/AutoDirectorFollowUpList";
import { AutoDirectorFollowUpOverviewCards } from "./components/AutoDirectorFollowUpOverview";
import { reconcileSelectedTaskIds, resolveFollowUpSelectedTaskId, type FollowUpTaskOverride } from "./selectionState";
import { followUpText, resolveFollowUpOverviewPresentation } from "./followUpPresentation";
import { toast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import {
  WorkspaceHeader,
  WorkspaceNextAction,
} from "@/components/workspace";
import { resolveInternalNavigationTarget } from "@/lib/internalNavigation";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";
import { Activity, RefreshCw, ShieldAlert } from "lucide-react";

const TASK_STATUSES: readonly TaskStatus[] = [
  "queued",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "cancelled",
];

function buildListParamsKey(input: {
  section: AutoDirectorFollowUpSection | "";
  reason: AutoDirectorFollowUpReason | "";
  status: TaskStatus | "";
  supportsBatch: string;
  channelType: AutoDirectorChannelType | "";
  page: number;
  pageSize: number;
}): string {
  return JSON.stringify(input);
}

function isBatchActionAllowedForSection(
  section: AutoDirectorFollowUpSection,
  actionCode: AutoDirectorMutationActionCode,
): actionCode is Extract<AutoDirectorMutationActionCode, "continue_auto_execution" | "retry_with_task_model"> {
  if (section === "pending") {
    return actionCode === "continue_auto_execution";
  }
  if (section === "exception") {
    return actionCode === "retry_with_task_model";
  }
  return false;
}

function buildIdempotencyKey(directorTaskId: string, actionCode: AutoDirectorMutationActionCode): string {
  return `${directorTaskId}:${actionCode}:${Date.now()}`;
}

function buildBatchRequestKey(actionCode: AutoDirectorMutationActionCode): string {
  return `${actionCode}:${Date.now()}`;
}

function isBatchActionCode(
  actionCode: AutoDirectorMutationActionCode,
): actionCode is Extract<AutoDirectorMutationActionCode, "continue_auto_execution" | "retry_with_task_model"> {
  return actionCode === "continue_auto_execution" || actionCode === "retry_with_task_model";
}

function getSelectedSection(items: AutoDirectorFollowUpItem[]): AutoDirectorFollowUpSection | null {
  const sections = Array.from(new Set(items.map((item) => item.section)));
  return sections.length === 1 ? sections[0] : null;
}

function shouldConfirmAction(action: AutoDirectorAction): boolean {
  if (!action.requiresConfirm) {
    return false;
  }
  return window.confirm(followUpText("confirmAction", { label: presentDirectorLabel(action) }));
}

function parseEnumParam<T extends string>(value: string | null, candidates: readonly T[]): T | "" {
  const normalized = value?.trim() ?? "";
  if (!normalized) {
    return "";
  }
  return candidates.includes(normalized as T) ? (normalized as T) : "";
}

export default function AutoDirectorFollowUpCenterPage() {
  useUiTranslation("autoDirectorFollowUps");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedDirectorTaskIds, setSelectedDirectorTaskIds] = useState<string[]>([]);

  const selectedNovelId = searchParams.get("novelId")?.trim() || "";
  const currentDirectorQuery = useQuery({
    queryKey: ["novels", "director-current", selectedNovelId],
    queryFn: () => getCurrentDirectorTask(selectedNovelId),
    enabled: Boolean(selectedNovelId),
    retry: false,
  });
  const section = parseEnumParam(searchParams.get("section"), AUTO_DIRECTOR_FOLLOW_UP_SECTIONS);
  const reason = parseEnumParam(searchParams.get("reason"), AUTO_DIRECTOR_FOLLOW_UP_REASONS);
  const status = parseEnumParam(searchParams.get("status"), TASK_STATUSES);
  const supportsBatch = searchParams.get("supportsBatch")?.trim() || "";
  const channelType = parseEnumParam(searchParams.get("channelType"), AUTO_DIRECTOR_CHANNEL_TYPES);
  const page = Math.max(1, Number(searchParams.get("page") || "1"));
  const pageSize = 20;
  const paramsKey = buildListParamsKey({
    section,
    reason,
    status,
    supportsBatch,
    channelType,
    page,
    pageSize,
  });
  const selectionContextKey = JSON.stringify([selectedNovelId, paramsKey]);
  const [selectedTaskOverride, setSelectedTaskOverride] = useState<FollowUpTaskOverride | null>(null);

  const overviewQuery = useQuery({
    queryKey: queryKeys.autoDirectorFollowUps.overview,
    queryFn: getAutoDirectorFollowUpOverview,
    refetchInterval: (query) => {
      const totalCount = query.state.data?.data?.totalCount ?? 0;
      return totalCount > 0 ? 4000 : false;
    },
  });

  const listQuery = useQuery({
    queryKey: queryKeys.autoDirectorFollowUps.list(paramsKey),
    queryFn: () => listAutoDirectorFollowUps({
      section: section || undefined,
      reason: reason || undefined,
      status: status || undefined,
      supportsBatch: supportsBatch ? supportsBatch === "true" : undefined,
      channelType: channelType || undefined,
      page,
      pageSize,
    }),
    refetchInterval: (query) => {
      const items = query.state.data?.data?.items ?? [];
      return items.some((item) => item.status === "failed" || item.status === "waiting_approval") ? 4000 : false;
    },
  });

  const items = listQuery.data?.data?.items ?? [];
  const selectedDirectorTaskId = resolveFollowUpSelectedTaskId({
    override: selectedTaskOverride,
    contextKey: selectionContextKey,
    items,
    fallbackTaskId: selectedNovelId ? currentDirectorQuery.data?.data?.id ?? "" : items[0]?.directorTaskId ?? "",
  });

  const detailQuery = useQuery({
    queryKey: queryKeys.autoDirectorFollowUps.detail(selectedDirectorTaskId || "none"),
    queryFn: () => getAutoDirectorFollowUpDetail(selectedDirectorTaskId),
    enabled: Boolean(selectedDirectorTaskId),
    retry: false,
  });

  useEffect(() => {
    const cleaned = stripLegacyTaskUrlParams(searchParams);
    if (cleaned.toString() !== searchParams.toString()) {
      setSearchParams(cleaned, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  useEffect(() => {
    setSelectedDirectorTaskIds((current) => reconcileSelectedTaskIds(current, items));
  }, [items]);

  useEffect(() => {
    setSelectedTaskOverride((current) => current?.contextKey === selectionContextKey ? current : null);
  }, [selectionContextKey]);

  useEffect(() => {
    if (!listQuery.isSuccess) {
      return;
    }
    setSelectedTaskOverride((current) => current?.contextKey === selectionContextKey
      && !items.some((item) => item.directorTaskId === current.taskId)
      ? null : current);
  }, [items, listQuery.isSuccess, selectionContextKey]);

  const selectedItems = useMemo(
    () => items.filter((item) => selectedDirectorTaskIds.includes(item.directorTaskId)),
    [items, selectedDirectorTaskIds],
  );

  const batchActionCode = useMemo(() => {
    if (selectedItems.length === 0) {
      return null;
    }
    const intersection = selectedItems
      .map((item) => item.batchActionCodes)
      .reduce<AutoDirectorMutationActionCode[]>((sharedCodes, codes, index) => {
        if (index === 0) {
          return [...codes];
        }
        return sharedCodes.filter((code) => codes.includes(code));
      }, []);
    const selectedSection = getSelectedSection(selectedItems);
    if (!selectedSection) {
      return null;
    }
    return intersection.find((code) => isBatchActionAllowedForSection(selectedSection, code)) ?? null;
  }, [selectedItems]);

  const invalidateFollowUps = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.autoDirectorFollowUps.overview }),
      queryClient.invalidateQueries({ queryKey: queryKeys.autoDirectorFollowUps.list(paramsKey) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.tasks.overview }),
      queryClient.invalidateQueries({ queryKey: ["novels", "director-current", selectedNovelId] }),
      queryClient.invalidateQueries({ queryKey: ["auto-director-follow-ups"] }),
    ]);
    if (selectedDirectorTaskId) {
      await queryClient.invalidateQueries({ queryKey: queryKeys.autoDirectorFollowUps.detail(selectedDirectorTaskId) });
    }
  };

  const actionMutation = useMutation({
    mutationFn: (input: {
      directorTaskId: string;
      actionCode: AutoDirectorMutationActionCode;
    }) => executeAutoDirectorFollowUpAction(input.directorTaskId, {
      actionCode: input.actionCode,
      idempotencyKey: buildIdempotencyKey(input.directorTaskId, input.actionCode),
    }),
    onSuccess: async (response) => {
      await invalidateFollowUps();
      toast.success(localizeMessage(response.uiMessage, response.message?.trim() || followUpText("submitted")));
    },
  });

  const batchMutation = useMutation({
    mutationFn: (input: {
      actionCode: Extract<AutoDirectorMutationActionCode, "continue_auto_execution" | "retry_with_task_model">;
      directorTaskIds: string[];
    }) => executeAutoDirectorFollowUpBatchAction({
      actionCode: input.actionCode,
      taskIds: input.directorTaskIds,
      batchRequestKey: buildBatchRequestKey(input.actionCode),
    }),
    onSuccess: async (response) => {
      await invalidateFollowUps();
      toast.success(localizeMessage(response.uiMessage, response.message?.trim() || followUpText("batchSubmitted")));
      setSelectedDirectorTaskIds([]);
    },
  });

  const revalidationMutation = useMutation({
    mutationFn: revalidateAutoDirectorFollowUpDetail,
    onSuccess: async (response, directorTaskId) => {
      queryClient.setQueryData(
        queryKeys.autoDirectorFollowUps.detail(directorTaskId),
        response,
      );
      toast.success(followUpText("validated"));
    },
  });

  const handleSelectTask = (directorTaskId: string) => {
    setSelectedTaskOverride({ taskId: directorTaskId, contextKey: selectionContextKey });
  };

  const handleSectionChange = (nextSection: AutoDirectorFollowUpSection | "") => {
    setSelectedTaskOverride(null);
    setSearchParams((prev) => {
      const next = stripLegacyTaskUrlParams(prev);
      if (!nextSection) {
        next.delete("section");
        next.delete("novelId");
        next.delete("supportsBatch");
        next.set("page", "1");
        return next;
      }
      if (section === nextSection) {
        next.delete("section");
      } else {
        next.set("section", nextSection);
      }
      next.delete("novelId");
      next.delete("supportsBatch");
      next.set("page", "1");
      return next;
    });
    setSelectedDirectorTaskIds([]);
  };

  const handleFilterChange = (key: "reason" | "status" | "supportsBatch" | "channelType", value: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) {
        next.set(key, value);
      } else {
        next.delete(key);
      }
      next.set("page", "1");
      return next;
    });
  };

  const handleToggleSelected = (directorTaskId: string, checked: boolean) => {
    setSelectedDirectorTaskIds((current) => {
      if (checked) {
        return Array.from(new Set(current.concat(directorTaskId)));
      }
      return current.filter((id) => id !== directorTaskId);
    });
  };

  const handleExecuteAction = async (item: AutoDirectorFollowUpItem, action: AutoDirectorAction) => {
    if (action.kind === "navigation") {
      const internalTarget = resolveInternalNavigationTarget(action.targetUrl);
      if (internalTarget) {
        navigate(getTaskSourceHref(internalTarget));
        return;
      }
      const externalTarget = action.targetUrl?.trim();
      if (externalTarget && /^https?:\/\//i.test(externalTarget)) {
        window.location.assign(externalTarget);
      }
      return;
    }
    if (shouldConfirmAction(action) === false && action.requiresConfirm) {
      return;
    }
    const actionCode = action.code as AutoDirectorMutationActionCode;
    await actionMutation.mutateAsync({
      directorTaskId: item.directorTaskId,
      actionCode,
    });
  };

  const handleExecuteBatch = async () => {
    if (!batchActionCode || !isBatchActionCode(batchActionCode) || selectedItems.length === 0) {
      return;
    }
    await batchMutation.mutateAsync({
      actionCode: batchActionCode,
      directorTaskIds: selectedItems.map((item) => item.directorTaskId),
    });
  };

  const handleRefreshValidation = async () => {
    if (!selectedDirectorTaskId) {
      return;
    }
    await revalidationMutation.mutateAsync(selectedDirectorTaskId);
  };

  const handleSafeFix = async () => {
    if (!selectedDirectorTaskId) {
      return;
    }
    await actionMutation.mutateAsync({
      directorTaskId: selectedDirectorTaskId,
      actionCode: "safe_fix_validation",
    });
  };

  const overview = overviewQuery.data?.data ?? null;
  const {
    criticalCount,
    pendingActionCount,
    progressCount,
    replanCount,
    recommendedSection,
  } = resolveFollowUpOverviewPresentation(overview);
  const overviewErrorMessage = overviewQuery.error instanceof Error
    ? presentUiFeedback(overviewQuery.error)
    : overviewQuery.isError ? followUpText("overviewError") : null;
  const listErrorMessage = listQuery.error instanceof Error
    ? presentUiFeedback(listQuery.error)
    : listQuery.isError ? followUpText("listError") : null;
  const detailErrorMessage = detailQuery.error instanceof Error
    ? presentUiFeedback(detailQuery.error)
    : detailQuery.isError ? followUpText("detailError") : null;

  return (
    <div className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpPageRoot}>
      <WorkspaceHeader
        icon={ShieldAlert}
        context={followUpText("director")}
        title={uiI18n.t("directorFollowUpCenter", {ns: "autoDirectorFollowUps"})}
        description={uiI18n.t("followUpCenterDescription", {ns: "autoDirectorFollowUps"})}
        meta={(
          <>
            <span><UiText namespace="autoDirectorFollowUps" messageKey="blockedCount" values={{criticalCount: (criticalCount)}} /></span>
            <span><UiText namespace="autoDirectorFollowUps" messageKey="pendingActionCount" values={{pendingActionCount: (pendingActionCount)}} /></span>
            <span><UiText namespace="autoDirectorFollowUps" messageKey="autoProgressCount" values={{progressCount: (progressCount)}} /></span>
          </>
        )}
        actions={(
          <Button
            type="button"
            variant="outline"
            disabled={overviewQuery.isFetching || listQuery.isFetching}
            onClick={() => void Promise.all([overviewQuery.refetch(), listQuery.refetch()])}
          >
            <RefreshCw className={overviewQuery.isFetching || listQuery.isFetching ? "h-4 w-4 animate-spin" : "h-4 w-4"} aria-hidden="true" />
            {uiI18n.t("refreshFollowUps", {ns: "autoDirectorFollowUps"})}</Button>
        )}
      />

      {overviewQuery.isLoading ? (
        <WorkspaceNextAction
          icon={Activity}
          tone="info"
          title={uiI18n.t("loadingDirectorFollowUps", {ns: "autoDirectorFollowUps"})}
          description={uiI18n.t("loadingFollowUpsDescription", {ns: "autoDirectorFollowUps"})}
        />
      ) : overviewErrorMessage ? (
        <WorkspaceNextAction
          icon={RefreshCw}
          tone="danger"
          title={uiI18n.t("reloadDirectorFollowUps", {ns: "autoDirectorFollowUps"})}
          description={overviewErrorMessage}
          consequence={followUpText("reloadHint")}
          action={<Button size="sm" variant="outline" onClick={() => void overviewQuery.refetch()}>{uiI18n.t("reload", {ns: "autoDirectorFollowUps"})}</Button>}
        />
      ) : (
        <WorkspaceNextAction
          icon={criticalCount > 0 ? ShieldAlert : Activity}
          tone={criticalCount > 0 ? "danger" : pendingActionCount > 0 ? "info" : progressCount > 0 ? "info" : "success"}
          title={replanCount > 0 ? uiI18n.t("handleReplanFirst", {ns: "autoDirectorFollowUps"}) : criticalCount > 0 ? uiI18n.t("handleBlockedFirst", {ns: "autoDirectorFollowUps"}) : pendingActionCount > 0 ? uiI18n.t("confirmPendingNodes", {ns: "autoDirectorFollowUps"}) : progressCount > 0 ? uiI18n.t("directorInProgress", {ns: "autoDirectorFollowUps"}) : uiI18n.t("noFollowUpsNeeded", {ns: "autoDirectorFollowUps"})}
          description={criticalCount > 0
            ? replanCount > 0
              ? uiI18n.t("replanImpactHint", {ns: "autoDirectorFollowUps"})
              : uiI18n.t("checkValidationHint", {ns: "autoDirectorFollowUps"})
            : pendingActionCount > 0
              ? uiI18n.t("pendingActionHint", {ns: "autoDirectorFollowUps"})
              : progressCount > 0
                ? uiI18n.t("autoProgressHint", {ns: "autoDirectorFollowUps"})
                : uiI18n.t("futureFollowUpHint", {ns: "autoDirectorFollowUps"})}
          consequence={recommendedSection ? followUpText("switchHint") : undefined}
          action={recommendedSection ? (
            <Button size="sm" variant={criticalCount > 0 ? "destructive" : "outline"} onClick={() => handleSectionChange(recommendedSection)}>{uiI18n.t("viewRecommendedSection", {ns: "autoDirectorFollowUps"})}</Button>
          ) : undefined}
        />
      )}

      <AutoDirectorFollowUpOverviewCards
        overview={overview}
        list={listQuery.data?.data ?? null}
        activeSection={section}
        onSectionChange={handleSectionChange}
      />

      <div className={AUTO_DIRECTOR_MOBILE_CLASSES.followUpMasterDetailGrid}>
        <AutoDirectorFollowUpListPanel
          items={items}
          pagination={listQuery.data?.data?.pagination ?? null}
          filters={listQuery.data?.data?.availableFilters ?? null}
          activeReason={reason}
          activeSection={section}
          activeStatus={status}
          activeSupportsBatch={supportsBatch}
          selectedTaskId={selectedDirectorTaskId}
          selectedTaskIds={selectedDirectorTaskIds}
          loading={listQuery.isLoading}
          errorMessage={listErrorMessage}
          actionLoading={actionMutation.isPending || batchMutation.isPending}
          onSelectTask={handleSelectTask}
          onFilterChange={handleFilterChange}
          onToggleSelected={handleToggleSelected}
          onRetry={() => void listQuery.refetch()}
          onPageChange={(nextPage: number) => {
            setSearchParams((prev) => {
              const next = new URLSearchParams(prev);
              next.set("page", String(nextPage));
              return next;
            });
          }}
        />

        <AutoDirectorFollowUpDetailPanel
          detail={detailQuery.data?.data ?? null}
          selectedItem={items.find((item) => item.directorTaskId === selectedDirectorTaskId) ?? null}
          loading={detailQuery.isLoading || revalidationMutation.isPending}
          errorMessage={detailErrorMessage}
          actionLoading={actionMutation.isPending || revalidationMutation.isPending}
          onExecuteAction={handleExecuteAction}
          onRefreshValidation={handleRefreshValidation}
          onSafeFix={handleSafeFix}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>

      <AutoDirectorFollowUpBatchBar
        selectedItems={selectedItems}
        batchActionCode={batchActionCode}
        loading={batchMutation.isPending}
        onClear={() => setSelectedDirectorTaskIds([])}
        onExecute={handleExecuteBatch}
      />
    </div>
  );
}
