import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { GitBranch } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { WorldStructuredData } from "@ai-novel/shared/types/world";
import { Button } from "@/components/ui/button";
import { HandbookField, HandbookTextarea, SectionHeader } from "./HandbookPrimitives";
import { listToText, textToList } from "./handbookEditorUtils";

export default function WorldHandbookTensionSection(props: {
  draftStructure: WorldStructuredData;
  setDraftStructure: Dispatch<SetStateAction<WorldStructuredData | null>>;
  onOpenDeepening: () => void;
  onOpenLayers: () => void;
  onOpenAdvanced: () => void;
}) {
  useUiTranslation("worlds");
  const { draftStructure, setDraftStructure, onOpenDeepening, onOpenLayers, onOpenAdvanced } = props;

  return (
    <section className="rounded-md border p-4">
      <SectionHeader
        icon={GitBranch}
        title={uiI18n.t("coreTensions", {ns: "worlds"})}
        description={uiI18n.t("turnWorldSettingsIntoRecurringProblemsThatDriveThe", {ns: "worlds"})}
      />
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        <HandbookField title={uiI18n.t("centralWorldConflict", {ns: "worlds"})} hint={uiI18n.t("lastingTensionsBetweenResourcesOrderPowerSystemsOrFaction", {ns: "worlds"})}>
          <HandbookTextarea
            value={draftStructure.profile.coreConflict}
            onChange={(value) =>
              setDraftStructure((prev) => (prev ? { ...prev, profile: { ...prev.profile, coreConflict: value } } : prev))
            }
            placeholder={uiI18n.t("eGResourceDepletionCollapsingOrderIncompatiblePowerSystems", {ns: "worlds"})}
          />
        </HandbookField>
        <HandbookField title={uiI18n.t("sharedConsequences", {ns: "worlds"})} hint={uiI18n.t("writeOneLongTermConsequenceOfTheWorldS", {ns: "worlds"})}>
          <HandbookTextarea
            value={listToText(draftStructure.rules.sharedConsequences)}
            onChange={(value) =>
              setDraftStructure((prev) =>
                prev ? { ...prev, rules: { ...prev.rules, sharedConsequences: textToList(value) } } : prev,
              )
            }
            placeholder={uiI18n.t("greaterPowerBringsGreaterCorruptionTheCitySProsperity", {ns: "worlds"})}
          />
        </HandbookField>
        <HandbookField title={uiI18n.t("forbiddenCombinations", {ns: "worlds"})} hint={uiI18n.t("listForbiddenCharacterBackgroundsUsesOfPowerOrPlot", {ns: "worlds"})}>
          <HandbookTextarea
            value={listToText(draftStructure.rules.taboo)}
            onChange={(value) =>
              setDraftStructure((prev) => (prev ? { ...prev, rules: { ...prev.rules, taboo: textToList(value) } } : prev))
            }
            placeholder={uiI18n.t("mortalsCannotControlStarCoresWithoutACostImperial", {ns: "worlds"})}
          />
        </HandbookField>
        <div className="rounded-md border border-dashed p-3 text-sm leading-6 text-muted-foreground">
          {uiI18n.t("useAdvancedFieldsToRefineOrganizationRelationshipsLocationControl", {ns: "worlds"})}<div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onOpenDeepening}>{uiI18n.t("fillGapsWithQuestions", {ns: "worlds"})}</Button>
            <Button type="button" variant="outline" size="sm" onClick={onOpenLayers}>{uiI18n.t("layerDrafts", {ns: "worlds"})}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={onOpenAdvanced}>{uiI18n.t("advancedFields", {ns: "worlds"})}</Button>
          </div>
        </div>
      </div>
    </section>
  );
}
