import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, Save } from "lucide-react";
import type { APIKeyStatus, ModelRouteConnectivityStatus } from "@/api/settings";
import type { ModelRouteTaskType } from "@ai-novel/shared/types/novel";
import SearchableSelect from "@/components/common/SearchableSelect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import {
  getModelOptions,
  getPreferredModel,
  getProviderConfig,
  getProviderDisplayName,
  resolveConnectivityState,
  type ConnectivityState,
  type RouteDraft,
} from "../../modelRoutes.utils";
import {
  FUNCTIONAL_ROUTE_GROUPS,
  resolveFunctionalGroupForTaskType,
  type FunctionalRouteGroupId,
} from "./routeGroups";

interface FunctionalTaskRoutesPanelProps {
  taskTypes: readonly ModelRouteTaskType[];
  providerConfigs: APIKeyStatus[];
  providerOptions: string[];
  highlightTaskType?: ModelRouteTaskType | null;
  getRouteDraft: (taskType: ModelRouteTaskType) => RouteDraft;
  dirtyTaskTypeSet: ReadonlySet<ModelRouteTaskType>;
  connectivityMap: ReadonlyMap<string, ModelRouteConnectivityStatus>;
  isCheckingConnectivity: boolean;
  isSavingRoutes: boolean;
  onPatchTaskTypes: (taskTypes: readonly ModelRouteTaskType[], patch: Partial<RouteDraft>) => void;
  onSaveTaskTypes: (taskTypes: readonly ModelRouteTaskType[]) => void;
  renderDetailedRouteRow: (taskType: ModelRouteTaskType) => ReactNode;
  renderAdvancedTools?: () => ReactNode;
}

