import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { LucideIcon } from "lucide-react";
import {
  BookOpenCheck,
  CircleAlert,
  Database,
  LoaderCircle,
  RefreshCw,
  SearchCheck,
  Upload,
} from "lucide-react";
import {
  AssetLibraryHeader,
  AssetLibraryRecommendation,
  type AssetLibraryTone,
} from "@/components/assetLibrary";
import OpenInCreativeHubButton from "@/components/creativeHub/OpenInCreativeHubButton";
import { Button } from "@/components/ui/button";

type RecommendationAction = "clear_filters" | "open_documents" | "open_ops" | "open_settings" | "retry" | "upload";

interface RecommendationState {
  action: RecommendationAction;
  actionLabel?: string;
  description: string;
  icon: LucideIcon;
  title: string;
  tone: AssetLibraryTone;
}

interface KnowledgeLibraryOverviewProps {
  activeJobCount: number;
  enabledCount: number;
  failedIndexDocumentCount: number;
  failedJobCount: number;
  hasFilters: boolean;
  isError: boolean;
  isLoading: boolean;
  searchableDocumentCount: number;
  selectedDocumentId?: string;
  visibleDocumentCount: number;
  onClearFilters: () => void;
  onOpenDocuments: () => void;
  onOpenOps: () => void;
  onOpenSettings?: () => void;
  onRetry: () => void;
  onUpload: () => void;
}

function getRecommendation(props: KnowledgeLibraryOverviewProps): RecommendationState {
  if (props.isError) {
    return {
      action: "retry",
      description: uiI18n.t("libraryLoadFailed", { ns: "interaction" }),
      icon: CircleAlert,
      title: uiI18n.t("libraryReload", { ns: "interaction" }),
      tone: "danger",
    };
  }
  if (props.isLoading) {
    return {
      action: "open_documents",
      description: uiI18n.t("libraryLoading", { ns: "interaction" }),
      icon: LoaderCircle,
      title: uiI18n.t("libraryReading", { ns: "interaction" }),
      tone: "neutral",
    };
  }
  if (props.activeJobCount > 0) {
    return {
      action: "open_ops",
      description: uiI18n.t("libraryActive", { ns: "interaction", total: props.activeJobCount }),
      icon: RefreshCw,
      title: uiI18n.t("libraryProgress", { ns: "interaction" }),
      tone: "info",
    };
  }
  if (props.failedIndexDocumentCount > 0 || props.failedJobCount > 0) {
    return {
      action: "open_ops",
      description: uiI18n.t("libraryIncomplete", { ns: "interaction" }),
      icon: CircleAlert,
      title: uiI18n.t("libraryFix", { ns: "interaction" }),
      tone: "warning",
    };
  }
  if (props.visibleDocumentCount === 0 && props.hasFilters) {
    return {
      action: "clear_filters",
      description: uiI18n.t("libraryEmptySearch", { ns: "interaction" }),
      icon: SearchCheck,
      title: uiI18n.t("libraryOther", { ns: "interaction" }),
      tone: "neutral",
    };
  }
  if (props.visibleDocumentCount === 0) {
    return {
      action: "upload",
      description: uiI18n.t("libraryIntro", { ns: "interaction" }),
      icon: Upload,
      title: uiI18n.t("libraryFirst", { ns: "interaction" }),
      tone: "info",
    };
  }
  if (props.enabledCount > 0 && props.searchableDocumentCount === 0) {
    return {
      action: props.onOpenSettings ? "open_settings" : "open_ops",
      actionLabel: uiI18n.t("libraryOpenRetrievalSettings", { ns: "interaction" }),
      description: uiI18n.t("libraryDirectReadyDesc", { ns: "interaction", count: props.enabledCount }),
      icon: BookOpenCheck,
      title: uiI18n.t("libraryDirectReadyTitle", { ns: "interaction" }),
      tone: "info",
    };
  }
  if (props.searchableDocumentCount === 0) {
    return {
      action: "open_documents",
      description: uiI18n.t("libraryEnable", { ns: "interaction" }),
      icon: Database,
      title: uiI18n.t("libraryPrepare", { ns: "interaction" }),
      tone: "warning",
    };
  }
  return {
    action: "open_documents",
    description: uiI18n.t("libraryReady", { ns: "interaction", total: props.searchableDocumentCount }),
    icon: BookOpenCheck,
    title: uiI18n.t("libraryChoose", { ns: "interaction" }),
    tone: "success",
  };
}

