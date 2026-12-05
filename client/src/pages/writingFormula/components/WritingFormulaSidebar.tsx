import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import type { AntiAiRule, StyleProfile, StyleTemplate } from "@ai-novel/shared/types/styleEngine";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getStyleProfileOriginLabel, isStarterStyleProfile } from "../writingFormulaV2.shared";
import WritingFormulaRulesPanel from "./WritingFormulaRulesPanel";

export interface WritingFormulaCreateFormState {
  manualName: string;
  briefName: string;
  briefCategory: string;
  briefPrompt: string;
  extractName: string;
  extractCategory: string;
  extractSourceText: string;
}

interface WritingFormulaSidebarProps {
  createForm: WritingFormulaCreateFormState;
  onCreateFormChange: (patch: Partial<WritingFormulaCreateFormState>) => void;
  onCreateManual: () => void;
  onCreateFromBrief: () => void;
  onExtractFromText: () => void;
  onCreateFromTemplate: (templateId: string) => void;
  createManualPending: boolean;
  createFromBriefPending: boolean;
  extractFromTextPending: boolean;
  createFromTemplatePending: boolean;
  templates: StyleTemplate[];
  antiAiRules: AntiAiRule[];
  profiles: StyleProfile[];
  selectedProfileId: string;
  onSelectProfile: (profileId: string) => void;
  onToggleRule: (rule: AntiAiRule, enabled: boolean) => void;
}

