import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  ThreadPrimitive,
  type AssistantRuntime,
} from "@assistant-ui/react";
import type { FailureDiagnostic } from "@ai-novel/shared/types/agent";
import type { CreativeHubInterrupt } from "@ai-novel/shared/types/creativeHub";
import { RefreshCw } from "lucide-react";
import { WorkspaceStateNotice } from "@/components/workspace";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CreativeHubInlineControlsProvider } from "./CreativeHubInlineControlsContext";
import {
  CreativeHubAssistantMessage,
  CreativeHubEditComposer,
  CreativeHubUserMessage,
} from "./CreativeHubMessagePrimitives";

interface CreativeHubConversationProps {
  runtime: AssistantRuntime;
  onQuickAction?: (prompt: string) => void;
  interrupt?: CreativeHubInterrupt;
  approvalNote?: string;
  onApprovalNoteChange?: (value: string) => void;
  onResolveInterrupt?: (action: "approve" | "reject") => void;
  approvalPending?: boolean;
  diagnostics?: FailureDiagnostic;
  loading?: boolean;
  errorMessage?: string;
  onRetry?: () => void;
  actionDisabled?: boolean;
}

export default function CreativeHubConversation({
  runtime,
  onQuickAction,
  interrupt,
  approvalNote,
  onApprovalNoteChange,
  onResolveInterrupt,
  approvalPending = false,
  diagnostics,
  loading = false,
  errorMessage = "",
  onRetry,
  actionDisabled = false,
}: CreativeHubConversationProps) {
  useUiTranslation("creativeHub");
  return (
    <CreativeHubInlineControlsProvider
      value={{
        interrupt,
        approvalNote: approvalNote ?? "",
        approvalPending,
        actionDisabled,
        diagnostics,
        onApprovalNoteChange,
        onResolveInterrupt,
        onQuickAction: actionDisabled ? undefined : onQuickAction,
      }}
    >
      <AssistantRuntimeProvider runtime={runtime}>
        <Card className="flex h-full min-h-0 flex-col overflow-hidden rounded-lg shadow-none">
          <CardHeader>
            <CardTitle className="text-base">{uiI18n.t("creationProgressLog", {ns: "creativeHub"})}</CardTitle>
          </CardHeader>
          <CardContent className="flex min-h-0 flex-1 flex-col">
            {loading ? (
              <WorkspaceStateNotice
                loading
                tone="info"
                title={uiI18n.t("loadingCurrentThread", {ns: "creativeHub"})}
                description={uiI18n.t("previousThreadHiddenUntilLoaded", {ns: "creativeHub"})}
              />
            ) : errorMessage ? (
              <WorkspaceStateNotice
                tone="danger"
                title={uiI18n.t("currentThreadLoadFailed", {ns: "creativeHub"})}
                description={uiI18n.t("threadLoadErrorSavedNovelsSafe", {ns: "creativeHub", errorMessage: uiTextValue((errorMessage), "template")})}
                action={onRetry ? (
                  <Button type="button" size="sm" variant="outline" onClick={onRetry}>
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                    {uiI18n.t("reload", {ns: "creativeHub"})}</Button>
                ) : null}
              />
            ) : (
              <ThreadPrimitive.Root className="flex min-h-0 flex-1 flex-col space-y-4">
                <ThreadPrimitive.Viewport
                  className="min-h-0 flex-1 space-y-4 overflow-y-auto rounded-md border border-border/70 bg-muted/20 p-4"
                  aria-live="polite"
                >
                  <ThreadPrimitive.Empty>
                    <div className="mx-auto mt-8 max-w-xl rounded-md border border-dashed border-border px-5 py-8 text-center">
                      <h3 className="text-base font-semibold tracking-normal text-foreground">{uiI18n.t("viewCurrentNovelStatus", {ns: "creativeHub"})}</h3>
                      <p className="mt-2 text-sm leading-6 text-muted-foreground">{uiI18n.t("statusEntryHint", {ns: "creativeHub"})}</p>
                    </div>
                  </ThreadPrimitive.Empty>
                  <ThreadPrimitive.Messages
                    components={{
                      UserMessage: CreativeHubUserMessage,
                      AssistantMessage: CreativeHubAssistantMessage,
                      EditComposer: CreativeHubEditComposer,
                    }}
                  />
                </ThreadPrimitive.Viewport>
                <ComposerPrimitive.Root className="rounded-md border border-border bg-background p-3">
                  <ComposerPrimitive.Input
                    className="min-h-[110px] w-full resize-none rounded-md border border-input bg-muted/20 p-3 text-base text-foreground outline-none transition focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60 md:text-sm"
                    placeholder={uiI18n.t("statusQueryPlaceholder", {ns: "creativeHub"})}
                    submitMode="enter"
                    disabled={actionDisabled}
                    aria-label={uiI18n.t("statusQueryOrDiagnose", {ns: "creativeHub"})}
                  />
                  <div className="mt-3 flex gap-2">
                    <ComposerPrimitive.Send asChild>
                      <Button type="button" size="sm" disabled={actionDisabled}>{uiI18n.t("send", {ns: "creativeHub"})}</Button>
                    </ComposerPrimitive.Send>
                    <ComposerPrimitive.Cancel asChild>
                      <Button type="button" size="sm" variant="outline">{uiI18n.t("stop", {ns: "creativeHub"})}</Button>
                    </ComposerPrimitive.Cancel>
                  </div>
                </ComposerPrimitive.Root>
              </ThreadPrimitive.Root>
            )}
          </CardContent>
        </Card>
      </AssistantRuntimeProvider>
    </CreativeHubInlineControlsProvider>
  );
}
