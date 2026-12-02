import { formatNumber } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getNovelInvocation } from "@/api/novel/usage";
import { Button } from "@/components/ui/button";
import { formatUsageDuration, usageStatusLabel } from "../presentation";
import type { LlmOutputBudgetTrace } from "@ai-novel/shared/types/llmUsage";

const budgetSources: Record<LlmOutputBudgetTrace["source"], string> = {
  automatic: "自动预算", task: "本次任务", route: "模型路由", endpoint: "模型输出上限",
  frozen: "已保存的任务预算", structured: "结构化输出限制", provider: "由端点决定",
};

function OutputBudget({ trace }: { trace: LlmOutputBudgetTrace }) {
  useUiTranslation("novelUsage");
  const fields = [
    ["任务请求", trace.requestedMaxTokens], ["模型路由", trace.routeMaxTokens],
    ["自动预算", trace.automaticMaxTokens], ["模型输出上限", trace.endpointMaxTokens],
    ["已保存的任务预算", trace.frozenMaxTokens], ["结构化输出限制", trace.structuredMaxTokens],
    ["思考预留", trace.reasoningReserveTokens],
  ] as const;
  return <details className="space-y-2">
    <summary className="cursor-pointer">
      输出预算 {trace.finalMaxTokens == null ? "由端点决定" : `${trace.finalMaxTokens.toLocaleString("zh-CN")} Tokens · ${budgetSources[trace.source]}`}
    </summary>
    <dl className="grid grid-cols-2 gap-1 text-muted-foreground">
      {fields.map(([label, amount]) => amount == null ? null : <div key={label} className="contents">
        <dt>{label}</dt><dd>{amount.toLocaleString("zh-CN")} Tokens</dd>
      </div>)}
    </dl>
  </details>;
}

export function InvocationDetail({ novelId, invocationId, onJump }: { novelId: string; invocationId: string; onJump: (id: string) => void }) {
  useUiTranslation("novelUsage");
  const query = useQuery({ queryKey: ["novel-invocation", novelId, invocationId], queryFn: () => getNovelInvocation(novelId, invocationId) });
  const data = query.data?.data;
  if (query.isPending) return <p className="py-3">{uiI18n.t("loadingMessagesAndResponse", {ns: "novelUsage"})}</p>;
  if (query.isError) return <div role="alert"><p>{uiI18n.t("unableToLoadCallDetails", {ns: "novelUsage"})}</p><Button variant="ghost" onClick={() => void query.refetch()}>{uiI18n.t("reload", {ns: "novelUsage"})}</Button></div>;
  if (!data) return null;
  return <div className="space-y-4 py-3 text-xs">
    <p className="break-all text-muted-foreground"><UiText namespace="novelUsage" messageKey="callId" values={{invocationId: (invocationId)}} /></p>
    <p><UiText namespace="novelUsage" messageKey="durationFirstResponseAttempt" values={{value1: (formatUsageDuration(data.item.durationMs)), value2: (formatUsageDuration(data.item.firstTokenMs)), attemptNumber: formatNumber(data.item.attemptNumber), value4: (data.item.structuredMode ?? uiI18n.t("textOutput", {ns: "novelUsage"}))}} /></p>
    {data.item.budgetTrace ? <OutputBudget trace={data.item.budgetTrace} /> : null}
    {data.item.finishReason ? <p>模型结束原因 · {data.item.finishReason}</p> : null}
    {data.item.structureStatus ? <p>结构校验 · {data.item.structureStatus === "valid" ? "通过" : "未通过"}</p> : null}
    <div className="space-y-1"><p className="font-medium"><UiText namespace="novelUsage" messageKey="presentation.attemptChain" count={data.chain.length} values={{quantity:formatNumber(data.chain.length)}} /></p>{data.chain.map(attempt => <button key={attempt.invocationId} type="button" className="block text-left text-primary underline-offset-4 hover:underline" onClick={() => onJump(attempt.invocationId)}><UiText namespace="novelUsage" messageKey="attempt" values={{attemptNumber: formatNumber(attempt.attemptNumber), value2: (attempt.model ?? uiI18n.t("modelNotRecorded2", {ns: "novelUsage"})), value3: (attempt.structuredMode ?? uiI18n.t("textOutput", {ns: "novelUsage"})), value4: (usageStatusLabel(attempt.status)), value5: (formatUsageDuration(attempt.durationMs))}} /></button>)}</div>
    {data.payload ? <>
      <div className="space-y-2"><p className="font-medium">{uiI18n.t("promptMessages", {ns: "novelUsage"})}</p>{data.payload.messages.map((message, index) => <PayloadText key={index} label={`${formatNumber(index + 1)}. ${message.role}`} text={typeof message.content === "string" ? message.content : JSON.stringify(message.content, null, 2)} />)}</div>
      <PayloadText label={uiI18n.t("rawModelResponse", {ns: "novelUsage"})} text={data.payload.response} />
      {data.payload.parsed !== null ? <PayloadText label={uiI18n.t("parsedResult", {ns: "novelUsage"})} text={JSON.stringify(data.payload.parsed, null, 2)} /> : null}
      {data.payload.error ? <PayloadText label={uiI18n.t("callOrParsingError", {ns: "novelUsage"})} text={data.payload.error} /> : null}
    </> : <p className="text-muted-foreground">{uiI18n.t("messagesAndTheResponseWereNotSavedOrWere", {ns: "novelUsage"})}</p>}
  </div>;
}

function PayloadText({ label, text }: { label: string; text: string }) {
  useUiTranslation("novelUsage");
  const [copied, setCopied] = useState(false), [error, setError] = useState(false);
  return <details className="space-y-2" open={text.length < 500 ? true : undefined}>
    <summary className="cursor-pointer font-medium"><UiText namespace="novelUsage" messageKey="presentation.payloadCharacters" count={text.length} values={{label,quantity:formatNumber(text.length)}} /></summary>
    <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setError(false); }, () => setError(true))}>{copied ? uiI18n.t("copied", {ns: "novelUsage"}) : uiI18n.t("copy", {ns: "novelUsage"})}</Button>
    {error ? <span role="alert">{uiI18n.t("copyFailedSelectTheTextAndCopyItManually", {ns: "novelUsage"})}</span> : null}
    <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-3 font-mono">{text || uiI18n.t("presentation.empty", {ns: "novelUsage"})}</pre>
  </details>;
}
