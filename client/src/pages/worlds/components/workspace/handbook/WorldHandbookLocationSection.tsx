import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { MapPinned, Plus } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { WorldLocation, WorldStructuredData } from "@ai-novel/shared/types/world";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HandbookField, HandbookTextarea, SectionHeader } from "./HandbookPrimitives";
import { makeId, removeItem, updateItem } from "./handbookEditorUtils";

export default function WorldHandbookLocationSection(props: {
  draftStructure: WorldStructuredData;
  setDraftStructure: Dispatch<SetStateAction<WorldStructuredData | null>>;
}) {
  useUiTranslation("worlds");
  const { draftStructure, setDraftStructure } = props;

  const addLocation = () => {
    setDraftStructure((prev) =>
      prev
        ? {
          ...prev,
          locations: [
            ...prev.locations,
            {
              id: makeId("location", prev.locations.length),
              name: "",
              terrain: "",
              summary: "",
              narrativeFunction: "",
              risk: "",
              entryConstraint: "",
              exitCost: "",
              controllingForceIds: [],
            },
          ],
        }
        : prev,
    );
  };

  return (
    <section className="rounded-md border p-4">
      <SectionHeader
        icon={MapPinned}
        title={uiI18n.t("storyLocations", {ns: "worlds"})}
        description={uiI18n.t("turnTheWorldIntoConcreteLocationsForBeginningsGrowth", {ns: "worlds"})}
        count={draftStructure.locations.length}
      />
      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {draftStructure.locations.map((location: WorldLocation, index) => (
          <div key={location.id || index} className="rounded-md border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium"><UiText namespace="worlds" messageKey="locationsCount" values={{value1: (index + 1)}} /></div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() =>
                  setDraftStructure((prev) =>
                    prev ? { ...prev, locations: removeItem(prev.locations, index) } : prev,
                  )
                }
              >{uiI18n.t("remove", {ns: "worlds"})}</Button>
            </div>
            <div className="mt-3 grid gap-3">
              <HandbookField title={uiI18n.t("locationName", {ns: "worlds"})} hint={uiI18n.t("mapsControlledTerritoriesAndChapterSettingsBuildAroundThese", {ns: "worlds"})}>
                <Input
                  value={location.name}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, locations: updateItem(prev.locations, index, { name: event.target.value }) } : prev,
                    )
                  }
                  placeholder={uiI18n.t("northernIcefieldsStarfallCityBlacktideHarbor", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("environmentalFeatures", {ns: "worlds"})} hint={uiI18n.t("giveTheLocationAMemorableSenseOfSpaceBeyond", {ns: "worlds"})}>
                <Input
                  value={location.terrain}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev
                        ? { ...prev, locations: updateItem(prev.locations, index, { terrain: event.target.value }) }
                        : prev,
                    )
                  }
                  placeholder={uiI18n.t("snowyFrontierFloatingCityUndergroundMineSeaFortress", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("readerSFirstImpression", {ns: "worlds"})} hint={uiI18n.t("describeTheLocationSAppearanceOrderDangersOrWonders", {ns: "worlds"})}>
                <HandbookTextarea
                  value={location.summary}
                  onChange={(value) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, locations: updateItem(prev.locations, index, { summary: value }) } : prev,
                    )
                  }
                  placeholder={uiI18n.t("whatIsTheReaderSFirstImpressionOfThis", {ns: "worlds"})}
                  minRows={3}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("storyFunction", {ns: "worlds"})} hint={uiI18n.t("helpChapterPlanningPlaceOpeningsTrialsTurningPointsOr", {ns: "worlds"})}>
                <Input
                  value={location.narrativeFunction}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev
                        ? {
                          ...prev,
                          locations: updateItem(prev.locations, index, { narrativeFunction: event.target.value }),
                        }
                        : prev,
                    )
                  }
                  placeholder={uiI18n.t("openingTrialTurningPointFinalBattleRevelation", {ns: "worlds"})}
                />
              </HandbookField>
              <HandbookField title={uiI18n.t("risksOfEntering", {ns: "worlds"})} hint={uiI18n.t("risksCreateObstaclesForCharactersAndConflictsForChapters", {ns: "worlds"})}>
                <Input
                  value={location.risk}
                  onChange={(event) =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, locations: updateItem(prev.locations, index, { risk: event.target.value }) } : prev,
                    )
                  }
                  placeholder={uiI18n.t("pursuitDepletedResourcesExposedIdentityFailedRules", {ns: "worlds"})}
                />
              </HandbookField>
            </div>
          </div>
        ))}
      </div>
      <Button type="button" className="mt-3" variant="outline" onClick={addLocation}>
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
        {uiI18n.t("addStoryLocation", {ns: "worlds"})}</Button>
    </section>
  );
}