export default function WritingFormulaSidebar(props: WritingFormulaSidebarProps) {
  useUiTranslation("writingFormula");
  const {
    createForm,
    onCreateFormChange,
    onCreateManual,
    onCreateFromBrief,
    onExtractFromText,
    onCreateFromTemplate,
    createManualPending,
    createFromBriefPending,
    extractFromTextPending,
    createFromTemplatePending,
    templates,
    antiAiRules,
    profiles,
    selectedProfileId,
    onSelectProfile,
    onToggleRule,
  } = props;
  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [activeCreateTab, setActiveCreateTab] = useState("quick_start");

  const { starterProfiles, customProfiles } = useMemo(() => {
    const starters = profiles.filter((profile) => isStarterStyleProfile(profile));
    const custom = profiles.filter((profile) => !isStarterStyleProfile(profile));
    return {
      starterProfiles: starters,
      customProfiles: custom,
    };
  }, [profiles]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto xl:pr-1">
      <Card>
        <CardHeader>
          <CardTitle>{uiI18n.t("chooseAStyleToRefine", {ns: "writingFormula"})}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="text-sm leading-6 text-muted-foreground">{uiI18n.t("startWithAPresetCloseToYourIntendedFeel", {ns: "writingFormula"})}</div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border bg-muted/20 p-3">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("editableWritingStyles", {ns: "writingFormula"})}</div>
              <div className="mt-1 text-2xl font-semibold text-foreground">{profiles.length}</div>
              <div className="mt-1 text-xs text-muted-foreground"><UiText namespace="writingFormula" messageKey="starterStylesIncludedUseTheirIdeasAsAStarting" values={{length: (starterProfiles.length)}} /></div>
            </div>
            <div className="rounded-lg border bg-muted/20 p-3">
              <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("builtInTemplates", {ns: "writingFormula"})}</div>
              <div className="mt-1 text-2xl font-semibold text-foreground">{templates.length}</div>
              <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("createAStyleQuicklyFromAReadyMadeStarting", {ns: "writingFormula"})}</div>
            </div>
          </div>
          <Button className="w-full" onClick={() => setCreateDialogOpen(true)}>{uiI18n.t("createOrImportAStyle", {ns: "writingFormula"})}</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{uiI18n.t("switchSelectedStyle", {ns: "writingFormula"})}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="text-xs leading-6 text-muted-foreground">{uiI18n.t("chooseWhichStyleToEditInThisDialogView", {ns: "writingFormula"})}</div>

          {customProfiles.length > 0 ? (
            <div className="space-y-2">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{uiI18n.t("yourWritingStyles", {ns: "writingFormula"})}</div>
              {customProfiles.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                    profile.id === selectedProfileId ? "border-primary bg-primary/5" : "hover:border-primary/40"
                  }`}
                  onClick={() => onSelectProfile(profile.id)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">{profile.name}</div>
                    </div>
                    <Badge variant="secondary" className="shrink-0">
                      {getStyleProfileOriginLabel(profile)}
                    </Badge>
                  </div>
                </button>
              ))}
            </div>
          ) : null}

          {starterProfiles.length > 0 ? (
            <div className="space-y-2">
              <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{uiI18n.t("starterWritingStyles", {ns: "writingFormula"})}</div>
              {starterProfiles.map((profile) => (
                <button
                  key={profile.id}
                  type="button"
                  className={`w-full rounded-lg border px-3 py-2 text-left transition ${
                    profile.id === selectedProfileId ? "border-primary bg-primary/5" : "hover:border-primary/40"
                  }`}
                  onClick={() => onSelectProfile(profile.id)}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-foreground">{profile.name}</div>
                    </div>
                    <Badge variant="outline" className="shrink-0">{uiI18n.t("preset", {ns: "writingFormula"})}</Badge>
                  </div>
                </button>
              ))}
            </div>
          ) : null}

          {profiles.length === 0 ? (
            <div className="rounded-md border border-dashed p-4 text-sm text-muted-foreground">{uiI18n.t("chooseCreateOrImportAStyleAboveToGet", {ns: "writingFormula"})}</div>
          ) : null}
        </CardContent>
      </Card>

      <WritingFormulaRulesPanel antiAiRules={antiAiRules} onToggleRule={onToggleRule} />

      <Dialog open={createDialogOpen} onOpenChange={setCreateDialogOpen}>
        <DialogContent className="max-w-5xl">
          <DialogHeader>
            <DialogTitle>{uiI18n.t("createOrImportAStyle", {ns: "writingFormula"})}</DialogTitle>
            <DialogDescription>{uiI18n.t("startWithQuickStartOrDescribeAnIdeaUnder", {ns: "writingFormula"})}</DialogDescription>
          </DialogHeader>

          <Tabs value={activeCreateTab} onValueChange={setActiveCreateTab} className="space-y-4">
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="quick_start">{uiI18n.t("quickStart", {ns: "writingFormula"})}</TabsTrigger>
              <TabsTrigger value="blank">{uiI18n.t("blankAi", {ns: "writingFormula"})}</TabsTrigger>
              <TabsTrigger value="extract">{uiI18n.t("extractFromText", {ns: "writingFormula"})}</TabsTrigger>
            </TabsList>

            <TabsContent value="quick_start" className="space-y-4">
              <div className="rounded-lg border bg-muted/20 p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("editAStarterStyleOnTheLeftOrCreate", {ns: "writingFormula"})}</div>
              <div className="grid max-h-[58vh] gap-3 overflow-y-auto pr-1 md:grid-cols-2">
                {templates.map((template) => (
                  <div key={template.id} className="rounded-lg border p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-base font-semibold text-foreground">{template.name}</div>
                        <div className="mt-1 text-xs text-muted-foreground">{template.category}</div>
                      </div>
                      <Badge variant="outline">{uiI18n.t("template", {ns: "writingFormula"})}</Badge>
                    </div>
                    <div className="mt-3 text-sm leading-6 text-muted-foreground">{template.description}</div>
                    {template.tags.length > 0 ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {template.tags.slice(0, 4).map((tag) => (
                          <Badge key={`${template.id}-${tag}`} variant="secondary">{tag}</Badge>
                        ))}
                      </div>
                    ) : null}
                    {template.applicableGenres.length > 0 ? (
                      <div className="mt-3 text-xs text-muted-foreground"><UiText namespace="writingFormula" messageKey="suitableFor" values={{value1: (template.applicableGenres.join(" / "))}} /></div>
                    ) : null}
                    <Button
                      size="sm"
                      className="mt-4 w-full"
                      onClick={() => onCreateFromTemplate(template.id)}
                      disabled={createFromTemplatePending}
                    >
                      {createFromTemplatePending ? uiI18n.t("creatingCharacter", {ns: "writingFormula"}) : uiI18n.t("createQuicklyFromThisStyle", {ns: "writingFormula"})}
                    </Button>
                  </div>
                ))}
              </div>
            </TabsContent>

            <TabsContent value="blank" className="space-y-4">
              <div className="rounded-lg border bg-muted/20 p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("startBlankToDefineYourOwnRulesOrDescribe", {ns: "writingFormula"})}</div>
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-lg border p-4">
                  <div className="mb-3">
                    <div className="text-sm font-medium text-foreground">{uiI18n.t("createABlankStyleManually", {ns: "writingFormula"})}</div>
                    <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("createAnEmptyStyleAndAddYourOwnRules", {ns: "writingFormula"})}</div>
                  </div>
                  <div className="space-y-3">
                    <input
                      className="w-full rounded-md border p-2 text-sm"
                      placeholder={uiI18n.t("eGMyUrbanRelationshipFictionStyle", {ns: "writingFormula"})}
                      value={createForm.manualName}
                      onChange={(event) => onCreateFormChange({ manualName: event.target.value })}
                    />
                    <Button
                      className="w-full"
                      onClick={onCreateManual}
                      disabled={!createForm.manualName.trim() || createManualPending}
                    >
                      {createManualPending ? uiI18n.t("creatingCharacter", {ns: "writingFormula"}) : uiI18n.t("createBlankStyle", {ns: "writingFormula"})}
                    </Button>
                  </div>
                </div>

                <div className="rounded-lg border p-4">
                  <div className="mb-3">
                    <div className="text-sm font-medium text-foreground">{uiI18n.t("buildAStyleWithAi", {ns: "writingFormula"})}</div>
                    <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("describeTheReadingExperienceToneOrReferenceYouWant", {ns: "writingFormula"})}</div>
                  </div>
                  <div className="space-y-3">
                    <input
                      className="w-full rounded-md border p-2 text-sm"
                      placeholder={uiI18n.t("styleNameOptionalAiCanSuggestOne", {ns: "writingFormula"})}
                      value={createForm.briefName}
                      onChange={(event) => onCreateFormChange({ briefName: event.target.value })}
                    />
                    <input
                      className="w-full rounded-md border p-2 text-sm"
                      placeholder={uiI18n.t("categoryOptional", {ns: "writingFormula"})}
                      value={createForm.briefCategory}
                      onChange={(event) => onCreateFormChange({ briefCategory: event.target.value })}
                    />
                    <textarea
                      className="min-h-[180px] w-full rounded-md border p-2 text-sm"
                      placeholder={uiI18n.t("eGRestrainedAndThoughtProvokingProseSharpDialogue", {ns: "writingFormula"})}
                      value={createForm.briefPrompt}
                      onChange={(event) => onCreateFormChange({ briefPrompt: event.target.value })}
                    />
                    <Button
                      className="w-full"
                      onClick={onCreateFromBrief}
                      disabled={!createForm.briefPrompt.trim() || createFromBriefPending}
                    >
                      {createFromBriefPending ? uiI18n.t("generatingWithAi", {ns: "writingFormula"}) : uiI18n.t("generateAStyleWithAi", {ns: "writingFormula"})}
                    </Button>
                  </div>
                </div>
              </div>
            </TabsContent>

            <TabsContent value="extract" className="space-y-4">
              <div className="rounded-lg border bg-muted/20 p-4 text-sm leading-6 text-muted-foreground">{uiI18n.t("extractFeaturesFromReferenceProseBeforeEditingIfYou", {ns: "writingFormula"})}</div>
              <div className="rounded-lg border p-4">
                <div className="space-y-3">
                  <input
                    className="w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("styleName", {ns: "writingFormula"})}
                    value={createForm.extractName}
                    onChange={(event) => onCreateFormChange({ extractName: event.target.value })}
                  />
                  <input
                    className="w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("categoryOptional", {ns: "writingFormula"})}
                    value={createForm.extractCategory}
                    onChange={(event) => onCreateFormChange({ extractCategory: event.target.value })}
                  />
                  <textarea
                    className="min-h-[220px] w-full rounded-md border p-2 text-sm"
                    placeholder={uiI18n.t("pasteReferenceProse", {ns: "writingFormula"})}
                    value={createForm.extractSourceText}
                    onChange={(event) => onCreateFormChange({ extractSourceText: event.target.value })}
                  />
                  <Button
                    className="w-full"
                    onClick={onExtractFromText}
                    disabled={!createForm.extractName.trim() || !createForm.extractSourceText.trim() || extractFromTextPending}
                  >
                    {extractFromTextPending ? uiI18n.t("extracting", {ns: "writingFormula"}) : uiI18n.t("extractFeaturesAndCreateWithAi", {ns: "writingFormula"})}
                  </Button>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </DialogContent>
      </Dialog>
    </div>
  );
}
