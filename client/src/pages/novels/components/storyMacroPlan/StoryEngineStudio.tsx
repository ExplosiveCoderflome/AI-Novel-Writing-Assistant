import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { AlertTriangle, ArrowRight, CheckCircle2, Compass, FileText, Flame, GitBranch, Lock, Sparkles, Target } from "lucide-react";
import AiButton from "@/components/common/AiButton";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { StoryMacroField } from "@ai-novel/shared/types/storyMacro";
import type { StoryMacroTabProps } from "../NovelEditView.types";
import {
  FieldActions,
  SUMMARY_FIELDS,
  listToText,
  textareaClassName,
} from "./fields";
import StoryMacroEditableField from "./StoryMacroEditableField";

interface StoryEngineStudioProps {
  tab: StoryMacroTabProps;
}

const readinessItems = [
  { key: "storyInput", get label(){return uiI18n.t("presentation.storyIntent", {ns: "novelStoryMacroPlan"});}, icon: <FileText className="h-3.5 w-3.5" /> },
  { key: "sellingPoint", get label(){return uiI18n.t("presentation.coreAppeal", {ns: "novelStoryMacroPlan"});}, icon: <Sparkles className="h-3.5 w-3.5" /> },
  { key: "conflict", get label(){return uiI18n.t("presentation.sustainedConflict", {ns: "novelStoryMacroPlan"});}, icon: <Flame className="h-3.5 w-3.5" /> },
  { key: "hook", get label(){return uiI18n.t("presentation.mainHook", {ns: "novelStoryMacroPlan"});}, icon: <Target className="h-3.5 w-3.5" /> },
  { key: "loop", get label(){return uiI18n.t("presentation.progressionLoop", {ns: "novelStoryMacroPlan"});}, icon: <GitBranch className="h-3.5 w-3.5" /> },
] as const;

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim().length > 0;
}

function previewText(value: string, fallback: string): string {
  const normalized = value.trim().replace(/\s+/g, " ");
  if (!normalized) {
    return fallback;
  }
  return normalized.length > 92 ? `${normalized.slice(0, 92)}...` : normalized;
}

function resolveNextAction(tab: StoryMacroTabProps): {
  title: string;
  description: string;
  tone: "neutral" | "info" | "success" | "warning";
} {
  if (!tab.storyInput.trim()) {
    return {
      title: uiI18n.t("presentation.startWithAStoryIdea", {ns: "novelStoryMacroPlan"}),
      description: uiI18n.t("presentation.describeTheProtagonistSSituationSustainedPressureDesiredReading", {ns: "novelStoryMacroPlan"}),
      tone: "warning",
    };
  }
  if (!tab.hasPlan) {
    return {
      title: uiI18n.t("presentation.generateStoryEngine", {ns: "novelStoryMacroPlan"}),
      description: uiI18n.t("presentation.askAiToDevelopTheAppealConflictHookProgression", {ns: "novelStoryMacroPlan"}),
      tone: "info",
    };
  }
  if (!tab.constraintEngine) {
    return {
      title: uiI18n.t("presentation.buildStoryConstraints", {ns: "novelStoryMacroPlan"}),
      description: uiI18n.t("presentation.turnTheStoryFrameworkIntoRulesForCharactersVolumes", {ns: "novelStoryMacroPlan"}),
      tone: "info",
    };
  }
  return {
    title: uiI18n.t("presentation.saveBeforeContinuing", {ns: "novelStoryMacroPlan"}),
    description: uiI18n.t("presentation.saveTheStoryFrameworkThenContinueWithCharactersVolumes", {ns: "novelStoryMacroPlan"}),
    tone: "success",
  };
}

