import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  STYLE_ENGINE_COMPATIBILITY_FIELDS,
  type AntiAiRule,
  type StyleExtractionPreset,
  type StyleProfile,
  type StyleProfileFeature,
  type StyleRulePatch,
} from "@ai-novel/shared/types/styleEngine";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { buildReadableRuleEntries, type RuleSection } from "../writingFormulaRulePresentation";
import { parseJsonInput } from "../writingFormula.utils";
import { isStarterStyleProfile } from "../writingFormulaV2.shared";

interface WritingFormulaEditorState {
  name: string;
  description: string;
  category: string;
  tags: string;
  applicableGenres: string;
  sourceContent: string;
  extractedFeatures: StyleProfileFeature[];
  analysisMarkdown: string;
  narrativeRules: string;
  characterRules: string;
  languageRules: string;
  rhythmRules: string;
  antiAiRuleIds: string[];
}

interface WritingFormulaEditorPanelProps {
  selectedProfile: StyleProfile | null;
  editor: WritingFormulaEditorState;
  antiAiRules: AntiAiRule[];
  savePending: boolean;
  deletePending: boolean;
  reextractPending: boolean;
  onEditorChange: (patch: Partial<WritingFormulaEditorState>) => void;
  onToggleExtractedFeature: (featureId: string, checked: boolean) => void;
  onReextractFeatures: () => void;
  onToggleAntiAiRule: (ruleId: string, checked: boolean) => void;
  onSave: () => void;
  onDelete: () => void;
}

function FieldBlock(props: {
  label: string;
  hint: string;
  children: ReactNode;
}) {
  useUiTranslation("writingFormula");
  return (
    <label className="space-y-2">
      <div className="space-y-1">
        <div className="text-sm font-medium text-slate-900">{props.label}</div>
        <div className="text-xs leading-6 text-slate-500">{props.hint}</div>
      </div>
      {props.children}
    </label>
  );
}

