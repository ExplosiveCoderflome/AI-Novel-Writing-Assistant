import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo } from "react";
import type { Dispatch, SetStateAction } from "react";
import { Castle, Plus } from "lucide-react";
import type { WorldForce, WorldStructuredData } from "@ai-novel/shared/types/world";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HandbookField, HandbookTextarea, SectionHeader } from "./HandbookPrimitives";
import { makeId, removeItem, updateItem } from "./handbookEditorUtils";

export default function WorldHandbookForceSection(props: {
  draftStructure: WorldStructuredData;
  setDraftStructure: Dispatch<SetStateAction<WorldStructuredData | null>>;
}) {
  useUiTranslation("worlds");
  const { draftStructure, setDraftStructure } = props;
  const forceSummary = useMemo(() => {
    const forceNames = draftStructure.forces.map((force) => force.name).filter(Boolean).slice(0, 4);
    return forceNames.length > 0 ? forceNames.join(" / ") : uiI18n.t("presentation.addMajorOrganizationsToStrengthenCharacterIdentitiesFactionConflicts", {ns: "worlds"});
  }, [draftStructure.forces, uiI18n.resolvedLanguage]);

  const addForce = () => {
    setDraftStructure((prev) =>
      prev
        ? {
          ...prev,
          forces: [
            ...prev.forces,
            {
              id: makeId("force", prev.forces.length),
              name: "",
              type: "",
              factionId: null,
              summary: "",
              baseOfPower: "",
              currentObjective: "",
              pressure: "",
              leader: null,
              narrativeRole: "",
            },
          ],
        }
        : prev,
    );
  };

  return (
    <section className="rounded-md border p-4">
      <SectionHeader
        icon={Castle}
        title={uiI18n.t("majorOrganizations", {ns: "worlds"})}
        description={uiI18n.t("seeWhoCompetesForResourcesWhoCreatesObstaclesAnd", {ns: "worlds", forceSummary: uiTextValue((forceSummary), "template")})}
        count={draftStructure.forces.length}
      />
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {draftStructure.forces.map((force: WorldForce, index) => (
          <div key={force.id || index} className="rounded-md border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium"><UiText namespace="worlds" messageKey="forcesCount" values={{value1: (index + 1)}} /></div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  setDraftStructure((prev) => (prev ? { ...prev, forces: removeItem(prev.forces, index) } : prev))
                }
              >{uiI18n.t("remove", {ns: "worlds"})}</Button>
            </div>
            <div className="mt-3 grid gap-3">
              <HandbookField title={uiI18n.t("organizationName", {ns: "worlds"})} hint={uiI18n.t("organizationsThatCharactersMayComeFromJoinBetrayOr", {ns: "worlds"})}>
                <Input
                  value={force.name}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, forces: updateItem(prev.forces, index, { name: event.target.value }) } : prev,
                    )
                  }
                  placeholder={uiI18n.t("starImperialCourtCelestialCouncilOtherworldAlliance", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("organizationType", {ns: "worlds"})} hint={uiI18n.t("helpAiUnderstandHowItActsAndWhatKind", {ns: "worlds"})}>
                <Input
                  value={force.type}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, forces: updateItem(prev.forces, index, { type: event.target.value }) } : prev,
                    )
                  }
                  placeholder={uiI18n.t("dynastySectCompanyUndergroundOrganization", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("whatItRepresentsInTheWorld", {ns: "worlds"})} hint={uiI18n.t("describeItsPositionResourcesAndMemorableTraits", {ns: "worlds"})}>
                <HandbookTextarea
                  value={force.summary}
                  onChange={(value) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, forces: updateItem(prev.forces, index, { summary: value }) } : prev,
                    )
                  }
                  placeholder={uiI18n.t("whatDoesThisOrganizationRepresentInTheWorld", {ns: "worlds"})}
                  minRows={3}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("currentGoal", {ns: "worlds"})} hint={uiI18n.t("goalsBecomeChapterEventsAndCharacterConflicts", {ns: "worlds"})}>
                <Input
                  value={force.currentObjective}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev
                        ? { ...prev, forces: updateItem(prev.forces, index, { currentObjective: event.target.value }) }
                        : prev,
                    )
                  }
                  placeholder={uiI18n.t("competeForMinesSuppressTheTruthFindALost", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("pressureOnTheStory", {ns: "worlds"})} hint={uiI18n.t("thisPressureForcesTheProtagonistOrOtherOrganizationsTo", {ns: "worlds"})}>
                <Input
                  value={force.pressure}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, forces: updateItem(prev.forces, index, { pressure: event.target.value }) } : prev,
                    )
                  }
                  placeholder={uiI18n.t("pursueTheProtagonistControlResourcesStartAWarUndermine", {ns: "worlds"})}
                />
              </HandbookField>
            </div>
          </div>
        ))}
      </div>
      <Button type="button" className="mt-3" variant="outline" onClick={addForce}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
        {uiI18n.t("addMajorOrganization", {ns: "worlds"})}</Button>
    </section>
  );
}