function StoryReadinessPanel({ tab }: { tab: StoryMacroTabProps }) {
  useUiTranslation("novelStoryMacroPlan");
  const readiness = {
    storyInput: hasText(tab.storyInput),
    sellingPoint: hasText(tab.decomposition.selling_point),
    conflict: hasText(tab.decomposition.core_conflict),
    hook: hasText(tab.decomposition.main_hook),
    loop: hasText(tab.decomposition.progression_loop),
  };
  const readyCount = readinessItems.filter((item) => readiness[item.key]).length;
  const percent = Math.round((readyCount / readinessItems.length) * 100);
  const lockedCount = Object.values(tab.lockedFields).filter(Boolean).length;
  const nextAction = resolveNextAction(tab);

  return (
    <aside className="space-y-4 rounded-lg border border-border/70 bg-muted/10 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="text-sm font-semibold text-foreground">{uiI18n.t("planningReadiness", {ns: "novelStoryMacroPlan"})}</div>
          <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="novelStoryMacroPlan" messageKey="readycountNumberLengthNumberCoreRequirementsReady" values={{readyCount: (readyCount), length: (readinessItems.length)}} /></div>
        </div>
        <div className="text-2xl font-semibold text-foreground">{percent}%</div>
      </div>

      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
      </div>

      <div className="rounded-lg border border-border/60 bg-background/85 p-3">
        {readinessItems.map((item) => (
          <div key={item.key} className="grid grid-cols-[1.5rem,1fr,auto] items-center gap-3 border-t border-border/55 py-3 first:border-t-0 first:pt-0 last:pb-0">
            <div className={cn(
              "flex h-6 w-6 items-center justify-center rounded-md",
              readiness[item.key] ? "bg-emerald-500/10 text-emerald-700" : "bg-muted text-muted-foreground",
            )}>
              {item.icon}
            </div>
            <div className="text-sm text-foreground">{item.label}</div>
            {readiness[item.key] ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            ) : (
              <span className="text-xs text-muted-foreground">{uiI18n.t("missing", {ns: "novelStoryMacroPlan"})}</span>
            )}
          </div>
        ))}
      </div>

      <div className={cn(
        "rounded-lg border p-3",
        nextAction.tone === "success" && "border-emerald-500/20 bg-emerald-500/10",
        nextAction.tone === "warning" && "border-amber-500/25 bg-amber-500/10",
        nextAction.tone === "info" && "border-primary/20 bg-primary/5",
        nextAction.tone === "neutral" && "border-border/60 bg-background/85",
      )}>
        <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Compass className="h-4 w-4 text-primary" />
          {nextAction.title}
        </div>
        <div className="mt-2 text-xs leading-5 text-muted-foreground">{nextAction.description}</div>
      </div>

      <div className="grid gap-2 text-xs text-muted-foreground">
        <div className="flex items-start gap-2 rounded-md bg-background/70 p-2">
          <Lock className="mt-0.5 h-3.5 w-3.5 text-primary" />
          <span>{lockedCount > 0 ? uiI18n.t("lockedcountNumberFieldsAreLockedAndProtectedDuringRegeneration", {ns: "novelStoryMacroPlan", lockedCount: uiTextValue((lockedCount), "template")}) : uiI18n.t("lockFieldsYouWantToKeepThenAskAi", {ns: "novelStoryMacroPlan"})}</span>
        </div>
        <div className="flex items-start gap-2 rounded-md bg-background/70 p-2">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 text-amber-600" />
          <span>{tab.issues.length > 0 ? uiI18n.t("lengthNumberConflictsOrGapsNeedAttention", {ns: "novelStoryMacroPlan", length: uiTextValue((tab.issues.length), "template")}) : uiI18n.t("noConflictsHaveBeenReported", {ns: "novelStoryMacroPlan"})}</span>
        </div>
      </div>
    </aside>
  );
}

function SummaryFieldCard({ tab, field }: { tab: StoryMacroTabProps; field: StoryMacroField }) {
  useUiTranslation("novelStoryMacroPlan");
  const item = SUMMARY_FIELDS.find((candidate) => candidate.field === field);
  if (!item) {
    return null;
  }
  const value = tab.decomposition[item.field as keyof typeof tab.decomposition];

  return (
    <StoryMacroEditableField
      label={item.label}
      value={typeof value === "string" ? value : ""}
      onChange={(value) => tab.onFieldChange(item.field, value)}
      placeholder={item.placeholder}
      className="bg-background p-3"
      actions={
        <FieldActions
          field={item.field}
          lockedFields={tab.lockedFields}
          regeneratingField={tab.regeneratingField}
          storyInput={tab.storyInput}
          onToggleLock={tab.onToggleLock}
          onRegenerateField={tab.onRegenerateField}
        />
      }
    />
  );
}

