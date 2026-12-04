import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { Dispatch, SetStateAction } from "react";
import type { WorldFaction, WorldForce, WorldStructuredData } from "@ai-novel/shared/types/world";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function updateArrayItem<T>(items: T[], index: number, nextItem: T): T[] {
  return items.map((item, itemIndex) => (itemIndex === index ? nextItem : item));
}

function parseTextList(value: string): string[] {
  return value
    .split(/[\n,，;；、]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export default function WorldFactionsSection(props: {
  draftStructure: WorldStructuredData;
  setDraftStructure: Dispatch<SetStateAction<WorldStructuredData | null>>;
  factionNameById: Map<string, string>;
  forceNameById: Map<string, string>;
}) {
  useUiTranslation("worlds");
  const { draftStructure, setDraftStructure, factionNameById, forceNameById } = props;

  return (
    <div className="rounded-md border p-3 space-y-3">
      <div className="flex items-center justify-between">
        <div className="font-medium">{uiI18n.t("campsAndForces", {ns: "worlds"})}</div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setDraftStructure((prev) =>
                prev
                  ? {
                    ...prev,
                    factions: [
                      ...prev.factions,
                      {
                        id: `faction-${prev.factions.length + 1}`,
                        name: "",
                        position: "",
                        doctrine: "",
                        goals: [],
                        methods: [],
                        representativeForceIds: [],
                      },
                    ],
                  }
                  : prev,
              )
            }
          >{uiI18n.t("addFaction", {ns: "worlds"})}</Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setDraftStructure((prev) =>
                prev
                  ? {
                    ...prev,
                    forces: [
                      ...prev.forces,
                      {
                        id: `force-${prev.forces.length + 1}`,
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
              )
            }
          >{uiI18n.t("addOrganization", {ns: "worlds"})}</Button>
        </div>
      </div>
      <div className="rounded-md border border-dashed p-3 text-xs text-muted-foreground space-y-1">
        <div>{uiI18n.t("aFactionIsAnAbstractAllegianceOrPositionAn", {ns: "worlds"})}</div>
        <div>{uiI18n.t("putWorldWideRulesSuchAsSocialPressureIndustry", {ns: "worlds"})}</div>
        <div><UiText namespace="worlds" messageKey="currentFactionId" values={{value1: (draftStructure.factions.length > 0
              ? draftStructure.factions.map((item) => `${item.id}（${item.name || uiI18n.t("presentation.untitled", {ns: "worlds"})}）`).join("、")
              : uiI18n.t("none", {ns: "worlds"}))}} /></div>
        <div><UiText namespace="worlds" messageKey="currentOrganizationId" values={{value1: (draftStructure.forces.length > 0
              ? draftStructure.forces.map((item) => `${item.id}（${item.name || uiI18n.t("presentation.untitled", {ns: "worlds"})}）`).join("、")
              : uiI18n.t("none", {ns: "worlds"}))}} /></div>
      </div>
      <div className="space-y-3">
        {draftStructure.factions.map((faction, index) => (
          <div key={faction.id || index} className="rounded-md border p-3 space-y-2">
            <div className="text-xs text-muted-foreground">{uiI18n.t("factionCardsDescribeAbstractAllegiancesRatherThanSpecificCompanies", {ns: "worlds"})}</div>
            <Input
              value={faction.name}
              onChange={(event) =>
                setDraftStructure((prev) =>
                  prev
                    ? {
                      ...prev,
                      factions: updateArrayItem<WorldFaction>(prev.factions, index, {
                        ...faction,
                        name: event.target.value,
                      }),
                    }
                    : prev,
                )
              }
              placeholder={uiI18n.t("factionNameEGInstitutionalStabilityMarketProfitPragmatic", {ns: "worlds"})}
            />
            <Input
              value={faction.position}
              onChange={(event) =>
                setDraftStructure((prev) =>
                  prev
                    ? {
                      ...prev,
                      factions: updateArrayItem<WorldFaction>(prev.factions, index, {
                        ...faction,
                        position: event.target.value,
                      }),
                    }
                    : prev,
                )
              }
              placeholder={uiI18n.t("positionAllegiance", {ns: "worlds"})}
            />
            <textarea
              className="min-h-[80px] w-full rounded-md border bg-background p-2 text-sm"
              value={faction.doctrine}
              onChange={(event) =>
                setDraftStructure((prev) =>
                  prev
                    ? {
                      ...prev,
                      factions: updateArrayItem<WorldFaction>(prev.factions, index, {
                        ...faction,
                        doctrine: event.target.value,
                      }),
                    }
                    : prev,
                )
              }
              placeholder={uiI18n.t("factionIdealsBeliefsPrinciples", {ns: "worlds"})}
            />
            <div className="grid gap-2 md:grid-cols-2">
              <Input
                value={faction.goals.join("、")}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        factions: updateArrayItem<WorldFaction>(prev.factions, index, {
                          ...faction,
                          goals: parseTextList(event.target.value),
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("longTermGoalsSeparatedByCommas", {ns: "worlds"})}
              />
              <Input
                value={faction.methods.join("、")}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        factions: updateArrayItem<WorldFaction>(prev.factions, index, {
                          ...faction,
                          methods: parseTextList(event.target.value),
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("commonMethodsSeparatedByCommas", {ns: "worlds"})}
              />
            </div>
            <Input
              value={faction.representativeForceIds.join("、")}
              onChange={(event) =>
                setDraftStructure((prev) =>
                  prev
                    ? {
                      ...prev,
                      factions: updateArrayItem<WorldFaction>(prev.factions, index, {
                        ...faction,
                        representativeForceIds: parseTextList(event.target.value),
                      }),
                    }
                    : prev,
                )
              }
              placeholder={uiI18n.t("representativeOrganizationIdsSeparatedByCommas", {ns: "worlds"})}
            />
            {faction.representativeForceIds.length > 0 ? (
              <div className="text-xs text-muted-foreground"><UiText namespace="worlds" messageKey="representativeOrganizations" values={{value1: (faction.representativeForceIds.map((id) => forceNameById.get(id) || id).join("、"))}} /></div>
            ) : null}
          </div>
        ))}
        {draftStructure.forces.map((force, index) => (
          <div key={force.id || index} className="rounded-md border p-3 space-y-2">
            <div className="text-xs text-muted-foreground">{uiI18n.t("organizationCardsDescribeConcreteGroupsOrCirclesThatExert", {ns: "worlds"})}</div>
            <div className="grid gap-2 md:grid-cols-3">
              <Input
                value={force.name}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        forces: updateArrayItem<WorldForce>(prev.forces, index, {
                          ...force,
                          name: event.target.value,
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("organizationNameEGAgencyManagementPropertyBrokerChain", {ns: "worlds"})}
              />
              <Input
                value={force.type}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        forces: updateArrayItem<WorldForce>(prev.forces, index, {
                          ...force,
                          type: event.target.value,
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("organizationTypeEGCompanyDepartmentBrokerNetworkBusiness", {ns: "worlds"})}
              />
              <Input
                value={force.factionId ?? ""}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        forces: updateArrayItem<WorldForce>(prev.forces, index, {
                          ...force,
                          factionId: event.target.value || null,
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("factionIdOptional", {ns: "worlds"})}
              />
            </div>
            {force.factionId ? (
              <div className="text-xs text-muted-foreground"><UiText namespace="worlds" messageKey="faction" values={{value1: (factionNameById.get(force.factionId) || force.factionId)}} /></div>
            ) : null}
            <textarea
              className="min-h-[80px] w-full rounded-md border bg-background p-2 text-sm"
              value={force.summary}
              onChange={(event) =>
                setDraftStructure((prev) =>
                  prev
                    ? {
                      ...prev,
                      forces: updateArrayItem<WorldForce>(prev.forces, index, {
                        ...force,
                        summary: event.target.value,
                      }),
                    }
                    : prev,
                )
              }
              placeholder={uiI18n.t("organizationSummaryPublicIdentityRoleInTheWorld", {ns: "worlds"})}
            />
            <div className="grid gap-2 md:grid-cols-2">
              <Input
                value={force.baseOfPower}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        forces: updateArrayItem<WorldForce>(prev.forces, index, {
                          ...force,
                          baseOfPower: event.target.value,
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("powerBaseResourceSourcesMeansOfControl", {ns: "worlds"})}
              />
              <Input
                value={force.currentObjective}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        forces: updateArrayItem<WorldForce>(prev.forces, index, {
                          ...force,
                          currentObjective: event.target.value,
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("currentGoalImmediateAims", {ns: "worlds"})}
              />
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              <Input
                value={force.leader ?? ""}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        forces: updateArrayItem<WorldForce>(prev.forces, index, {
                          ...force,
                          leader: event.target.value || null,
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("leaderKeyFiguresOptional", {ns: "worlds"})}
              />
              <Input
                value={force.pressure}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        forces: updateArrayItem<WorldForce>(prev.forces, index, {
                          ...force,
                          pressure: event.target.value,
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("pressureTacticsSourcesOfPressureHowItConstrainsCharacters", {ns: "worlds"})}
              />
            </div>
            <div className="grid gap-2 md:grid-cols-1">
              <Input
                value={force.narrativeRole}
                onChange={(event) =>
                  setDraftStructure((prev) =>
                    prev
                      ? {
                        ...prev,
                        forces: updateArrayItem<WorldForce>(prev.forces, index, {
                          ...force,
                          narrativeRole: event.target.value,
                        }),
                      }
                      : prev,
                  )
                }
                placeholder={uiI18n.t("narrativeRoleEGOppressorTempterGatekeeperBuffer", {ns: "worlds"})}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
