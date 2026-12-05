import {serializeCreationFlowMessages} from "./templateContent";
import {presentPromptRole} from "./presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Check, Copy, FileText, RefreshCw } from "lucide-react";
import { getCreationFlowTemplate } from "@/api/promptWorkbench";
import { Button } from "@/components/ui/button";

export type OpenCatalog = (prompt: { id: string; version: string }) => void;
export function PromptText({ templateKey, onOpenCatalog }: { templateKey: string; onOpenCatalog: OpenCatalog }) {
  useUiTranslation("promptWorkbench");
  const query = useQuery({
    queryKey: ["prompt-workbench", "creation-flow-template", templateKey],
    queryFn: () => getCreationFlowTemplate(templateKey), staleTime: 5 * 60 * 1000,
  });
  const [copyStatus, setCopyStatus] = useState<"idle" | "done" | "failed">("idle");
  if (query.isPending) return <p className="reader-status" role="status">{uiI18n.t("flowLoadingTheCompletePrompt", {ns: "promptWorkbench"})}</p>;
  if (query.isError) return <div className="reader-status" role="alert">
    <p>{uiI18n.t("flowThePromptCouldNotBeLoaded", {ns: "promptWorkbench"})}</p><Button size="sm" variant="ghost" onClick={() => void query.refetch()}><RefreshCw size={14} />{uiI18n.t("reload", {ns: "promptWorkbench"})}</Button>
  </div>;
  const { messages, version } = query.data;

  async function copy() {
    try {
      await navigator.clipboard.writeText(serializeCreationFlowMessages(messages));
      setCopyStatus("done");
    } catch { setCopyStatus("failed"); }
  }
  return <>
    <div className="reader-section-title"><h3>{uiI18n.t("flowCompletePrompt", {ns: "promptWorkbench"})}</h3><span className="reader-version">{version}</span>
      <button type="button" className="reader-copy" onClick={() => void copy()} aria-live="polite">
        {copyStatus === "done" ? <Check size={14} /> : <Copy size={14} />}{copyStatus === "done" ? uiI18n.t("flowCopied", {ns: "promptWorkbench"}) : uiI18n.t("flowCopyFullText", {ns: "promptWorkbench"})}
      </button>
    </div>
    {copyStatus === "failed" && <p className="reader-status" role="status">{uiI18n.t("flowCopyFailedSelectTheSourceTextBelowAnd", {ns: "promptWorkbench"})}</p>}
    <p className="reader-note">{uiI18n.t("flowAnOfficialTemplateExpandedWithExampleInputsText", {ns: "promptWorkbench"})}<button type="button" onClick={() => onOpenCatalog({ id: query.data.id, version })}>{uiI18n.t("flowOpenInCatalog", {ns: "promptWorkbench"})}<ArrowUpRight size={12} /></button>
    </p>
    {messages.map((message, index) => <section className="reader-message" key={index}>
      <h4><FileText size={14} aria-hidden />{presentPromptRole(message.role)}<span>{String(index + 1).padStart(2, "0")}</span></h4>
      <div className="reader-prose">{message.content.split(/(〈[^〈〉\r\n]+〉|【[^【】\r\n]+】)/gu).map((part, i) =>
        part.startsWith("〈") && part.endsWith("〉") ? <mark key={i}>{part}</mark>
          : part.startsWith("【") && part.endsWith("】") ? <strong key={i}>{part}</strong> : part)}</div>
    </section>)}
  </>;
}
