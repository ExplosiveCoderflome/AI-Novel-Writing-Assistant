import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { FormEvent } from "react";
import type { AntiAiRule } from "@ai-novel/shared/types/styleEngine";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { RuleFormState } from "../antiAiRulesPage.shared";
import AntiAiToggleLine from "./AntiAiToggleLine";

interface AntiAiRuleDialogProps {
  open: boolean;
  editingRule: AntiAiRule | null;
  form: RuleFormState;
  aiInstruction: string;
  isSaving: boolean;
  isAiDrafting: boolean;
  onOpenChange: (open: boolean) => void;
  onFormChange: (patch: Partial<RuleFormState>) => void;
  onAiInstructionChange: (value: string) => void;
  onGenerateDraft: () => void;
  onSubmit: (event: FormEvent) => void;
}

export default function AntiAiRuleDialog(props: AntiAiRuleDialogProps) {
  useUiTranslation("antiAiRules");
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <AppDialogContent
        className="max-w-4xl"
        title={props.editingRule ? uiI18n.t("editAntiAiRule", {ns: "antiAiRules"}) : uiI18n.t("newAntiAiRule", {ns: "antiAiRules"})}
        description={uiI18n.t("ruleDialogDescription", {ns: "antiAiRules"})}
        footer={(
          <>
            <Button type="button" variant="outline" onClick={() => props.onOpenChange(false)}>{uiI18n.t("cancel", {ns: "antiAiRules"})}</Button>
            <Button type="submit" form="anti-ai-rule-form" disabled={props.isSaving}>
              {props.isSaving ? uiI18n.t("saving", {ns: "antiAiRules"}) : uiI18n.t("saveRule", {ns: "antiAiRules"})}
            </Button>
          </>
        )}
      >
        <form id="anti-ai-rule-form" className="space-y-4" onSubmit={props.onSubmit}>
          <div className="rounded-lg bg-muted/30 p-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Sparkles className="h-4 w-4" />
                  {uiI18n.t("aiAssist", {ns: "antiAiRules"})}</div>
                <div className="text-sm leading-6 text-muted-foreground">
                  {props.editingRule
                    ? uiI18n.t("aiAssistEditDescription", {ns: "antiAiRules"})
                    : uiI18n.t("aiAssistCreateDescription", {ns: "antiAiRules"})}
                </div>
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={!props.aiInstruction.trim() || props.isAiDrafting}
                onClick={props.onGenerateDraft}
              >
                <Sparkles className="h-4 w-4" />
                {props.isAiDrafting ? uiI18n.t("generating", {ns: "antiAiRules"}) : props.editingRule ? uiI18n.t("aiOptimizeDraft", {ns: "antiAiRules"}) : uiI18n.t("aiGenerateDraft", {ns: "antiAiRules"})}
              </Button>
            </div>
            <textarea
              className="mt-3 min-h-[84px] w-full rounded-md border bg-background p-3 text-sm"
              value={props.aiInstruction}
              aria-label={uiI18n.t("describeRuleRequirement", {ns: "antiAiRules"})}
              placeholder={props.editingRule
                ? uiI18n.t("editRuleExample", {ns: "antiAiRules"})
                : uiI18n.t("createRuleExample", {ns: "antiAiRules"})}
              onChange={(event) => props.onAiInstructionChange(event.target.value)}
            />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">{uiI18n.t("ruleKey", {ns: "antiAiRules"})}</span>
              <Input
                value={props.form.key}
                readOnly={Boolean(props.editingRule)}
                placeholder={uiI18n.t("ruleKeyPlaceholder", {ns: "antiAiRules"})}
                onChange={(event) => props.onFormChange({ key: event.target.value })}
              />
              <span className="block text-xs text-muted-foreground">{uiI18n.t("stableKey", { ns: "antiAiRules" })}</span>
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">{uiI18n.t("ruleName", {ns: "antiAiRules"})}</span>
              <Input
                value={props.form.name}
                placeholder={uiI18n.t("ruleNamePlaceholder", {ns: "antiAiRules"})}
                onChange={(event) => props.onFormChange({ name: event.target.value })}
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">{uiI18n.t("ruleType", {ns: "antiAiRules"})}</span>
              <Select value={props.form.type} onValueChange={(value) => props.onFormChange({ type: value as AntiAiRule["type"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="forbidden">{uiI18n.t("typeForbidden", {ns: "antiAiRules"})}</SelectItem>
                  <SelectItem value="risk">{uiI18n.t("typeRisk", {ns: "antiAiRules"})}</SelectItem>
                  <SelectItem value="encourage">{uiI18n.t("typeEncourage", {ns: "antiAiRules"})}</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">{uiI18n.t("severity", {ns: "antiAiRules"})}</span>
              <Select value={props.form.severity} onValueChange={(value) => props.onFormChange({ severity: value as AntiAiRule["severity"] })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">{uiI18n.t("severityLow", {ns: "antiAiRules"})}</SelectItem>
                  <SelectItem value="medium">{uiI18n.t("severityMedium", {ns: "antiAiRules"})}</SelectItem>
                  <SelectItem value="high">{uiI18n.t("severityHigh", {ns: "antiAiRules"})}</SelectItem>
                </SelectContent>
              </Select>
            </label>
          </div>

          <label className="space-y-1.5 text-sm">
            <span className="font-medium">{uiI18n.t("description", {ns: "antiAiRules"})}</span>
            <textarea
              className="min-h-[76px] w-full rounded-md border bg-background p-3 text-sm"
              value={props.form.description}
              placeholder={uiI18n.t("descriptionPlaceholder", {ns: "antiAiRules"})}
              onChange={(event) => props.onFormChange({ description: event.target.value })}
            />
          </label>

          <label className="space-y-1.5 text-sm">
            <span className="font-medium">{uiI18n.t("detectionKeywords", {ns: "antiAiRules"})}</span>
            <textarea
              className="min-h-[80px] w-full rounded-md border bg-background p-3 text-sm"
              value={props.form.detectPatternsText}
              placeholder={uiI18n.t("keywordsPlaceholder", {ns: "antiAiRules"})}
              onChange={(event) => props.onFormChange({ detectPatternsText: event.target.value })}
            />
          </label>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">{uiI18n.t("generationInstruction", {ns: "antiAiRules"})}</span>
              <textarea
                className="min-h-[120px] w-full rounded-md border bg-background p-3 text-sm"
                value={props.form.promptInstruction}
                placeholder={uiI18n.t("generationInstructionPlaceholder", {ns: "antiAiRules"})}
                onChange={(event) => props.onFormChange({ promptInstruction: event.target.value })}
              />
            </label>
            <label className="space-y-1.5 text-sm">
              <span className="font-medium">{uiI18n.t("revisionSuggestion", {ns: "antiAiRules"})}</span>
              <textarea
                className="min-h-[120px] w-full rounded-md border bg-background p-3 text-sm"
                value={props.form.rewriteSuggestion}
                placeholder={uiI18n.t("revisionSuggestionPlaceholder", {ns: "antiAiRules"})}
                onChange={(event) => props.onFormChange({ rewriteSuggestion: event.target.value })}
              />
            </label>
          </div>

          <div className="grid gap-x-6 gap-y-3 rounded-lg bg-muted/30 p-4 md:grid-cols-3">
            <AntiAiToggleLine
              label={uiI18n.t("enableRule", {ns: "antiAiRules"})}
              checked={props.form.enabled}
              onCheckedChange={(checked) => props.onFormChange({ enabled: checked })}
            />
            <AntiAiToggleLine
              label={uiI18n.t("addToGlobalDefaults", {ns: "antiAiRules"})}
              checked={props.form.globalBaselineEnabled}
              onCheckedChange={(checked) => props.onFormChange({ globalBaselineEnabled: checked })}
            />
            <AntiAiToggleLine
              label={uiI18n.t("allowAutoRewrite", {ns: "antiAiRules"})}
              checked={props.form.autoRewrite}
              onCheckedChange={(checked) => props.onFormChange({ autoRewrite: checked })}
            />
          </div>
        </form>
      </AppDialogContent>
    </Dialog>
  );
}