function GroupStatusDot({ state }: { state: ConnectivityState }) {
  const colorClass = state === "healthy"
    ? "bg-success"
    : state === "failed"
      ? "bg-destructive"
      : state === "checking"
        ? "bg-warning"
        : "bg-muted-foreground/35";
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${colorClass}`} aria-hidden="true" />;
}

export function FunctionalTaskRoutesPanel({
  taskTypes,
  providerConfigs,
  providerOptions,
  highlightTaskType,
  getRouteDraft,
  dirtyTaskTypeSet,
  connectivityMap,
  isCheckingConnectivity,
  isSavingRoutes,
  onPatchTaskTypes,
  onSaveTaskTypes,
  renderDetailedRouteRow,
  renderAdvancedTools,
}: FunctionalTaskRoutesPanelProps) {
  const { t } = useTranslation("settingsPages");
  const highlightedGroupId = highlightTaskType ? resolveFunctionalGroupForTaskType(highlightTaskType) : null;
  const [expandedGroups, setExpandedGroups] = useState<Partial<Record<FunctionalRouteGroupId, boolean>>>(() => (
    highlightedGroupId ? { [highlightedGroupId]: false } : {}
  ));

  const availableSet = useMemo(() => new Set<ModelRouteTaskType>(taskTypes), [taskTypes]);
  const providerSelectOptions = useMemo(
    () => providerOptions.map((item) => ({
      value: item,
      label: getProviderDisplayName(providerConfigs, item),
    })),
    [providerConfigs, providerOptions],
  );

  const toggleGroupExpand = (id: FunctionalRouteGroupId) => {
    setExpandedGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-5" data-testid="functional-task-routes-panel">
      <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70">
        {FUNCTIONAL_ROUTE_GROUPS.map((group) => {
          const members = group.taskTypes.filter((taskType) => availableSet.has(taskType));
          if (members.length === 0) return null;

          const primaryTask = availableSet.has(group.primaryTaskType) ? group.primaryTaskType : members[0];
          const primaryDraft = getRouteDraft(primaryTask);
          const modelOptions = getModelOptions(providerConfigs, primaryDraft.provider, primaryDraft.model);
          const distinctTargets = new Set(
            members.map((taskType) => {
              const d = getRouteDraft(taskType);
              return `${d.provider.trim()}::${d.model.trim()}`;
            }),
          );
          const isSplit = members.length > 1 && distinctTargets.size > 1;
          const isDirty = members.some((taskType) => dirtyTaskTypeSet.has(taskType));
          const isExpanded = Boolean(expandedGroups[group.id]);
          const isHighlighted = highlightedGroupId === group.id;

          const states = members.map((taskType) =>
            resolveConnectivityState(connectivityMap.get(taskType), isCheckingConnectivity),
          );
          const groupState: ConnectivityState = states.includes("checking")
            ? "checking"
            : states.includes("failed")
              ? "failed"
              : states.includes("healthy")
                ? "healthy"
                : "idle";

          return (
            <div
              key={group.id}
              data-functional-group={group.id}
              className={cn("transition-colors", isHighlighted && "bg-primary/[0.04]")}
            >
              <div className="grid gap-3 px-4 py-3.5 lg:grid-cols-[minmax(0,1fr)_168px_minmax(190px,240px)_auto] lg:items-center">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <GroupStatusDot state={groupState} />
                    <span className="text-sm font-medium text-foreground">
                      {t(`functionalRouteGroups.${group.id}.title`)}
                    </span>
                    {isSplit ? (
                      <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">
                        {t("modelManagement.routeSetupMode.divergedBadge")}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    {t(`functionalRouteGroups.${group.id}.description`)}
                  </p>
                </div>

                <Select
                  size="sm"
                  value={primaryDraft.provider}
                  disabled={isSavingRoutes}
                  onValueChange={(nextProvider) => {
                    const nextModel = getPreferredModel(getProviderConfig(providerConfigs, nextProvider));
                    onPatchTaskTypes(members, {
                      provider: nextProvider,
                      model: nextModel,
                      requestProtocol: "auto",
                      structuredResponseFormat: "auto",
                      reasoningEffort: "",
                    });
                  }}
                  options={providerSelectOptions}
                />

                <SearchableSelect
                  value={primaryDraft.model}
                  disabled={isSavingRoutes}
                  onValueChange={(nextModel) => {
                    onPatchTaskTypes(members, {
                      provider: primaryDraft.provider,
                      model: nextModel,
                    });
                  }}
                  options={modelOptions.map((item) => ({ value: item }))}
                  placeholder={t("selectModel")}
                  searchPlaceholder={t("routesSearchModels")}
                  emptyText={t("noModelsAvailableEmpty")}
                />

                <div className="flex items-center justify-end gap-1.5">
                  {isDirty ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={isSavingRoutes}
                      onClick={() => onSaveTaskTypes(members)}
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t("saveRoute")}</span>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => toggleGroupExpand(group.id)}
                  >
                    <span>
                      {isExpanded
                        ? t("modelManagement.routeSetupMode.collapseSubtasks")
                        : members.length > 1
                          ? t("modelManagement.routeSetupMode.splitSubtasks", { count: members.length })
                          : t("quickSwitch.advancedParamsButton")}
                    </span>
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>

              {isExpanded ? (
                <div className="divide-y divide-border/50 border-t border-border/50 bg-muted/15 pl-3">
                  {members.map((taskType) => (
                    <div key={taskType}>{renderDetailedRouteRow(taskType)}</div>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* Collapsible power-user section: bulk switcher + full 11-task matrix */}
      <details className="group rounded-xl border border-border/60 bg-muted/15" data-testid="advanced-all-routes-details">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-sm font-medium text-foreground select-none hover:bg-muted/30">
          <div className="space-y-0.5">
            <span>{t("modelManagement.routeSetupMode.advancedAllTasksSummary", { count: taskTypes.length })}</span>
            <p className="text-xs font-normal text-muted-foreground">
              {t("modelManagement.routeSetupMode.advancedAllTasksHint")}
            </p>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="space-y-5 border-t border-border/60 p-4">
          {renderAdvancedTools?.()}
          <div className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-background">
            {taskTypes.map((taskType) => (
              <div key={taskType}>{renderDetailedRouteRow(taskType)}</div>
            ))}
          </div>
        </div>
      </details>
    </div>
  );
}
