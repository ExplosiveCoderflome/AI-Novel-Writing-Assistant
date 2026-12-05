import { formatNumber, getLocale } from "@/i18n";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState } from "react";
import type { PromptPreviewResult, PromptTestRunResult, PromptTemplateVersionView } from "@/api/promptWorkbench";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { usePromptTemplateEditor } from "../hooks/usePromptTemplateEditor";
import { labelTemplateToken, type PromptTemplateTokenKind } from "../templateTokenEditor";
import { PromptTestRunResultPanel } from "./PromptPreviewPanel";
import { VisualTemplateEditor, type TemplateRole } from "./VisualTemplateEditor";

type TemplateState = ReturnType<typeof usePromptTemplateEditor>;

function formatDiagnosticKeys(keys: string[], kind: Extract<PromptTemplateTokenKind, "context" | "input" | "slot">) {
  return keys.map((key) => labelTemplateToken({ kind, key })).join(uiI18n.t("presentation.listSeparator", {ns: "promptWorkbench"})) || uiI18n.t("presentation.none", {ns: "promptWorkbench"});
}

function VersionRow(props: {
  version: PromptTemplateVersionView;
  activeVersionId?: string | null;
  disabled?: boolean;
  onLoad: (version: PromptTemplateVersionView) => void;
  onActivate: (versionId: string) => void;
}) {
  useUiTranslation("promptWorkbench");
  const active = props.activeVersionId === props.version.id;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3">
      <div>
        <span className="text-sm font-medium"><UiText namespace="promptWorkbench" messageKey="version" values={{versionNo: formatNumber(props.version.versionNo), value2: (active ? (" " + uiI18n.t("active", {ns: "promptWorkbench"})) : "")}} /></span>
        <span className="ml-3 text-xs text-muted-foreground">{new Date(props.version.createdAt).toLocaleString(getLocale())}</span>
        {props.version.notes ? <p className="mt-1 text-sm text-muted-foreground">{props.version.notes}</p> : null}
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" disabled={props.disabled} onClick={() => props.onLoad(props.version)}>{uiI18n.t("loadForEditing", {ns: "promptWorkbench"})}</Button>
        <Button variant="outline" size="sm" disabled={props.disabled || active} onClick={() => props.onActivate(props.version.id)}>{uiI18n.t("applyThisVersion", {ns: "promptWorkbench"})}</Button>
      </div>
    </div>
  );
}