export default function KnowledgeLibraryOverview(props: KnowledgeLibraryOverviewProps) {
  useUiTranslation("knowledge");
  const recommendation = getRecommendation(props);
  const documentStatusUnavailable = props.isLoading || props.isError;

  const recommendationAction = (() => {
    switch (recommendation.action) {
      case "upload":
        return (
          <Button type="button" size="sm" onClick={props.onUpload}>
            <Upload className="h-4 w-4" />
            {uiI18n.t("uploadDocument", {ns: "knowledge"})}</Button>
        );
      case "retry":
        return (
          <Button type="button" size="sm" variant="outline" onClick={props.onRetry}>
            <RefreshCw className="h-4 w-4" />
            {uiI18n.t("reloadAction", {ns: "knowledge"})}</Button>
        );
      case "clear_filters":
        return (
          <Button type="button" size="sm" variant="outline" onClick={props.onClearFilters}>{uiI18n.t("clearFilters", {ns: "knowledge"})}</Button>
        );
      case "open_settings":
        return (
          <Button type="button" size="sm" variant="outline" onClick={props.onOpenSettings ?? props.onOpenOps}>
            {recommendation.actionLabel ?? uiI18n.t("libraryOpenRetrievalSettings", { ns: "interaction" })}
          </Button>
        );
      case "open_ops":
        return (
          <Button type="button" size="sm" variant="outline" onClick={props.onOpenOps}>{uiI18n.t("viewIndexStatus", {ns: "knowledge"})}</Button>
        );
      default:
        if (props.isLoading) {
          return (
            <Button type="button" size="sm" variant="outline" disabled>{uiI18n.t("loading", {ns: "knowledge"})}</Button>
          );
        }
        return (
          <Button type="button" size="sm" variant="outline" onClick={props.onOpenDocuments}>{uiI18n.t("viewMaterials", {ns: "knowledge"})}</Button>
        );
    }
  })();

  return (
    <>
      <AssetLibraryHeader
        icon={Database}
        context={uiI18n.t("libraryContext", { ns: "interaction" })}
        title={uiI18n.t("knowledgeLibrary", {ns: "knowledge"})}
        description={uiI18n.t("knowledgeLibraryDescription", {ns: "knowledge"})}
        actions={(
          <>
            <Button type="button" onClick={props.onUpload}>
              <Upload className="h-4 w-4" />
              {uiI18n.t("uploadDocument", {ns: "knowledge"})}</Button>
            <OpenInCreativeHubButton
              bindings={{ knowledgeDocumentIds: props.selectedDocumentId ? [props.selectedDocumentId] : [] }}
              label={uiI18n.t("sendToCreationHub", {ns: "knowledge"})}
            />
          </>
        )}
      />

      <section aria-label={uiI18n.t("knowledgeMaterialStatus", {ns: "knowledge"})} className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl bg-muted/25 px-5 py-3">
        {[
          { label: props.hasFilters ? uiI18n.t("libraryResults", { ns: "interaction" }) : uiI18n.t("libraryAll", { ns: "interaction" }), value: documentStatusUnavailable ? "—" : props.visibleDocumentCount, dot: "bg-muted-foreground/45" },
          { label: uiI18n.t("libraryEnabled", { ns: "interaction" }), value: documentStatusUnavailable ? "—" : props.enabledCount, dot: "bg-success" },
          { label: uiI18n.t("librarySearchable", { ns: "interaction" }), value: documentStatusUnavailable ? "—" : props.searchableDocumentCount, dot: "bg-success" },
          { label: uiI18n.t("librarySync", { ns: "interaction" }), value: props.activeJobCount, dot: props.failedJobCount > 0 ? "bg-destructive" : "bg-info" },
        ].map((item) => (
          <div key={item.label} className="flex items-center gap-2 text-sm">
            <span className={`h-2 w-2 rounded-full ${item.dot}`} aria-hidden="true" />
            <span className="text-muted-foreground">{item.label}</span>
            <span className="font-semibold tabular-nums text-foreground">{item.value}</span>
          </div>
        ))}
        {props.failedJobCount > 0 ? (
          <span className="text-xs text-destructive"><UiText namespace="knowledge" messageKey="failedIndexJobs" values={{failedJobCount: (props.failedJobCount)}} /></span>
        ) : null}
      </section>

      {recommendation.tone !== "success" ? (
        <AssetLibraryRecommendation
          icon={recommendation.icon}
          title={recommendation.title}
          description={recommendation.description}
          tone={recommendation.tone}
          action={recommendationAction}
        />
      ) : null}
    </>
  );
}
