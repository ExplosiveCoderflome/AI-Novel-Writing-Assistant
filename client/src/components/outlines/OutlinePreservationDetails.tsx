import { findOutlineNodeTitle, formatOutlineValue, outlineFieldLabels } from "../../pages/outlines/presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { OutlineBookPolicy } from "@ai-novel/shared/types/outlineOpenBook";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";


export function OutlinePreservationDetails({policy,document}:{policy:OutlineBookPolicy;document:OutlineDocument}) {
  useUiTranslation("outlines");
  const groups = [
    {mode:"hard_constraint",get label() { return uiI18n.t("currentStoryFactsThatMustBePreserved", {ns: "outlines"}); }},
    {mode:"preserve",get label() { return uiI18n.t("currentFilledContentPreserveTheOriginal", {ns: "outlines"}); }},
    {mode:"fill_missing",get label() { return uiI18n.t("currentBlankFieldsCanBeCompleted", {ns: "outlines"}); }},
    {mode:"propose_change",get label() { return uiI18n.t("currentImprovementSuggestionsAllowed", {ns: "outlines"}); }},
  ];
  return <div className="space-y-4 text-sm" aria-label={uiI18n.t("preservedFieldDetails", {ns: "outlines"})}>{groups.map(group=>{
    const rules=policy.rules.filter(rule=>rule.mode===group.mode);
    return rules.length ? <details key={group.mode} open={group.mode==="hard_constraint"}>
      <summary className="cursor-pointer py-1 font-medium"><UiText namespace="outlines" messageKey="groupItemCount" values={{label: (group.label), length: (rules.length)}} /></summary>
      <dl className="mt-2 max-h-64 divide-y divide-border/40 overflow-y-auto pr-2">{rules.map(rule=><div key={`${rule.nodeId}:${rule.field}`} className="py-2">
        <dt className="text-xs text-muted-foreground">{findOutlineNodeTitle(document,rule.nodeId)} · {outlineFieldLabels[rule.field] ?? uiI18n.t("writingContentFallback", {ns: "outlines"})}</dt>
        <dd className="mt-1 whitespace-pre-wrap break-words leading-6">{rule.mode==="fill_missing" ? uiI18n.t("letAiFill", {ns: "outlines"}) : formatOutlineValue(rule.value,rule.field,document)}</dd>
      </div>)}</dl>
    </details> : null;
  })}</div>;
}
