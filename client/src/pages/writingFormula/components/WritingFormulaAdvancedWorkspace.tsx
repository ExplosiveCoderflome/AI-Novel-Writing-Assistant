import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { AntiAiRule, StyleProfile, StyleProfileFeature } from "@ai-novel/shared/types/styleEngine";
import WritingFormulaEditorPanel from "./WritingFormulaEditorPanel";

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

interface WritingFormulaAdvancedWorkspaceProps {
  antiAiRules: AntiAiRule[];
  selectedProfile: StyleProfile | null;
  editor: WritingFormulaEditorState;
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

export default function WritingFormulaAdvancedWorkspace(props: WritingFormulaAdvancedWorkspaceProps) {
  useUiTranslation("writingFormula");
  return (
    <div className="mx-auto flex h-full min-h-0 max-w-[1120px] flex-col gap-4 overflow-y-auto xl:pr-1">
      <div className="rounded-lg bg-muted/30 px-4 py-3 text-sm leading-7 text-muted-foreground">
        {props.selectedProfile
          ? uiI18n.t("defineTheFeelGenerationRulesAndExpressionBoundariesFor", {ns: "writingFormula", name: uiTextValue((props.selectedProfile.name), "template")})
          : uiI18n.t("chooseAWritingStyleFromTheListOrCreate", {ns: "writingFormula"})}
      </div>

      <WritingFormulaEditorPanel
        selectedProfile={props.selectedProfile}
        editor={props.editor}
        antiAiRules={props.antiAiRules}
        savePending={props.savePending}
        deletePending={props.deletePending}
        reextractPending={props.reextractPending}
        onEditorChange={props.onEditorChange}
        onToggleExtractedFeature={props.onToggleExtractedFeature}
        onReextractFeatures={props.onReextractFeatures}
        onToggleAntiAiRule={props.onToggleAntiAiRule}
        onSave={props.onSave}
        onDelete={props.onDelete}
      />
    </div>
  );
}
