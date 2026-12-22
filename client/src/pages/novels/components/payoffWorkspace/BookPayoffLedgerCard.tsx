import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type {
  PayoffLedgerItem,
  PayoffLedgerResponse,
  StoryStateSnapshot,
} from "@ai-novel/shared/types/novel";
import CollapsibleSummary from "../CollapsibleSummary";
import { formatNumber } from "@/i18n";

interface BookPayoffLedgerCardProps {
  latestStateSnapshot?: StoryStateSnapshot | null;
  payoffLedger?: PayoffLedgerResponse | null;
}

function payoffStatusLabel(status: string): string {
  switch (status) {
    case "setup":
      return uiI18n.t("presentation.established", {ns: "novelBookPayoffLedgerCard"});
    case "hinted":
      return uiI18n.t("presentation.hinted", {ns: "novelBookPayoffLedgerCard"});
    case "pending_payoff":
      return uiI18n.t("presentation.awaitingPayoff", {ns: "novelBookPayoffLedgerCard"});
    case "paid_off":
      return uiI18n.t("presentation.paidOff", {ns: "novelBookPayoffLedgerCard"});
    case "failed":
      return uiI18n.t("presentation.noLongerActive", {ns: "novelBookPayoffLedgerCard"});
    case "overdue":
      return uiI18n.t("presentation.overdue", {ns: "novelBookPayoffLedgerCard"});
    default:
      return status || uiI18n.t("presentation.unknown", {ns: "novelBookPayoffLedgerCard"});
  }
}

function payoffStatusVariant(status: string): "default" | "secondary" | "outline" {
  switch (status) {
    case "paid_off":
      return "default";
    case "failed":
      return "secondary";
    default:
      return "outline";
  }
}

function payoffStatusTone(status: string): string {
  if (status === "overdue") {
    return "border-amber-300 bg-amber-50 text-amber-900";
  }
  if (status === "paid_off") {
    return "border-emerald-300 bg-emerald-50 text-emerald-900";
  }
  if (status === "failed") {
    return "border-slate-300 bg-slate-100 text-slate-700";
  }
  return "";
}

function formatWindow(item: PayoffLedgerItem): string {
  if (
    typeof item.targetStartChapterOrder === "number"
    && typeof item.targetEndChapterOrder === "number"
  ) {
    return uiI18n.t("presentation.chapterWindow", {ns: "novelBookPayoffLedgerCard", start: item.targetStartChapterOrder, end: item.targetEndChapterOrder});
  }
  if (typeof item.targetEndChapterOrder === "number") {
    return uiI18n.t("presentation.latestChapter", {ns: "novelBookPayoffLedgerCard", end: item.targetEndChapterOrder});
  }
  if (typeof item.targetStartChapterOrder === "number") {
    return uiI18n.t("presentation.fromChapter", {ns: "novelBookPayoffLedgerCard", start: item.targetStartChapterOrder});
  }
  return uiI18n.t("presentation.noLimit", {ns: "novelBookPayoffLedgerCard"});
}

function scopeLabel(scopeType: PayoffLedgerItem["scopeType"]): string {
  if (scopeType === "book") {
    return uiI18n.t("presentation.wholeBook", {ns: "novelBookPayoffLedgerCard"});
  }
  if (scopeType === "volume") {
    return uiI18n.t("presentation.volume", {ns: "novelBookPayoffLedgerCard"});
  }
  return uiI18n.t("presentation.chapter", {ns: "novelBookPayoffLedgerCard"});
}

function sourceSummary(item: PayoffLedgerItem): string {
  const labels = item.sourceRefs
    .map((source) => source.refLabel?.trim())
    .filter(Boolean)
    .slice(0, 3);
  return labels.length > 0 ? labels.join(" / ") : uiI18n.t("presentation.noSourceSummary", {ns: "novelBookPayoffLedgerCard"});
}

