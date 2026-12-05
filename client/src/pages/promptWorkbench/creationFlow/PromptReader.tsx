import {flowStepText,flowTemplateTitle,kindLabels} from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, LibraryBig, PanelTop } from "lucide-react";
import { ReaderFrame } from "./ReaderFrame";

import type { Step } from "./flowDefinition";
import { PromptText, type OpenCatalog } from "./PromptText";

export function PromptReader({ step, stageTitle, next, go, focused, toggleFocus, backToMap, onOpenCatalog, openRelated, children }: {
  step: Step; stageTitle: string; next?: Step; go: (id: string) => void;
  focused: boolean; toggleFocus: () => void; backToMap: () => void;
  onOpenCatalog: OpenCatalog;
  openRelated: () => void;
  children?: ReactNode;
}) {
  useUiTranslation("promptWorkbench");
  const [templateIndex, setTemplateIndex] = useState(0);
  const templates = step.templates ?? [];
  const template = templates[templateIndex];
  const destination = step.destination;
  return <ReaderFrame identity={step.id} title={flowStepText(step)} breadcrumb={stageTitle} kind={kindLabels[step.kind]}
    focused={focused} toggleFocus={toggleFocus} backToMap={backToMap}>
    {children}
    <button type="button" className="atlas-reader-link" onClick={openRelated}><LibraryBig size={14} />{children ? uiI18n.t("flowBrowseTopicMaps", {ns: "promptWorkbench"}) : uiI18n.t("flowViewRelatedPrompts", {ns: "promptWorkbench"})}<ArrowUpRight size={13} /></button>
    <dl className="reader-io"><dt>{uiI18n.t("flowInput", {ns: "promptWorkbench"})}</dt><dd>{flowStepText(step,"input")}</dd><dt>{uiI18n.t("flowOutput", {ns: "promptWorkbench"})}</dt><dd>{flowStepText(step,"output")}</dd></dl>
    {templates.length > 1 && <div className="reader-variants" aria-label={uiI18n.t("flowPromptsForThisStep", {ns: "promptWorkbench"})}>{templates.map(([key, title], index) =>
      <button key={key} type="button" aria-pressed={index === templateIndex} onClick={() => setTemplateIndex(index)}>{flowTemplateTitle(step,key,title)}</button>)}</div>}
    {template ? <PromptText key={template[0]} templateKey={template[0]} onOpenCatalog={onOpenCatalog} /> :
      <div className="reader-no-prompt"><PanelTop size={18} /><span><UiText namespace="promptWorkbench" messageKey="flowNoPromptIsNeededForThisStep" values={{value1: (step.kind === "author" ? uiI18n.t("flowCompletedByTheAuthor", {ns: "promptWorkbench"}) : uiI18n.t("flowCompletedByTheSystem", {ns: "promptWorkbench"}))}} /></span></div>}
    {destination ? <button className="flow-next" type="button" onClick={() => go(destination)}>{flowStepText(step)}<ArrowUpRight size={16} /></button>
      : next && <button className="flow-next" type="button" onClick={() => go(next.id)}>{uiI18n.t("flowNext",{ns:"promptWorkbench",title:flowStepText(next)})}<ArrowRight size={16} /></button>}
  </ReaderFrame>;
}
