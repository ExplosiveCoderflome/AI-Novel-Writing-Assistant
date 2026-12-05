import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Plus, WandSparkles } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import type { WorldRule, WorldStructuredData } from "@ai-novel/shared/types/world";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HandbookField, HandbookTextarea, SectionHeader } from "./HandbookPrimitives";
import { makeId, removeItem, updateItem } from "./handbookEditorUtils";

export default function WorldHandbookRuleSection(props: {
  draftStructure: WorldStructuredData;
  setDraftStructure: Dispatch<SetStateAction<WorldStructuredData | null>>;
}) {
  useUiTranslation("worlds");
  const { draftStructure, setDraftStructure } = props;

  const addRule = () => {
    setDraftStructure((prev) =>
      prev
        ? {
          ...prev,
          rules: {
            ...prev.rules,
            axioms: [
              ...prev.rules.axioms,
              {
                id: makeId("rule", prev.rules.axioms.length),
                name: "",
                summary: "",
                cost: "",
                boundary: "",
                enforcement: "",
              },
            ],
          },
        }
        : prev,
    );
  };

  return (
    <section className="rounded-md border p-4">
      <SectionHeader
        icon={WandSparkles}
        title={uiI18n.t("coreRules", {ns: "worlds"})}
        description={uiI18n.t("theseFoundationalRulesConstrainCharacterIdentitiesPowerLimitsAnd", {ns: "worlds"})}
        count={draftStructure.rules.axioms.length}
      />
      <div className="mt-4 space-y-3">
        <HandbookField title={uiI18n.t("ruleOverview", {ns: "worlds"})} hint={uiI18n.t("explainHowPowerResourcesTaboosAndConsequencesConstrainThis", {ns: "worlds"})}>
          <HandbookTextarea
            value={draftStructure.rules.summary}
            onChange={(value) =>
              setDraftStructure((prev) => (prev ? { ...prev, rules: { ...prev.rules, summary: value } } : prev))
            }
            placeholder={uiI18n.t("eGAllSupernaturalPowerIsBorrowedFromStar", {ns: "worlds"})}
            minRows={3}
          />
        </HandbookField>
        <div className="grid gap-3 lg:grid-cols-2">
          {draftStructure.rules.axioms.map((rule: WorldRule, index) => (
            <div key={rule.id || index} className="rounded-md border bg-muted/20 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-medium"><UiText namespace="worlds" messageKey="rule" values={{value1: (index + 1)}} /></div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setDraftStructure((prev) =>
                      prev ? { ...prev, rules: { ...prev.rules, axioms: removeItem(prev.rules.axioms, index) } } : prev,
                    )
                  }
                >{uiI18n.t("remove", {ns: "worlds"})}</Button>
              </div>
              <div className="mt-3 grid gap-3">
                <HandbookField title={uiI18n.t("ruleName", {ns: "worlds"})} hint={uiI18n.t("useAShortPhraseThatIsEasyToRefer", {ns: "worlds"})}>
                  <Input
                    value={rule.name}
                    onChange={(event) =>
                      setDraftStructure((prev) =>
                        prev
                          ? {
                            ...prev,
                            rules: {
                              ...prev.rules,
                              axioms: updateItem(prev.rules.axioms, index, { name: event.target.value }),
                            },
                          }
                          : prev,
                      )
                    }
                    placeholder={uiI18n.t("starCoreDebtIrreversibleBloodlinesNoMagicInThe", {ns: "worlds"})}
                  />
                </HandbookField>
                <HandbookField title={uiI18n.t("meaningForTheStory", {ns: "worlds"})} hint={uiI18n.t("describeHowThisRuleAffectsCharactersOrganizationsAndChapter", {ns: "worlds"})}>
                  <HandbookTextarea
                    value={rule.summary}
                    onChange={(value) =>
                      setDraftStructure((prev) =>
                        prev
                          ? {
                            ...prev,
                            rules: { ...prev.rules, axioms: updateItem(prev.rules.axioms, index, { summary: value }) },
                          }
                          : prev,
                      )
                    }
                    placeholder={uiI18n.t("whatDoesThisRuleMeanForTheStory", {ns: "worlds"})}
                    minRows={3}
                  />
                </HandbookField>
                <HandbookField title={uiI18n.t("cost", {ns: "worlds"})} hint={uiI18n.t("theCostOfUsingBreakingOrBypassingTheRule", {ns: "worlds"})}>
                  <Input
                    value={rule.cost}
                    onChange={(event) =>
                      setDraftStructure((prev) =>
                        prev
                          ? {
                            ...prev,
                            rules: {
                              ...prev.rules,
                              axioms: updateItem(prev.rules.axioms, index, { cost: event.target.value }),
                            },
                          }
                          : prev,
                      )
                    }
                    placeholder={uiI18n.t("lifespanMemoriesIdentityResourcesFactionTrust", {ns: "worlds"})}
                  />
                </HandbookField>
                <HandbookField title={uiI18n.t("boundariesToPreserve", {ns: "worlds"})} hint={uiI18n.t("keepFuturePlotSolutionsConsistentWithTheWorldS", {ns: "worlds"})}>
                  <Input
                    value={rule.boundary}
                    onChange={(event) =>
                      setDraftStructure((prev) =>
                        prev
                          ? {
                            ...prev,
                            rules: {
                              ...prev.rules,
                              axioms: updateItem(prev.rules.axioms, index, { boundary: event.target.value }),
                            },
                          }
                          : prev,
                      )
                    }
                    placeholder={uiI18n.t("resurrectionAlwaysHasACostLowerLevelCharactersCannot", {ns: "worlds"})}
                  />
                </HandbookField>
              </div>
            </div>
          ))}
        </div>
        <Button type="button" variant="outline" onClick={addRule}>
          <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
          {uiI18n.t("addCoreRule", {ns: "worlds"})}</Button>
      </div>
    </section>
  );
}