export default function BookPayoffLedgerCard(props: BookPayoffLedgerCardProps) {
  useUiTranslation("novelBookPayoffLedgerCard");
  const { latestStateSnapshot, payoffLedger } = props;
  const ledgerItems = payoffLedger?.items ?? [];
  const ledgerSummary = payoffLedger?.summary;
  const snapshotForeshadows = latestStateSnapshot?.foreshadowStates ?? [];
  const pendingForeshadows = snapshotForeshadows.filter(
    (item) => item.status !== "paid_off" && item.status !== "failed",
  );
  const paidOffForeshadows = snapshotForeshadows.filter((item) => item.status === "paid_off");
  const failedForeshadows = snapshotForeshadows.filter((item) => item.status === "failed");
  const hasCanonicalLedgerContent = ledgerItems.length > 0;
  const hasSnapshotContent = snapshotForeshadows.length > 0 || Boolean(latestStateSnapshot?.summary?.trim());

  return (
    <Card>
      <CardContent className="p-0">
        <details className="group">
          <summary className="cursor-pointer list-none p-5">
            <CollapsibleSummary
              title={uiI18n.t("bookPayoffLedger", {ns: "novelBookPayoffLedgerCard"})}
              description={uiI18n.t("expandToInspectForeshadowingAndPayoffPressureAcrossThe", {ns: "novelBookPayoffLedgerCard"})}
              collapsedLabel={uiI18n.t("presentation.expandBookLedger", {ns: "novelBookPayoffLedgerCard"})}
              expandedLabel={uiI18n.t("presentation.collapseBookLedger", {ns: "novelBookPayoffLedgerCard"})}
              meta={(
                <>
                  <Badge variant="outline"><UiText namespace="novelBookPayoffLedgerCard" messageKey="pendingValue1Number" values={{value1: (ledgerSummary?.pendingCount ?? 0)}} /></Badge>
                  <Badge variant={ledgerSummary?.urgentCount ? "secondary" : "outline"}><UiText namespace="novelBookPayoffLedgerCard" messageKey="urgentValue1Number" values={{value1: (ledgerSummary?.urgentCount ?? 0)}} /></Badge>
                  <Badge variant={ledgerSummary?.overdueCount ? "secondary" : "outline"}><UiText namespace="novelBookPayoffLedgerCard" messageKey="overdueValue1Number" values={{value1: (ledgerSummary?.overdueCount ?? 0)}} /></Badge>
                  <Badge variant="outline"><UiText namespace="novelBookPayoffLedgerCard" messageKey="paidOffValue1Number" values={{value1: (ledgerSummary?.paidOffCount ?? 0)}} /></Badge>
                </>
              )}
            />
          </summary>

          <div className="space-y-3 border-t border-border/70 px-5 pb-5 pt-4">
            <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium text-foreground">{uiI18n.t("payoffLedger", {ns: "novelBookPayoffLedgerCard"})}</div>
                <Badge variant="outline">{formatNumber(ledgerItems.length)}</Badge>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("planningWritingReviewAndRepairUseThisLedgerTo", {ns: "novelBookPayoffLedgerCard"})}</div>
              <div className="mt-3 space-y-2 text-sm">
                {hasCanonicalLedgerContent ? (
                  ledgerItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-border/70 bg-background p-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="font-medium text-foreground">{item.title}</div>
                        <Badge
                          variant={payoffStatusVariant(item.currentStatus)}
                          className={cn(payoffStatusTone(item.currentStatus))}
                        >
                          {payoffStatusLabel(item.currentStatus)}
                        </Badge>
                        <Badge variant="outline">{scopeLabel(item.scopeType)}</Badge>
                        <Badge variant="outline">{formatWindow(item)}</Badge>
                      </div>
                      <div className="mt-2 text-xs text-muted-foreground">{item.summary}</div>
                      {item.statusReason ? (
                        <div className="mt-1.5 rounded-md bg-muted/40 px-2.5 py-1.5 text-xs text-foreground/80">
                          {item.statusReason}
                        </div>
                      ) : null}
                      <div className="mt-2 grid gap-2 text-xs text-muted-foreground sm:grid-cols-3">
                        <div><UiText namespace="novelBookPayoffLedgerCard" messageKey="lastAddressedValue1" values={{value1: (typeof item.lastTouchedChapterOrder === "number"
                            ? uiI18n.t("chapterLasttouchedchapterorderNumber", {ns: "novelBookPayoffLedgerCard", lastTouchedChapterOrder: uiTextValue((item.lastTouchedChapterOrder), "template")})
                            : uiI18n.t("none", {ns: "novelBookPayoffLedgerCard"}))}} /></div>
                        <div><UiText namespace="novelBookPayoffLedgerCard" messageKey="sourcesValue1" values={{value1: (sourceSummary(item))}} /></div>
                        <div><UiText namespace="novelBookPayoffLedgerCard" messageKey="riskSignalsValue1" values={{value1: (item.riskSignals.length > 0
                            ? ` ${item.riskSignals
                              .slice(0, 2)
                              .map((signal) => signal.summary)
                              .join("；")}`
                            : (" " + uiI18n.t("none", {ns: "novelBookPayoffLedgerCard"})))}} /></div>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="rounded-lg border border-dashed border-border/70 bg-background p-3 text-xs text-muted-foreground">{uiI18n.t("noPayoffLedgerIsAvailableAddPlanningOrStory", {ns: "novelBookPayoffLedgerCard"})}</div>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium text-foreground">{uiI18n.t("latestBookState", {ns: "novelBookPayoffLedgerCard"})}</div>
                <Badge variant="outline">{formatNumber(snapshotForeshadows.length)}</Badge>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("useTheLatestStateAcrossTheBookToAssess", {ns: "novelBookPayoffLedgerCard"})}</div>
              {latestStateSnapshot?.summary ? (
                <div className="mt-3 rounded-lg border border-border/70 bg-background p-3 text-xs text-muted-foreground">
                  {latestStateSnapshot.summary}
                </div>
              ) : null}
              <div className="mt-3 space-y-3 text-sm">
                {hasSnapshotContent ? (
                  <>
                    <div className="space-y-2">
                      <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("needsFollowUp", {ns: "novelBookPayoffLedgerCard"})}</div>
                      {pendingForeshadows.length > 0 ? (
                        pendingForeshadows.slice(0, 5).map((item) => (
                          <div
                            key={item.id}
                            className="rounded-lg border border-border/70 bg-background p-3"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <div className="font-medium text-foreground">{item.title}</div>
                              <Badge variant={payoffStatusVariant(item.status)}>
                                {payoffStatusLabel(item.status)}
                              </Badge>
                            </div>
                            {item.summary ? (
                              <div className="mt-1 text-xs text-muted-foreground">{item.summary}</div>
                            ) : null}
                          </div>
                        ))
                      ) : (
                        <div className="rounded-lg border border-dashed border-border/70 bg-background p-3 text-xs text-muted-foreground">{uiI18n.t("noForeshadowingNeedsFollowUp", {ns: "novelBookPayoffLedgerCard"})}</div>
                      )}
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="rounded-lg border border-border/70 bg-background p-3">
                        <div className="text-xs text-muted-foreground">{uiI18n.t("paidOff", {ns: "novelBookPayoffLedgerCard"})}</div>
                        <div className="mt-1 text-lg font-semibold text-foreground">
                          {formatNumber(paidOffForeshadows.length)}
                        </div>
                      </div>
                      <div className="rounded-lg border border-border/70 bg-background p-3">
                        <div className="text-xs text-muted-foreground">{uiI18n.t("noLongerActive", {ns: "novelBookPayoffLedgerCard"})}</div>
                        <div className="mt-1 text-lg font-semibold text-foreground">
                          {formatNumber(failedForeshadows.length)}
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="rounded-lg border border-dashed border-border/70 bg-background p-3 text-xs text-muted-foreground">{uiI18n.t("noForeshadowingSnapshotYetGenerateOrReviewChaptersTo", {ns: "novelBookPayoffLedgerCard"})}</div>
                )}
              </div>
            </div>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
