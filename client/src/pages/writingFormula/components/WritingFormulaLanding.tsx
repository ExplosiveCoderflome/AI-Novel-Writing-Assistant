import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber } from "@/i18n";
import { useState } from "react";
import { ChevronDown, Edit3, FlaskConical, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { LandingProfileItem } from "../writingFormulaLandingItems";
import { buildReadableRuleEntries, type RuleEntry } from "../writingFormulaRulePresentation";
import { RuleEntries } from "./RuleEntries";

interface WritingFormulaLandingProps {
  onOpenCreate: () => void;
  onSelectProfile: (profileId: string) => void;
  onEditProfile: (profileId: string) => void;
  onOpenWorkbench: (profileId: string) => void;
  onUseProfileForClean: (profileId: string) => void;
  onDeleteProfile: (profileId: string) => void;
  onOpenPromptLab: () => void;
  onRetry: () => void;
  loading: boolean;
  error?: string;
  deletePending: boolean;
  profileItems: LandingProfileItem[];
  selectedProfileId: string;
}

function DetailStatRow(props: { label: string; value: string }) {
  useUiTranslation("writingFormula");
  return (
    <div className="flex items-start justify-between gap-4 text-sm leading-6">
      <dt className="shrink-0 text-muted-foreground">{props.label}</dt>
      <dd className="min-w-0 break-words text-right">{props.value}</dd>
    </div>
  );
}

function RuleDisclosure(props: { title: string; summary: string; entries: RuleEntry[] }) {
  useUiTranslation("writingFormula");
  return (
    <details className="group py-3">
      <summary className="cursor-pointer list-none rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span className="flex items-center justify-between gap-3 text-sm font-medium">
          {props.title}
          <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
        </span>
        <span className="mt-1.5 line-clamp-2 text-sm leading-6 text-muted-foreground group-open:hidden">{props.summary}</span>
      </summary>
      {props.entries.length ? (
        <div className="mt-2">
          <RuleEntries entries={props.entries} />
        </div>
      ) : (
        <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-7 text-muted-foreground">{props.summary}</p>
      )}
    </details>
  );
}

export default function WritingFormulaLanding(props: WritingFormulaLandingProps) {
  useUiTranslation("writingFormula");
  const [search, setSearch] = useState("");
  const [collapsedProfileId, setCollapsedProfileId] = useState<string | null>(null);
  const query = search.trim().toLocaleLowerCase();
  const visibleProfiles = props.profileItems.filter((profile) => (
    [profile.name, profile.description, profile.category, ...profile.tags].join(" ").toLocaleLowerCase().includes(query)
  ));
  const customProfiles = visibleProfiles.filter((item) => !item.isStarter);
  const starterProfiles = visibleProfiles.filter((item) => item.isStarter);

  const renderProfileCard = (profile: LandingProfileItem) => {
    const isSelected = profile.id === props.selectedProfileId;
    const showDetails = isSelected && collapsedProfileId !== profile.id;
    const detailsId = "writing-profile-details-" + profile.id;

    return (
      <article key={profile.id} className={cn(
        "border-l-2 px-4 py-5 transition-colors sm:px-6",
        isSelected ? "border-l-primary bg-primary/[0.04]" : "border-l-transparent hover:bg-muted/20",
      )}>
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <button type="button" aria-expanded={showDetails} aria-controls={showDetails ? detailsId : undefined}
            aria-label={uiI18n.t(showDetails ? "presentation.collapseStyle" : "presentation.viewStyle", {ns: "writingFormula", name: profile.name})}
            className="min-w-0 flex-1 basis-80 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => {
              // Folding a preview must not change the active profile or clear its test draft.
              if (isSelected) {
                setCollapsedProfileId(showDetails ? profile.id : null);
              } else {
                setCollapsedProfileId(null);
                props.onSelectProfile(profile.id);
              }
            }}>
            <span className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-words text-base font-semibold leading-6">{profile.name}</span>
              <ChevronDown aria-hidden="true" className={cn(
                "mt-1 h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
                showDetails && "rotate-180",
              )} />
            </span>
            <span className="mt-1.5 block text-xs text-muted-foreground">
              {profile.originLabel}{profile.category ? " · " + profile.category : ""}
            </span>
            {!showDetails ? <span className="mt-2 line-clamp-2 text-sm leading-6 text-muted-foreground">{profile.summaryLine}</span> : null}
          </button>

          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={uiI18n.t("presentation.actionsForStyle", {ns: "writingFormula", name: profile.name})}>
            <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs"
              title={uiI18n.t("editTheStyleDescriptionRulesAndAntiAiConstraints", {ns: "writingFormula"})} onClick={() => props.onEditProfile(profile.id)}>
              <Edit3 aria-hidden="true" className="h-3.5 w-3.5" />{uiI18n.t("editSettings", {ns: "writingFormula"})}</Button>
            <Button type="button" size="sm" variant={isSelected ? "default" : "secondary"} className="h-8 px-2.5 text-xs"
              title={uiI18n.t("linkATargetOrWriteASampleWithThis", {ns: "writingFormula"})} onClick={() => props.onOpenWorkbench(profile.id)}>
              <FlaskConical aria-hidden="true" className="h-3.5 w-3.5" />{uiI18n.t("applyAndTest", {ns: "writingFormula"})}</Button>
            <Button type="button" size="sm" variant="ghost" className="h-8 px-2 text-xs"
              title={uiI18n.t("analyzeProseAndPreviewALocalRevision", {ns: "writingFormula"})} onClick={() => props.onUseProfileForClean(profile.id)}>
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />{uiI18n.t("reduceAiTone", {ns: "writingFormula"})}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={props.deletePending}
              className="h-8 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              aria-label={uiI18n.t("presentation.deleteStyle", {ns: "writingFormula", name: profile.name})} onClick={() => props.onDeleteProfile(profile.id)}>
              <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />{props.deletePending ? uiI18n.t("deleting", {ns: "writingFormula"}) : uiI18n.t("delete", {ns: "writingFormula"})}
            </Button>
          </div>
        </div>

        {profile.tags.length > 0 || (!showDetails && profile.recentNovelTitle) ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {profile.tags.slice(0, 4).map((tag) => (
              <span key={tag} className="rounded bg-muted/60 px-2 py-1 text-xs text-muted-foreground">{tag}</span>
            ))}
            {!showDetails && profile.recentNovelTitle ? (
              <span className="text-xs text-muted-foreground"><UiText namespace="writingFormula" messageKey="recentlyLinked" values={{recentNovelTitle: (profile.recentNovelTitle)}} /></span>
            ) : null}
          </div>
        ) : null}

        {showDetails ? (
          <div id={detailsId} className="mt-5 grid gap-6 border-t border-border/60 pt-5 xl:grid-cols-[minmax(0,1fr)_280px]">
            <div className="min-w-0 space-y-5">
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">{uiI18n.t("feelAndIdentity", {ns: "writingFormula"})}</h3>
                <p className="whitespace-pre-wrap break-words text-sm leading-7">{profile.description}</p>
              </section>
              <section>
                <h3 className="mb-1 text-sm font-semibold">{uiI18n.t("ruleSummaries", {ns: "writingFormula"})}</h3>
                <div className="divide-y divide-border/60">
                  <RuleDisclosure title={uiI18n.t("plotProgression", {ns: "writingFormula"})} summary={profile.narrativeSummary}
                    entries={buildReadableRuleEntries("narrativeRules", profile.rules.narrativeRules)} />
                  <RuleDisclosure title={uiI18n.t("characterExpression", {ns: "writingFormula"})} summary={profile.characterSummary}
                    entries={buildReadableRuleEntries("characterRules", profile.rules.characterRules)} />
                  <RuleDisclosure title={uiI18n.t("languageTexture", {ns: "writingFormula"})} summary={profile.languageSummary}
                    entries={buildReadableRuleEntries("languageRules", profile.rules.languageRules)} />
                  <RuleDisclosure title={uiI18n.t("pacing", {ns: "writingFormula"})} summary={profile.rhythmSummary}
                    entries={buildReadableRuleEntries("rhythmRules", profile.rules.rhythmRules)} />
                </div>
              </section>
              {profile.sourceContentPreview ? (
                <details className="group border-t border-border/60 pt-3">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    {uiI18n.t("sourceSampleExcerpt", {ns: "writingFormula"})}<ChevronDown aria-hidden="true" className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                  </summary>
                  <blockquote className="mt-3 whitespace-pre-wrap break-words rounded-lg bg-muted/30 p-4 text-sm leading-7 text-muted-foreground">{profile.sourceContentPreview}</blockquote>
                </details>
              ) : null}
            </div>

            <aside aria-label={uiI18n.t("presentation.styleInformationFor", {ns: "writingFormula", name: profile.name})} className="min-w-0 space-y-5 xl:border-l xl:border-border/60 xl:pl-6">
              <section className="space-y-3">
                <h3 className="text-sm font-semibold">{uiI18n.t("styleOverview", {ns: "writingFormula"})}</h3>
                <dl className="space-y-2">
                  <DetailStatRow label={uiI18n.t("lastUpdated", {ns: "writingFormula"})} value={profile.updatedAtLabel} />
                  <DetailStatRow label={uiI18n.t("linkedTargets", {ns: "writingFormula"})} value={uiI18n.t("presentation.targetCount", {ns: "writingFormula", count: profile.bindingCount, quantity: formatNumber(profile.bindingCount)})} />
                  <DetailStatRow label={uiI18n.t("recentNovel", {ns: "writingFormula"})} value={profile.recentNovelTitle || uiI18n.t("presentation.noLinkedNovel", {ns: "writingFormula"})} />
                  <DetailStatRow label={uiI18n.t("suitableGenres", {ns: "writingFormula"})} value={profile.applicableGenres.join(" / ") || uiI18n.t("presentation.notSpecified", {ns: "writingFormula"})} />
                </dl>
                <details className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded py-1 text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
                    {uiI18n.t("sourceAndExtractionDetails", {ns: "writingFormula"})}<ChevronDown aria-hidden="true" className="h-3.5 w-3.5 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
                  </summary>
                  <dl className="mt-2 space-y-2">
                    <DetailStatRow label={uiI18n.t("sourceLabel", {ns: "writingFormula"})} value={profile.sourceTypeLabel} />
                    <DetailStatRow label={uiI18n.t("enabledFeatures", {ns: "writingFormula"})} value={uiI18n.t("presentation.featureCount", {ns: "writingFormula", count: profile.extractedFeatureCount, quantity: formatNumber(profile.extractedFeatureCount)})} />
                    <DetailStatRow label={uiI18n.t("sourceFeaturesToReview", {ns: "writingFormula"})} value={uiI18n.t("presentation.featureCount", {ns: "writingFormula", count: profile.highRiskFeatureCount, quantity: formatNumber(profile.highRiskFeatureCount)})} />
                    <DetailStatRow label={uiI18n.t("appliedStrategy", {ns: "writingFormula"})} value={profile.selectedPresetLabel || uiI18n.t("presentation.notSelected", {ns: "writingFormula"})} />
                    <DetailStatRow label={uiI18n.t("availableStrategies", {ns: "writingFormula"})} value={profile.presetLabels.join(" / ") || uiI18n.t("presentation.none", {ns: "writingFormula"})} />
                  </dl>
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">{uiI18n.t("useExtractionDetailsToReviewReusableFeaturesCountsDo", {ns: "writingFormula"})}</p>
                </details>
              </section>
              <section className="space-y-3 border-t border-border/60 pt-4">
                <h3 className="text-sm font-semibold">{uiI18n.t("antiAiConstraints", {ns: "writingFormula"})}</h3>
                {profile.antiAiFocus.length > 0 ? (
                  <ul className="space-y-2 text-sm leading-6 text-muted-foreground">
                    {profile.antiAiFocus.map((line) => <li key={line} className="break-words">{line}</li>)}
                  </ul>
                ) : null}
                {profile.antiAiRuleNames.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {profile.antiAiRuleNames.map((ruleName) => <span key={ruleName} className="rounded bg-muted/60 px-2 py-1 text-xs text-muted-foreground">{ruleName}</span>)}
                  </div>
                ) : null}
                {profile.extractionAntiAiRecommendationCount > 0 ? (
                  <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="writingFormula" messageKey="suggestedAdditionalRulesReviewThemInTheStyleSettings" values={{extractionAntiAiRecommendationCount: (profile.extractionAntiAiRecommendationCount)}} /></p>
                ) : null}
                {!profile.antiAiFocus.length && !profile.antiAiRuleNames.length && !profile.extractionAntiAiRecommendationCount ? (
                  <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("noAntiAiConstraintsAreConfiguredChooseSuitableRules", {ns: "writingFormula"})}</p>
                ) : null}
              </section>
              <p className="border-t border-border/60 pt-4 text-xs leading-6 text-muted-foreground">{uiI18n.t("writeAShortSampleInApplyAndTestBefore", {ns: "writingFormula"})}</p>
            </aside>
          </div>
        ) : null}
      </article>
    );
  };

  const renderProfileSection = (title: string, profiles: LandingProfileItem[]) => (
    <section className="overflow-hidden rounded-xl bg-card text-card-foreground">
      <div className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6">
        <h2 className="text-base font-semibold">{title}</h2>
        <span className="text-xs tabular-nums text-muted-foreground"><UiText namespace="writingFormula" messageKey="styles" values={{length: (profiles.length)}} /></span>
      </div>
      <div className="divide-y divide-border/60">{profiles.map(renderProfileCard)}</div>
    </section>
  );

  return (
    <div className="space-y-5">
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold">{uiI18n.t("writingStyles", {ns: "writingFormula"})}</h2>
            <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("chooseAStyleToEditItApplyItOr", {ns: "writingFormula"})}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" onClick={props.onOpenPromptLab}>{uiI18n.t("proseLab", {ns: "writingFormula"})}</Button>
            <Button type="button" onClick={props.onOpenCreate}><Plus aria-hidden="true" className="h-4 w-4" />{uiI18n.t("createAWritingStyle", {ns: "writingFormula"})}</Button>
          </div>
        </div>
        <div className="relative max-w-xl">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
          <Input type="search" value={search} onChange={(event) => setSearch(event.target.value)}
            aria-label={uiI18n.t("searchStyleNamesDescriptionsOrTags", {ns: "writingFormula"})} placeholder={uiI18n.t("searchStyleNamesDescriptionsOrTags", {ns: "writingFormula"})} className="bg-background pl-9" />
        </div>
        <p className="border-b border-border/60 pb-4 text-xs leading-6 text-muted-foreground">{uiI18n.t("setTheDefaultStyleInTheNovelSBasic", {ns: "writingFormula"})}</p>
      </div>

      {props.loading ? <p role="status" className="py-8 text-sm text-muted-foreground">{uiI18n.t("loadingWritingStyles", {ns: "writingFormula"})}</p> : null}
      {props.error ? (
        <div role="alert" className="rounded-lg bg-destructive/10 p-4 text-sm">
          <p>{props.error}</p>
          <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={props.onRetry}>{uiI18n.t("reload", {ns: "writingFormula"})}</Button>
        </div>
      ) : null}
      {!props.loading && !props.error && props.profileItems.length === 0 ? (
        <div className="rounded-xl bg-card px-6 py-10">
          <h3 className="text-base font-semibold">{uiI18n.t("createYourFirstWritingStyle", {ns: "writingFormula"})}</h3>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{uiI18n.t("describeTheFeelYouLikeOrStartWithA", {ns: "writingFormula"})}</p>
          <Button type="button" className="mt-4" onClick={props.onOpenCreate}>{uiI18n.t("startCreating", {ns: "writingFormula"})}</Button>
        </div>
      ) : null}
      {!props.loading && !props.error && props.profileItems.length > 0 && visibleProfiles.length === 0 ? (
        <div className="py-10 text-center text-sm text-muted-foreground">
          <p>{uiI18n.t("noMatchingStylesFoundTryAnotherNameOrTag", {ns: "writingFormula"})}</p>
          <Button type="button" variant="ghost" size="sm" className="mt-2" onClick={() => setSearch("")}>{uiI18n.t("clearSearch", {ns: "writingFormula"})}</Button>
        </div>
      ) : null}
      {customProfiles.length > 0 ? renderProfileSection(uiI18n.t("presentation.myWritingStyles", {ns: "writingFormula"}), customProfiles) : null}
      {starterProfiles.length > 0 ? renderProfileSection(uiI18n.t("presentation.starterStylesReadyToUseOrEdit", {ns: "writingFormula"}), starterProfiles) : null}
    </div>
  );
}
