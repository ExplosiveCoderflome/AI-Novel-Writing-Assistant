import {flowStepTextById,atlasPromptTitleById} from "../presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { relationsFor } from "../atlas/stepPromptRelations";

export function PromptConnections({ id, open }: { id: string; open: (id: string) => void }) {
  useUiTranslation("promptWorkbench");
  const links = relationsFor(id);
  if (!links.length) return null;
  const fromStep = links[0].stepId === id;
  return <dl className="map-reader-connections" aria-label={uiI18n.t("flowMapConnections", {ns: "promptWorkbench"})}>
    {(["uses", "companion"] as const).map(kind => {
      const group = links.filter(link => link.kind === kind);
      if (!group.length) return null;
      const label = fromStep ? (kind === "uses" ? uiI18n.t("flowUsedByThisStep",{ns:"promptWorkbench"}) : uiI18n.t("flowCompanionTools",{ns:"promptWorkbench"})) : (kind === "uses" ? uiI18n.t("flowStepsUsingThisPrompt",{ns:"promptWorkbench"}) : uiI18n.t("flowRelatedSteps",{ns:"promptWorkbench"}));
      return <div key={kind} data-kind={kind}><dt>{label}</dt><dd>
        {group.map(link => <button key={link.stepId + link.promptId} type="button" onClick={() => open(fromStep ? link.promptId : link.stepId)}>
          {fromStep ? atlasPromptTitleById(link.promptId,link.promptTitle) : flowStepTextById(link.stepId,"title",link.stepTitle)}</button>)}
      </dd></div>;
    })}
  </dl>;
}
