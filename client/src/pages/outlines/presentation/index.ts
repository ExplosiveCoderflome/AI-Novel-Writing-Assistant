import type {OutlineDocument} from "@ai-novel/shared/types/outline";
import {getVolumeBeatSlot, type formatVolumeBeatDisplayLabel as SavedBeatLabel} from "@ai-novel/shared/types/volumeBeatSlots";
import {i18n} from "@/i18n";
import {formatBeatUiLabel} from "@/pages/novels/components/structuredOutline/presentation";
import {findOutlineNode,formatOutlineValue as savedValue,localizeOutlineText as savedText,type OutlineNode} from "../outlineNodes";
import {outlineFieldLabels,outlineValueLabels} from "./labels";
export {outlineFieldLabels} from "./labels";

export function getOutlineNodeTitle(node: OutlineNode | null | undefined): string {
 return (node && ("title" in node ? node.title : node.name)) || i18n.t("currentUntitledItem", {ns:"outlines"});
}
export function findOutlineNodeTitle(document: OutlineDocument, id: string): string {
 const node=findOutlineNode(document,id);
 return node ? getOutlineNodeTitle(node) : i18n.t("currentDeletedItem", {ns:"outlines"});
}
export function formatVolumeBeatDisplayLabel(input: Parameters<typeof SavedBeatLabel>[0]): string {
 return formatBeatUiLabel({key:input.key??"",label:input.label??"",title:input.title});
}
export function formatOutlineValue(value: unknown, field="", document?: OutlineDocument, titles: Record<string,string>={}): string {
 return savedValue(value,field,document,titles,{
  none:i18n.t("currentNone",{ns:"outlines"}),deleted:i18n.t("currentDeletedItem",{ns:"outlines"}),
  yes:i18n.t("currentYes",{ns:"outlines"}),no:i18n.t("currentNo",{ns:"outlines"}),
  listSeparator:i18n.t("currentListSeparator",{ns:"outlines"}),fieldSeparator:i18n.t("currentFieldSeparator",{ns:"outlines"}),objectSeparator:i18n.t("currentObjectSeparator",{ns:"outlines"}),
  fieldLabels:outlineFieldLabels,valueLabels:outlineValueLabels(),nodeTitle:findOutlineNodeTitle,
  typeLabel:i18n.t("currentType",{ns:"outlines"}),nodeLabel:i18n.t("currentItem",{ns:"outlines"}),
  beatRole:value=>getVolumeBeatSlot(value) ? formatVolumeBeatDisplayLabel({key:value}) : value,
 });
}
export function localizeOutlineText(text: string, titles: Record<string,string>={}): string {
 return savedText(text,titles,{fieldLabels:outlineFieldLabels,immutableTrue:i18n.t("currentStoryFactThatMustBePreserved",{ns:"outlines"}),immutableFalse:i18n.t("currentAdjustableStoryFact",{ns:"outlines"}),operation:i18n.t("currentRelatedChange",{ns:"outlines"})});
}
