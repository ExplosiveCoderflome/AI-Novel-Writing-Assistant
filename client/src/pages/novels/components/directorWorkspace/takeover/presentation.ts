import {i18n,localizeMessage} from "@/i18n";
import type {TakeoverGuidanceViewModel,TakeoverPresentation,TakeoverProgressCard} from "./types.ts";

type DisplayField = "diagnosis" | "nextStep" | "actionLabel" | "summary" | "title" | "status" | "detail";

export function presentTakeoverField(record: TakeoverPresentation & Partial<Record<DisplayField,string>>, field: DisplayField): string {
  const original = record[field] ?? "";
  let message = record.uiMessages?.[field];
  if (message && record.entryStepUiMessage) message = {...message,params: {...message.params,step: localizeMessage(record.entryStepUiMessage)}};
  return localizeMessage(message, original);
}

export function presentTakeoverNote(guidance: TakeoverGuidanceViewModel, index: number): string {
  return localizeMessage(guidance.noteUiMessages?.[index], guidance.protectionNotes[index] ?? "");
}

export function presentTakeoverCardDetail(card: TakeoverProgressCard): string {
  const separator = i18n.t("presentation.listSeparator", {ns: "novelTakeover"});
  if (card.detailUiMessages) return card.detailUiMessages.map(message => localizeMessage(message)).join(separator);
  const message = card.uiMessages?.detail;
  if (message && card.rangeUiMessages) {
    const ranges = card.rangeUiMessages.length
      ? card.rangeUiMessages.map(message => localizeMessage(message)).join(separator)
      : i18n.t("presentation.none", {ns: "novelTakeover"});
    return localizeMessage({...message,params: {...message.params,ranges}},card.detail);
  }
  return presentTakeoverField(card,"detail");
}
