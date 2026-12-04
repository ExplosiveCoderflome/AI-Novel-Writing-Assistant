import {i18n as uiI18n} from "@/i18n";
import type { NovelWorkspaceTab } from "../novelWorkspaceNavigation";
import type { NovelEditViewProps } from "../components/NovelEditView.types";

export interface MobileSaveState {
  visible: boolean;
  label: string;
  savingLabel: string;
  isSaving: boolean;
  onSave: () => void;
}

export function getMobileNovelWorkspaceStatusText(input: {
  activeLabel: string;
  workflowLabel: string;
}): string {
  if (input.activeLabel === input.workflowLabel) {
    return uiI18n.t("currentWorkspaceStep", {ns: "mobile", label: input.activeLabel});
  }

  return uiI18n.t("currentAndRecommendedSteps", {ns: "mobile", activeLabel: input.activeLabel, workflowLabel: input.workflowLabel});
}

export function getMobileNovelSaveState(
  tab: NovelWorkspaceTab,
  props: NovelEditViewProps,
): MobileSaveState {
  switch (tab) {
    case "basic":
      return {
        visible: true,
        label: uiI18n.t("saveBasicInfo", {ns: "mobile"}),
        savingLabel: uiI18n.t("savingWorkspace", {ns: "mobile"}),
        isSaving: props.basicTab.isSaving,
        onSave: props.basicTab.onSave,
      };
    case "story_macro":
      return {
        visible: true,
        label: uiI18n.t("saveStoryPlan", {ns: "mobile"}),
        savingLabel: uiI18n.t("savingWorkspace", {ns: "mobile"}),
        isSaving: props.storyMacroTab.isSaving,
        onSave: props.storyMacroTab.onSaveEdits,
      };
    case "world":
      return {
        visible: false,
        label: "",
        savingLabel: "",
        isSaving: false,
        onSave: () => undefined,
      };
    case "character":
      return {
        visible: true,
        label: uiI18n.t("saveCharacters", {ns: "mobile"}),
        savingLabel: uiI18n.t("savingWorkspace", {ns: "mobile"}),
        isSaving: props.characterTab.isSavingCharacter,
        onSave: props.characterTab.onSaveCharacter,
      };
    case "outline":
      return {
        visible: true,
        label: uiI18n.t("saveVolumeWorkspace", {ns: "mobile"}),
        savingLabel: uiI18n.t("savingWorkspace", {ns: "mobile"}),
        isSaving: props.outlineTab.isSaving,
        onSave: props.outlineTab.onSave,
      };
    case "structured":
      return {
        visible: true,
        label: uiI18n.t("saveChapterPlan", {ns: "mobile"}),
        savingLabel: uiI18n.t("savingWorkspace", {ns: "mobile"}),
        isSaving: props.structuredTab.isSaving,
        onSave: props.structuredTab.onSave,
      };
    default:
      return {
        visible: false,
        label: "",
        savingLabel: "",
        isSaving: false,
        onSave: () => undefined,
      };
  }
}