export function AdvancedPromptTemplateEditor(props: {
  templateState: TemplateState;
  preview: PromptPreviewResult | null;
  testRun?: PromptTestRunResult | null;
  testRunPending?: boolean;
  testRunError?: string | null;
  testRunStreamOutput?: string;
  disabled?: boolean;
  showTestResult?: boolean;
}) {
  useUiTranslation("promptWorkbench");
  const { templateState: state, preview } = props;
  const [role, setRole] = useState<TemplateRole>("system");
  const [tokenMenuRole, setTokenMenuRole] = useState<TemplateRole | null>(null);
  const [tokenQuery, setTokenQuery] = useState("");
  useEffect(() => state.setFocusedRole(role), [role, state.setFocusedRole]);
  const diagnostics = preview?.diagnostics.template?.diagnostics;
  const busy = props.disabled || state.saveMutation.isPending || state.restoreMutation.isPending || state.activateMutation.isPending;

  if (state.overrideQuery.isError) return (
    <div role="alert" className="rounded-md bg-destructive/10 p-4 text-sm">
      <p>{uiI18n.t("couldNotLoadTheTemplatePleaseTryAgain", {ns: "promptWorkbench"})}</p>
      <Button variant="outline" className="mt-2" onClick={() => void state.overrideQuery.refetch()}>{uiI18n.t("reload", {ns: "promptWorkbench"})}</Button>
    </div>
  );
  if (!state.isReady) return <p role="status" className="py-6 text-sm text-muted-foreground">{uiI18n.t("loadingTheFullTemplate", {ns: "promptWorkbench"})}</p>;

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="rounded-md bg-muted/40 px-4 py-3 text-sm">
        <p className="font-medium">{state.canPersist
          ? (state.view?.mode === "custom" ? uiI18n.t("thisNovelUsesACustomTemplate", {ns: "promptWorkbench"}) : uiI18n.t("thisNovelUsesTheOfficialTemplate", {ns: "promptWorkbench"}))
          : uiI18n.t("startFromTheOfficialTemplate", {ns: "promptWorkbench"})}</p>
        <p className="mt-1 leading-relaxed text-muted-foreground"><UiText namespace="promptWorkbench" messageKey="startWithTheExpressionRequirementsInWritingRulesTask" values={{value1: (!state.canPersist ? (" " + uiI18n.t("theDraftStaysOnThisPageSelectSaveTo", {ns: "promptWorkbench"})) : (" " + uiI18n.t("appliesToFutureGenerationForThisNovelAfterSaving", {ns: "promptWorkbench"})))}} /></p>
      </div>
      <Tabs value={role} onValueChange={(value) => { setRole(value as TemplateRole); setTokenMenuRole(null); state.setFocusedRole(value as TemplateRole); }}>
        <TabsList>
          <TabsTrigger value="system">{uiI18n.t("writingRulesMainAdjustments", {ns: "promptWorkbench"})}</TabsTrigger>
          <TabsTrigger value="human">{uiI18n.t("taskAndReferences", {ns: "promptWorkbench"})}</TabsTrigger>
        </TabsList>
      </Tabs>
      <VisualTemplateEditor
        key={role}
        role={role}
        label={role === "system" ? uiI18n.t("writingRulesSystem", {ns: "promptWorkbench"}) : uiI18n.t("taskAndReferencesUser", {ns: "promptWorkbench"})}
        value={role === "system" ? state.systemContent : state.humanContent}
        disabled={busy}
        textareaRef={role === "system" ? state.systemRef : state.humanRef}
        tokenItems={state.references?.items ?? []}
        tokenMenuRole={tokenMenuRole}
        tokenQuery={tokenQuery}
        references={state.references}
        onTokenQueryChange={setTokenQuery}
        onOpenTokenMenu={(nextRole) => { state.setFocusedRole(nextRole); setTokenQuery(""); setTokenMenuRole(nextRole); }}
        onCloseTokenMenu={() => setTokenMenuRole(null)}
        onFocusRole={state.setFocusedRole}
        onInsertToken={state.insertToken}
        onChange={role === "system" ? state.setSystemContent : state.setHumanContent}
      />
      {state.referenceQuery.isError ? <div role="alert" className="text-sm text-destructive">
        {uiI18n.t("couldNotLoadTheReferenceListYouCanStill", {ns: "promptWorkbench"})}<Button variant="ghost" size="sm" onClick={() => void state.referenceQuery.refetch()}>{uiI18n.t("reloadReferences", {ns: "promptWorkbench"})}</Button>
      </div> : null}
      <div>
        <label className="text-sm font-medium" htmlFor="prompt-template-notes">{uiI18n.t("versionNotesOptional", {ns: "promptWorkbench"})}</label>
        <Input id="prompt-template-notes" value={state.notes} onChange={(event) => state.setNotes(event.target.value)}
          maxLength={2000} placeholder={uiI18n.t("forExampleShorterDialogueLessExplanatoryNarration", {ns: "promptWorkbench"})} className="mt-2 shadow-none" disabled={busy} />
      </div>
      {props.showTestResult !== false ? <PromptTestRunResultPanel result={props.testRun ?? null}
        isPending={props.testRunPending} error={props.testRunError} streamOutput={props.testRunStreamOutput} /> : null}
      {preview ? (
        <details open className="border-t border-border pt-4">
          <summary className="cursor-pointer text-sm font-medium">{uiI18n.t("previewAndReferenceChecks", {ns: "promptWorkbench"})}</summary>
          {diagnostics ? <div className="mt-3 space-y-1 text-xs text-muted-foreground">
            <p><UiText namespace="promptWorkbench" messageKey="references" values={{value1: (formatDiagnosticKeys(diagnostics.referencedContextGroups, "context"))}} /></p>
            <p><UiText namespace="promptWorkbench" messageKey="requiredReferencesAddedAutomatically" values={{value1: (formatDiagnosticKeys(diagnostics.fallbackRequiredGroups, "context"))}} /></p>
            <p><UiText namespace="promptWorkbench" messageKey="taskVariables" values={{value1: (formatDiagnosticKeys(diagnostics.referencedInputFields, "input"))}} /></p>
            <p><UiText namespace="promptWorkbench" messageKey="commonSettings" values={{value1: (formatDiagnosticKeys(diagnostics.referencedSlotKeys, "slot"))}} /></p>
            {diagnostics.unknownTokens.length ? <p className="text-destructive"><UiText namespace="promptWorkbench" messageKey="unknownReferences" values={{value1: (diagnostics.unknownTokens.join(uiI18n.t("presentation.listSeparator", {ns: "promptWorkbench"})))}} /></p> : null}
          </div> : null}
          {preview.messages.map((message, index) => <div key={index} className="mt-3 rounded-md bg-muted/40 p-3">
            <div className="mb-2 text-xs font-medium">{message.role}</div>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap text-xs leading-relaxed">{message.content}</pre>
          </div>)}
        </details>
      ) : null}
      {state.canPersist ? <details className="border-t border-border pt-4">
        <summary className="cursor-pointer text-sm font-medium"><UiText namespace="promptWorkbench" messageKey="presentation.historyVersionCount" count={state.view?.versions.length ?? 0} values={{quantity: formatNumber(state.view?.versions.length ?? 0)}} /></summary>
        {state.view?.versions.length ? state.view.versions.map((version) => <VersionRow key={version.id}
          version={version} activeVersionId={state.view?.activeVersionId} disabled={busy}
          onLoad={state.loadVersionToDraft} onActivate={(id) => state.activateMutation.mutate(id)} />)
          : <p className="pt-3 text-sm text-muted-foreground">{uiI18n.t("saveATemplateToKeepItsPreviousVersionsHere", {ns: "promptWorkbench"})}</p>}
      </details> : null}
    </div>
  );
}
