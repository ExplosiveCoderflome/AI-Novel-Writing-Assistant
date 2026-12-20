import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState } from "react";
import { AlertTriangle, ShieldAlert } from "lucide-react";
import type { PendingReviewAutoPromotionSettings } from "@/api/settings";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AppDialogContent,
  Dialog,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";
import {
  canConfirmPendingReviewAutoPromotion,
  resolvePendingReviewAutoPromotionAckText,
} from "./pendingReviewAutoPromotionUi";

function formatBaseline(value: string | null | undefined, emptyLabel: string): string {
  if (!value) {
    return emptyLabel;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(uiI18n.resolvedLanguage);
}

export function AutoDirectorPendingReviewAutoPromotionCard(props: {
  settings?: PendingReviewAutoPromotionSettings | null;
  isLoading: boolean;
  isSaving: boolean;
  onEnable: (payload: { acknowledgedRisks: boolean; confirmationText: string }) => void;
  onDisable: () => void;
}) {
  useUiTranslation("settingsPages");
  const {
    settings,
    isLoading,
    isSaving,
    onEnable,
    onDisable,
  } = props;
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [acknowledgedRisks, setAcknowledgedRisks] = useState(false);
  const [confirmationText, setConfirmationText] = useState("");
  const enabled = Boolean(settings?.enabled);
  const acknowledgementText = resolvePendingReviewAutoPromotionAckText();
  const baselineLabel = useMemo(() => formatBaseline(settings?.baselineAt, uiI18n.t("notEstablished", {ns: "settingsPages"})), [settings?.baselineAt, uiI18n.resolvedLanguage]);
  const canConfirm = canConfirmPendingReviewAutoPromotion({
    acknowledgedRisks,
    confirmationText,
    acknowledgementText,
    isSaving,
  });

  const resetDialog = () => {
    setAcknowledgedRisks(false);
    setConfirmationText("");
  };

  return (
    <>
      <Card className="min-w-0 overflow-hidden border-amber-300 bg-amber-50/35">
        <CardHeader className="flex-row items-start justify-between gap-3 space-y-0">
          <div className="min-w-0 space-y-1.5">
            <CardTitle className="flex flex-wrap items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-amber-700" aria-hidden="true" />
              {uiI18n.t("automaticallyAcceptPendingStateProposals", {ns: "settingsPages"})}</CardTitle>
            <CardDescription className={AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}>{uiI18n.t("appliesOnlyToCharacterRelationshipAndKnowledgeProposalsCreated", {ns: "settingsPages"})}</CardDescription>
          </div>
          <Switch
            checked={enabled}
            disabled={isLoading || isSaving}
            aria-label={enabled ? uiI18n.t("disableAutomaticAcceptanceOfPendingProposals", {ns: "settingsPages"}) : uiI18n.t("enableAutomaticAcceptanceOfPendingProposals", {ns: "settingsPages"})}
            onCheckedChange={(checked) => {
              if (checked) {
                setConfirmOpen(true);
                return;
              }
              onDisable();
            }}
          />
        </CardHeader>
        <CardContent className="space-y-4">
          {enabled ? (
            <div className={`flex min-w-0 items-start gap-2 rounded-md border border-amber-300 bg-amber-100/80 px-3 py-2 text-sm text-amber-950 ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>{uiI18n.t("automaticAcceptanceIsEnabledEligibleProposalsBecomeCanonicalFacts", {ns: "settingsPages"})}</div>
            </div>
          ) : null}

          <div className="grid min-w-0 gap-3 text-sm md:grid-cols-3">
            <div className="rounded-md border bg-background/80 p-3">
              <div className="text-xs text-muted-foreground">{uiI18n.t("settingStatus", {ns: "settingsPages"})}</div>
              <div className="mt-1 font-medium">{enabled ? uiI18n.t("enabled", {ns: "settingsPages"}) : uiI18n.t("closeDialog", {ns: "settingsPages"})}</div>
            </div>
            <div className="rounded-md border bg-background/80 p-3 md:col-span-2">
              <div className="text-xs text-muted-foreground">{uiI18n.t("effectiveDate", {ns: "settingsPages"})}</div>
              <div className={`mt-1 font-medium ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{baselineLabel}</div>
            </div>
          </div>

          <div className={`rounded-md border bg-background/70 p-3 text-sm text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("existingPendingProposalsAreExcludedProposalsWithUnresolvedConflicts", {ns: "settingsPages"})}</div>
        </CardContent>
      </Card>

      <Dialog
        open={confirmOpen}
        onOpenChange={(open) => {
          setConfirmOpen(open);
          if (!open) {
            resetDialog();
          }
        }}
      >
        <AppDialogContent
          title={uiI18n.t("enableAutomaticAcceptanceOfPendingProposals", {ns: "settingsPages"})}
          description={uiI18n.t("thisSettingTurnsEligiblePendingRelationshipAndKnowledgeProposals", {ns: "settingsPages"})}
          footer={(
            <>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setConfirmOpen(false);
                  resetDialog();
                }}
              >{uiI18n.t("cancelAction", {ns: "settingsPages"})}</Button>
              <Button
                type="button"
                disabled={!canConfirm}
                onClick={() => {
                  onEnable({
                    acknowledgedRisks,
                    confirmationText: confirmationText.trim(),
                  });
                  setConfirmOpen(false);
                  resetDialog();
                }}
              >
                {isSaving ? uiI18n.t("savingEllipsis", {ns: "settingsPages"}) : uiI18n.t("confirmAndEnable", {ns: "settingsPages"})}
              </Button>
            </>
          )}
        >
          <div className="space-y-4">
            <div className={`rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950 ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{uiI18n.t("onlyProposalsCreatedAfterTheEffectiveDateAreIncluded", {ns: "settingsPages"})}</div>

            <label className="flex min-w-0 items-start gap-3 rounded-md border p-3 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={acknowledgedRisks}
                onChange={(event) => setAcknowledgedRisks(event.target.checked)}
              />
              <span className={AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}>{uiI18n.t("iUnderstandThatThisFeatureAutomaticallyAcceptsEligiblePending", {ns: "settingsPages"})}</span>
            </label>

            <div className="space-y-2">
              <div className="text-sm font-medium">{uiI18n.t("enterConfirmationText", {ns: "settingsPages"})}</div>
              <Input
                value={confirmationText}
                onChange={(event) => setConfirmationText(event.target.value)}
                placeholder={acknowledgementText}
              />
              <div className={`text-xs text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}><UiText namespace="settingsPages" messageKey="enter" values={{acknowledgementText: (acknowledgementText)}} /></div>
            </div>
          </div>
        </AppDialogContent>
      </Dialog>
    </>
  );
}