const FEATURE_DECISION_META: Record<NonNullable<StyleProfileFeature["selectedDecision"]>, { label: string; className: string }> = {
  keep: {
    get label(){return uiI18n.t("presentation.keep", {ns: "writingFormula"});},
    className: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
  weaken: {
    get label(){return uiI18n.t("presentation.soften", {ns: "writingFormula"});},
    className: "border-amber-200 bg-amber-50 text-amber-700",
  },
  remove: {
    get label(){return uiI18n.t("presentation.remove", {ns: "writingFormula"});},
    className: "border-rose-200 bg-rose-50 text-rose-700",
  },
};

const RULE_PATCH_SECTION_LABELS: Record<keyof StyleRulePatch, string> = {
  get narrativeRules(){return uiI18n.t("presentation.plotProgression", {ns: "writingFormula"});},
  get characterRules(){return uiI18n.t("presentation.characterExpression", {ns: "writingFormula"});},
  get languageRules(){return uiI18n.t("presentation.languageTexture", {ns: "writingFormula"});},
  get rhythmRules(){return uiI18n.t("presentation.pacingAndDensity", {ns: "writingFormula"});},
};

function formatScorePercent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

function countPresetDecisions(
  preset: StyleExtractionPreset,
): Record<NonNullable<StyleProfileFeature["selectedDecision"]>, number> {
  return preset.decisions.reduce<Record<NonNullable<StyleProfileFeature["selectedDecision"]>, number>>((result, item) => {
    result[item.decision] += 1;
    return result;
  }, {
    keep: 0,
    weaken: 0,
    remove: 0,
  });
}

function listRulePatchSections(patch: StyleRulePatch | undefined): string[] {
  if (!patch) {
    return [];
  }

  return (Object.entries(RULE_PATCH_SECTION_LABELS) as Array<[keyof StyleRulePatch, string]>)
    .filter(([key]) => {
      const section = patch[key];
      return Boolean(section && typeof section === "object" && !Array.isArray(section) && Object.keys(section).length > 0);
    })
    .map(([, label]) => label);
}

function RuleFieldCard(props: {
  title: string;
  hint: string;
  section: RuleSection;
  value: string;
  onChange: (value: string) => void;
}) {
  useUiTranslation("writingFormula");
  let parseError = false;
  let parsedRules: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(props.value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      parsedRules = parsed as Record<string, unknown>;
    } else {
      parseError = true;
    }
  } catch {
    parsedRules = parseJsonInput(props.value);
    parseError = props.value.trim() !== "" && Object.keys(parsedRules).length === 0 && props.value.trim() !== "{}";
  }

  const entries = buildReadableRuleEntries(props.section, parsedRules);

  return (
    <div className="space-y-2 rounded-2xl border bg-slate-50/70 p-4">
      <div className="space-y-1">
        <div className="text-sm font-medium text-slate-900">{props.title}</div>
        <div className="text-xs leading-6 text-slate-500">{props.hint}</div>
      </div>

      {entries.length > 0 ? (
        <div className="grid gap-2">
          {entries.map((entry) => (
            <div key={`${props.section}-${entry.key}`} className="rounded-xl border bg-white px-3 py-3">
              <div className="text-xs font-medium uppercase tracking-[0.16em] text-slate-500">{entry.label}</div>
              <div className="mt-1 text-sm leading-6 text-slate-700">{entry.value}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="rounded-xl border border-dashed bg-white px-3 py-3 text-sm leading-6 text-slate-500">{uiI18n.t("thisRuleBlockHasNoReadableFieldsUseThe", {ns: "writingFormula"})}</div>
      )}

      <details className="rounded-xl border bg-white">
        <summary className="cursor-pointer list-none px-3 py-3 text-sm font-medium text-slate-700">{uiI18n.t("viewOrEditAdvancedJson", {ns: "writingFormula"})}</summary>
        <div className="space-y-3 border-t px-3 py-3">
          <div className="text-xs leading-6 text-slate-500">{uiI18n.t("useRawJsonToAdjustOlderStylesOrFine", {ns: "writingFormula"})}</div>
          {parseError ? (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900">{uiI18n.t("thisJsonStructureIsNotRecognizedItMayBe", {ns: "writingFormula"})}</div>
          ) : null}
          <textarea
            className="min-h-[190px] w-full rounded-xl border bg-slate-50 p-3 font-mono text-xs"
            value={props.value}
            onChange={(event) => props.onChange(event.target.value)}
          />
        </div>
      </details>
    </div>
  );
}

export default function WritingFormulaEditorPanel(props: WritingFormulaEditorPanelProps) {
  useUiTranslation("writingFormula");
  const {
    selectedProfile,
    editor,
    antiAiRules,
    savePending,
    deletePending,
    reextractPending,
    onEditorChange,
    onToggleExtractedFeature,
    onReextractFeatures,
    onToggleAntiAiRule,
    onSave,
    onDelete,
  } = props;
  const compatibilityFields = STYLE_ENGINE_COMPATIBILITY_FIELDS.narrativeRules.join(" / ");
  const extractionPresets = selectedProfile?.extractionPresets ?? [];
  const selectedPresetKey = selectedProfile?.selectedExtractionPresetKey ?? null;
  const antiAiRuleByKey = new Map(antiAiRules.map((rule) => [rule.key, rule]));

  return (
    <Card data-writing-formula-editor-panel tabIndex={-1}>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <CardTitle>{uiI18n.t("editSelectedStyle", {ns: "writingFormula"})}</CardTitle>
          {selectedProfile ? (
            <Button size="sm" variant="destructive" onClick={onDelete} disabled={deletePending}>{uiI18n.t("delete", {ns: "writingFormula"})}</Button>
          ) : null}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {!selectedProfile ? (
          <div className="text-sm text-muted-foreground">{uiI18n.t("chooseAWritingStyleFromTheListBeforeOpening", {ns: "writingFormula"})}</div>
        ) : (
          <>
            {isStarterStyleProfile(selectedProfile) ? (
              <div className="rounded-2xl border bg-muted/20 px-4 py-3 text-sm leading-7 text-muted-foreground">{uiI18n.t("thisIsAStarterStyleEditItDirectlyTo", {ns: "writingFormula"})}</div>
            ) : null}

            <div className="rounded-2xl border bg-slate-50/70 px-4 py-4 text-sm leading-7 text-slate-700">{uiI18n.t("startWithTheStyleNameDescriptionGenresAndAnti", {ns: "writingFormula"})}</div>

            <div className="space-y-4 rounded-2xl border p-4">
              <div className="space-y-1">
                <div className="text-base font-semibold text-slate-950">{uiI18n.t("styleIdentity", {ns: "writingFormula"})}</div>
                <div className="text-sm leading-6 text-slate-500">{uiI18n.t("describeTheIntendedFeelTheseDetailsAppearFirstWhen", {ns: "writingFormula"})}</div>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <FieldBlock label={uiI18n.t("styleName", {ns: "writingFormula"})} hint={uiI18n.t("presentation.useANameThatIdentifiesTheStyleSGenre", {ns: "writingFormula"})}>
                  <input
                    data-writing-formula-primary-input
                    className="w-full rounded-md border p-2 text-sm"
                    value={editor.name}
                    onChange={(event) => onEditorChange({ name: event.target.value })}
                  />
                </FieldBlock>
                <FieldBlock label={uiI18n.t("category", {ns: "writingFormula"})} hint={uiI18n.t("presentation.organizeStylesByCategorySuchAsUrbanFantasyRomance", {ns: "writingFormula"})}>
                  <input
                    className="w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("eGUrbanAction", {ns: "writingFormula"})}
                    value={editor.category}
                    onChange={(event) => onEditorChange({ category: event.target.value })}
                  />
                </FieldBlock>
              </div>

              <FieldBlock
                label={uiI18n.t("oneLineDescription", {ns: "writingFormula"})}
                hint={uiI18n.t("presentation.describeTheIntendedReadingExperienceMomentumOrCharacterVoice", {ns: "writingFormula"})}
              >
                <textarea
                  className="min-h-[96px] w-full rounded-md border p-2 text-sm"
                  placeholder={uiI18n.t("eGFrequentConflictFastProgressionDirectDialogueAnd", {ns: "writingFormula"})}
                  value={editor.description}
                  onChange={(event) => onEditorChange({ description: event.target.value })}
                />
              </FieldBlock>

              <div className="grid gap-4 md:grid-cols-2">
                <FieldBlock label={uiI18n.t("tags", {ns: "writingFormula"})} hint={uiI18n.t("presentation.addShortSearchTagsSeparatedByCommas", {ns: "writingFormula"})}>
                  <input
                    className="w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("eGPowerFantasyFastPaceIntenseConflict", {ns: "writingFormula"})}
                    value={editor.tags}
                    onChange={(event) => onEditorChange({ tags: event.target.value })}
                  />
                </FieldBlock>
                <FieldBlock label={uiI18n.t("suitableGenres", {ns: "writingFormula"})} hint={uiI18n.t("presentation.listSuitableGenresOrSceneTypesSeparatedByCommas", {ns: "writingFormula"})}>
                  <input
                    className="w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("eGUrbanActionProgression", {ns: "writingFormula"})}
                    value={editor.applicableGenres}
                    onChange={(event) => onEditorChange({ applicableGenres: event.target.value })}
                  />
                </FieldBlock>
              </div>
            </div>

            {selectedProfile.sourceType === "from_text"
            || selectedProfile.sourceType === "from_knowledge_document"
            || editor.sourceContent.trim() ? (
              <div className="space-y-4 rounded-2xl border p-4">
                <div className="space-y-1">
                  <div className="text-base font-semibold text-slate-950">{uiI18n.t("sourceEvidenceAndExtractedFeatures", {ns: "writingFormula"})}</div>
                  <div className="text-sm leading-6 text-slate-500">{uiI18n.t("reviewTheSourceEvidenceBehindThisStyleFeatureDescriptions", {ns: "writingFormula"})}</div>
                </div>

                <FieldBlock
                  label={uiI18n.t("sourceSample", {ns: "writingFormula"})}
                  hint={uiI18n.t("presentation.keepTheSourceTextUsedForExtractionCompleteSamples", {ns: "writingFormula"})}
                >
                  <textarea
                    className="min-h-[160px] w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("sourceSampleUsedToExtractThisStyle", {ns: "writingFormula"})}
                    value={editor.sourceContent}
                    onChange={(event) => onEditorChange({ sourceContent: event.target.value })}
                  />
                </FieldBlock>

                <div className="rounded-2xl border p-3">
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-slate-900">{uiI18n.t("enabledExtractedFeatures", {ns: "writingFormula"})}</div>
                      <div className="text-xs leading-6 text-slate-500"><UiText namespace="writingFormula" messageKey="selectTheExtractedFeaturesToRetainInThisStyle" values={{value1: (editor.extractedFeatures.length > 0 ? (" " + uiI18n.t("features", {ns: "writingFormula", length: uiTextValue((editor.extractedFeatures.length), "template")})) : "")}} /></div>
                    </div>
                    {editor.sourceContent.trim() ? (
                      <Button size="sm" variant="outline" onClick={onReextractFeatures} disabled={reextractPending}>
                        {reextractPending ? uiI18n.t("reExtracting", {ns: "writingFormula"}) : uiI18n.t("reExtractFeatures", {ns: "writingFormula"})}
                      </Button>
                    ) : null}
                  </div>

                  {editor.extractedFeatures.length > 0 ? (
                    <div className="space-y-3">
                      <div className="grid gap-2 md:grid-cols-2">
                      {editor.extractedFeatures.map((feature) => (
                        <label key={feature.id} className="flex items-start gap-2 rounded-md border p-3 text-sm">
                          <input
                            type="checkbox"
                            checked={feature.enabled}
                            onChange={(event) => onToggleExtractedFeature(feature.id, event.target.checked)}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="font-medium">{feature.label}</span>
                              <span className="text-xs text-muted-foreground">[{feature.group}]</span>
                              {feature.selectedDecision ? (
                                <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${FEATURE_DECISION_META[feature.selectedDecision].className}`}>
                                  {FEATURE_DECISION_META[feature.selectedDecision].label}
                                </span>
                              ) : null}
                            </span>
                            <span className="mt-1 block text-xs leading-6 text-muted-foreground">{feature.description}</span>
                            <span className="mt-1 block text-xs leading-6 text-muted-foreground"><UiText namespace="writingFormula" messageKey="evidenceLabel" values={{evidence: (feature.evidence)}} /></span>
                            <span className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                              <span className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600"><UiText namespace="writingFormula" messageKey="importance" values={{value1: (formatScorePercent(feature.importance))}} /></span>
                              <span className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600"><UiText namespace="writingFormula" messageKey="imitationValue" values={{value1: (formatScorePercent(feature.imitationValue))}} /></span>
                              <span className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600"><UiText namespace="writingFormula" messageKey="transferability" values={{value1: (formatScorePercent(feature.transferability))}} /></span>
                              <span className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600"><UiText namespace="writingFormula" messageKey="styleFingerprintRisk" values={{value1: (formatScorePercent(feature.fingerprintRisk))}} /></span>
                            </span>
                            <span className="mt-2 flex flex-wrap gap-2">
                              {listRulePatchSections(feature.keepRulePatch).length > 0 ? (
                                listRulePatchSections(feature.keepRulePatch).map((label) => (
                                  <span key={`${feature.id}-${label}`} className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600"><UiText namespace="writingFormula" messageKey="rules" values={{label: (label)}} /></span>
                                ))
                              ) : (
                                <span className="rounded-full border border-dashed border-slate-200 px-2 py-0.5 text-[11px] text-slate-500">{uiI18n.t("summaryLevelRulesOnly", {ns: "writingFormula"})}</span>
                              )}
                            </span>
                          </span>
                        </label>
                      ))}
                      </div>

                      {extractionPresets.length > 0 ? (
                        <div className="rounded-2xl border bg-slate-50/70 p-3">
                          <div className="space-y-1">
                            <div className="text-sm font-medium text-slate-900">{uiI18n.t("suggestedRetentionStrategies", {ns: "writingFormula"})}</div>
                            <div className="text-xs leading-6 text-slate-500">{uiI18n.t("compareTheThreeSuggestedRetentionStrategiesTheStrategySaved", {ns: "writingFormula"})}</div>
                          </div>
                          <div className="mt-3 grid gap-3 lg:grid-cols-3">
                            {extractionPresets.map((preset) => {
                              const counts = countPresetDecisions(preset);
                              const isSelected = preset.key === selectedPresetKey;
                              return (
                                <div
                                  key={preset.key}
                                  className={`rounded-xl border bg-white p-3 ${isSelected ? "border-primary ring-1 ring-primary/20" : ""}`}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="text-sm font-medium text-slate-900">{preset.label}</div>
                                    {isSelected ? (
                                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">{uiI18n.t("applied", {ns: "writingFormula"})}</span>
                                    ) : null}
                                  </div>
                                  <div className="mt-1 text-xs leading-6 text-slate-500">{preset.summary}</div>
                                  <div className="mt-3 flex flex-wrap gap-2">
                                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700"><UiText namespace="writingFormula" messageKey="keep" values={{keep: (counts.keep)}} /></span>
                                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-700"><UiText namespace="writingFormula" messageKey="soften" values={{weaken: (counts.weaken)}} /></span>
                                    <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] text-rose-700"><UiText namespace="writingFormula" messageKey="remove" values={{remove: (counts.remove)}} /></span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}

                      {selectedProfile.extractionAntiAiRuleKeys.length > 0 ? (
                        <div className="rounded-2xl border bg-slate-50/70 p-3">
                          <div className="space-y-1">
                            <div className="text-sm font-medium text-slate-900">{uiI18n.t("suggestedAntiAiRules", {ns: "writingFormula"})}</div>
                            <div className="text-xs leading-6 text-slate-500">{uiI18n.t("reviewRulesRecommendedDuringExtractionLinkedRulesAreMarked", {ns: "writingFormula"})}</div>
                          </div>
                          <div className="mt-3 flex flex-wrap gap-2">
                            {selectedProfile.extractionAntiAiRuleKeys.map((ruleKey) => {
                              const matchedRule = antiAiRuleByKey.get(ruleKey);
                              const isBound = Boolean(matchedRule && editor.antiAiRuleIds.includes(matchedRule.id));
                              return (
                                <span
                                  key={ruleKey}
                                  className={`rounded-full border px-2 py-1 text-xs ${
                                    isBound
                                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                      : "border-slate-200 bg-white text-slate-600"
                                  }`}
                                >
                                  {matchedRule?.name ?? ruleKey}
                                  {isBound ? (" " + uiI18n.t("linked", {ns: "writingFormula"})) : matchedRule ? (" " + uiI18n.t("suggestedNotLinked", {ns: "writingFormula"})) : (" " + uiI18n.t("originalSuggestion", {ns: "writingFormula"}))}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{uiI18n.t("thisStyleHasNoSelectableFeaturesChooseReExtract", {ns: "writingFormula"})}</div>
                  )}
                </div>
              </div>
            ) : null}

            <div className="space-y-4 rounded-2xl border p-4">
              <div className="space-y-1">
                <div className="text-base font-semibold text-slate-950">{uiI18n.t("analysisNotes", {ns: "writingFormula"})}</div>
                <div className="text-sm leading-6 text-slate-500">{uiI18n.t("addNotesForYourselfAndTheSystemSuchAs", {ns: "writingFormula"})}</div>
              </div>
              <textarea
                className="min-h-[110px] w-full rounded-md border p-2 text-sm"
                placeholder={uiI18n.t("eGPreserveStrongProgressionAndDirectDialogueWith", {ns: "writingFormula"})}
                value={editor.analysisMarkdown}
                onChange={(event) => onEditorChange({ analysisMarkdown: event.target.value })}
              />
            </div>

            <div className="space-y-4 rounded-2xl border p-4">
              <div className="space-y-1">
                <div className="text-base font-semibold text-slate-950">{uiI18n.t("advancedRuleBlocks", {ns: "writingFormula"})}</div>
                <div className="text-sm leading-6 text-slate-500">{uiI18n.t("theseFourBlocksControlHowTheStyleIsApplied", {ns: "writingFormula"})}</div>
              </div>

              <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-6 text-amber-900"><UiText namespace="writingFormula" messageKey="compatibilityFieldsSupportOlderStylesAndExperimentalSettingsUse" values={{compatibilityFields: (compatibilityFields)}} /></div>

              <div className="grid gap-4 md:grid-cols-2">
                <RuleFieldCard
                  title={uiI18n.t("plotProgressionRules", {ns: "writingFormula"})}
                  hint={uiI18n.t("presentation.controlPlotProgressionSceneEndingsViewpointsAndRecurringHooks", {ns: "writingFormula"})}
                  section="narrativeRules"
                  value={editor.narrativeRules}
                  onChange={(value) => onEditorChange({ narrativeRules: value })}
                />
                <RuleFieldCard
                  title={uiI18n.t("characterExpressionRules", {ns: "writingFormula"})}
                  hint={uiI18n.t("presentation.controlDialogueEmotionalExpressionReflectionAndTheImportanceOf", {ns: "writingFormula"})}
                  section="characterRules"
                  value={editor.characterRules}
                  onChange={(value) => onEditorChange({ characterRules: value })}
                />
                <RuleFieldCard
                  title={uiI18n.t("languageTextureRules", {ns: "writingFormula"})}
                  hint={uiI18n.t("presentation.controlRoughnessConversationalToneSentenceVariationAndSentenceFragments", {ns: "writingFormula"})}
                  section="languageRules"
                  value={editor.languageRules}
                  onChange={(value) => onEditorChange({ languageRules: value })}
                />
                <RuleFieldCard
                  title={uiI18n.t("pacingAndDensityRules", {ns: "writingFormula"})}
                  hint={uiI18n.t("presentation.controlPacingParagraphDensityAndTheBalanceOfAction", {ns: "writingFormula"})}
                  section="rhythmRules"
                  value={editor.rhythmRules}
                  onChange={(value) => onEditorChange({ rhythmRules: value })}
                />
              </div>
            </div>

            <div className="space-y-4 rounded-2xl border p-4">
              <div className="space-y-1">
                <div className="text-base font-semibold text-slate-950">{uiI18n.t("linkAntiAiRules", {ns: "writingFormula"})}</div>
                <div className="text-sm leading-6 text-slate-500">{uiI18n.t("chooseTheIssuesToPrioritizeWhenAnalyzingAndRevising", {ns: "writingFormula"})}</div>
              </div>
              <div className="grid gap-2 md:grid-cols-2">
                {antiAiRules.map((rule) => (
                  <label key={rule.id} className="flex items-start gap-2 rounded-md border p-3 text-sm">
                    <input
                      type="checkbox"
                      checked={editor.antiAiRuleIds.includes(rule.id)}
                      onChange={(event) => onToggleAntiAiRule(rule.id, event.target.checked)}
                    />
                    <span>
                      <span className="font-medium">{rule.name}</span>
                      <span className="mt-1 block text-xs leading-6 text-muted-foreground">{rule.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-slate-50/70 px-4 py-3">
              <div className="text-sm leading-6 text-slate-600">{uiI18n.t("saveToUseTheseSettingsInTheStyleDetails", {ns: "writingFormula"})}</div>
              <Button onClick={onSave} disabled={savePending || !editor.name.trim()}>{uiI18n.t("saveSelectedStyle", {ns: "writingFormula"})}</Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