export default function StoryEngineStudio({ tab }: StoryEngineStudioProps) {
  useUiTranslation("novelStoryMacroPlan");
  const payoffs = tab.decomposition.major_payoffs.filter((item) => item.trim());

  return (
    <section className="overflow-hidden rounded-lg border border-border/70 bg-background">
      <div className="grid gap-0 xl:grid-cols-[minmax(0,1fr),22rem]">
        <div className="space-y-5 p-4 lg:p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="border-primary/25 bg-primary/5 text-primary">{uiI18n.t("storyEngine", {ns: "novelStoryMacroPlan"})}</Badge>
                <span className="text-xs font-medium text-muted-foreground">{uiI18n.t("turnTheBookSPromiseIntoAFoundationFor", {ns: "novelStoryMacroPlan"})}</span>
              </div>
              <h2 className="mt-3 text-lg font-semibold leading-7 text-foreground">{uiI18n.t("shapeHowTheMainStoryKeepsMoving", {ns: "novelStoryMacroPlan"})}</h2>
              <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{uiI18n.t("defineWhyReadersKeepReadingHowConflictGrowsHow", {ns: "novelStoryMacroPlan"})}</p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <AiButton onClick={tab.onDecompose} disabled={tab.isDecomposing || !tab.storyInput.trim()}>
                {tab.isDecomposing ? uiI18n.t("generatingStatus_51d362", {ns: "novelStoryMacroPlan"}) : tab.hasPlan ? uiI18n.t("regenerateStoryEngine", {ns: "novelStoryMacroPlan"}) : uiI18n.t("generateStoryEngine", {ns: "novelStoryMacroPlan"})}
              </AiButton>
              <AiButton
                variant="secondary"
                onClick={tab.onBuildConstraintEngine}
                disabled={tab.isBuilding || !tab.decomposition.selling_point.trim()}
              >
                {tab.isBuilding ? uiI18n.t("building", {ns: "novelStoryMacroPlan"}) : uiI18n.t("buildStoryConstraints", {ns: "novelStoryMacroPlan"})}
              </AiButton>
              <Button variant="outline" onClick={tab.onSaveEdits} disabled={tab.isSaving}>
                {tab.isSaving ? uiI18n.t("savingEllipsis", {ns: "novelStoryMacroPlan"}) : uiI18n.t("saveChanges", {ns: "novelStoryMacroPlan"})}
              </Button>
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-border/60 bg-muted/10 p-3">
            <div className="text-sm font-medium text-foreground">{uiI18n.t("storyIdea", {ns: "novelStoryMacroPlan"})}</div>
            <textarea
              value={tab.storyInput}
              onChange={(event) => tab.onStoryInputChange(event.target.value)}
              placeholder={uiI18n.t("describeTheStoryIdeaPressureStylesToAvoidAnd", {ns: "novelStoryMacroPlan"})}
              className={textareaClassName("min-h-36")}
            />
            {tab.message ? (
              <div className="rounded-md bg-background/80 px-3 py-2 text-sm text-muted-foreground">
                {tab.message}
              </div>
            ) : null}
          </div>

          <div className="grid gap-3 lg:grid-cols-3">
            <div className="rounded-lg border border-border/60 bg-muted/10 p-3">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("whyReadersKeepReading", {ns: "novelStoryMacroPlan"})}</div>
              <div className="mt-2 text-sm font-semibold leading-6 text-foreground">
                {previewText(tab.decomposition.selling_point, uiI18n.t("presentation.waitingForTheCoreAppeal", {ns: "novelStoryMacroPlan"}))}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-muted/10 p-3">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("sustainedPressure", {ns: "novelStoryMacroPlan"})}</div>
              <div className="mt-2 text-sm font-semibold leading-6 text-foreground">
                {previewText(tab.decomposition.core_conflict, uiI18n.t("presentation.waitingForSustainedConflict", {ns: "novelStoryMacroPlan"}))}
              </div>
            </div>
            <div className="rounded-lg border border-border/60 bg-muted/10 p-3">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("keyPayoffs", {ns: "novelStoryMacroPlan"})}</div>
              <div className="mt-2 text-sm font-semibold leading-6 text-foreground">
                {payoffs.length > 0 ? uiI18n.t("lengthNumberMilestones", {ns: "novelStoryMacroPlan", length: uiTextValue((payoffs.length), "template")}) : uiI18n.t("waitingForPayoffMilestones", {ns: "novelStoryMacroPlan"})}
              </div>
            </div>
          </div>
        </div>

        <div className="border-t border-border/70 p-4 xl:border-l xl:border-t-0 lg:p-5">
          <StoryReadinessPanel tab={tab} />
        </div>
      </div>

      <div className="border-t border-border/70 bg-muted/5 p-4 lg:p-5">
        <div className="mb-4 flex flex-col gap-2 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h3 className="text-base font-semibold text-foreground">{uiI18n.t("mainStoryFramework", {ns: "novelStoryMacroPlan"})}</h3>
            <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("theseDetailsGuideCharactersVolumesAndChaptersClickThe", {ns: "novelStoryMacroPlan"})}</p>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{uiI18n.t("lockFieldsToKeep", {ns: "novelStoryMacroPlan"})}</span>
            <ArrowRight className="h-3.5 w-3.5" />
            <span>{uiI18n.t("thenRegenerateOtherFields", {ns: "novelStoryMacroPlan"})}</span>
          </div>
        </div>

        <div className="grid gap-3 xl:grid-cols-2">
          <SummaryFieldCard tab={tab} field="selling_point" />
          <SummaryFieldCard tab={tab} field="core_conflict" />
          <SummaryFieldCard tab={tab} field="main_hook" />
          <SummaryFieldCard tab={tab} field="ending_flavor" />
          <SummaryFieldCard tab={tab} field="progression_loop" />
          <SummaryFieldCard tab={tab} field="growth_path" />
          <StoryMacroEditableField
            label={uiI18n.t("keyPayoffs", {ns: "novelStoryMacroPlan"})}
            value={listToText(tab.decomposition.major_payoffs)}
            onChange={(value) => tab.onFieldChange(
              "major_payoffs",
              value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
            )}
            placeholder={uiI18n.t("oneKeyPayoffPerLine", {ns: "novelStoryMacroPlan"})}
            list
            className="bg-background p-3 xl:col-span-2"
            actions={
              <FieldActions
                field="major_payoffs"
                lockedFields={tab.lockedFields}
                regeneratingField={tab.regeneratingField}
                storyInput={tab.storyInput}
                onToggleLock={tab.onToggleLock}
                onRegenerateField={tab.onRegenerateField}
              />
            }
          />
        </div>
      </div>
    </section>
  );
}
