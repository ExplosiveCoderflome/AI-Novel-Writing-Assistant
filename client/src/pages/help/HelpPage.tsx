import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";

import {
  BookOpenText,
  Check,
  CheckCircle2,
  Circle,
  CircleAlert,
  Compass,
  Database,
  Image,
  Loader2,
  RefreshCw,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import { Link } from "react-router-dom";
import type { FirstNovelMilestone } from "@ai-novel/shared/types/onboarding";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isDemoRouteAvailable, useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { FirstNovelAction } from "@/components/onboarding/FirstNovelAction";
import { useFirstNovelJourney } from "@/components/onboarding/useFirstNovelJourney";
import { cn } from "@/lib/utils";

const OPTIONAL_ICONS = {
  knowledge: Database,
  style: WandSparkles,
  image: Image,
} as const;

function MilestoneIcon({ milestone, index }: { milestone: FirstNovelMilestone; index: number }) {
  useUiTranslation("help");
  if (milestone.status === "completed") {
    return <Check className="h-4 w-4" />;
  }
  if (milestone.status === "attention") {
    return <CircleAlert className="h-4 w-4" />;
  }
  if (milestone.status === "pending") {
    return <Circle className="h-3.5 w-3.5" />;
  }
  return <span className="text-xs font-semibold">{index + 1}</span>;
}

export default function HelpPage() {
  useUiTranslation("help");
  const { query: journeyQuery, journey } = useFirstNovelJourney();
  const demo = useDemoSession();

  if (journeyQuery.isPending) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {(" " + uiI18n.t("organizingCreativeRoute", {ns: "help"}))}</div>
    );
  }
  if (!journey) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-xl flex-col items-center justify-center gap-4 text-center">
        <CircleAlert className="h-10 w-10 text-amber-600" />
        <div>
          <h1 className="text-xl font-semibold">{uiI18n.t("progressUnavailableTitle", {ns: "help"})}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{uiI18n.t("progressUnavailableDescription", {ns: "help"})}</p>
        </div>
        <Button variant="outline" onClick={() => void journeyQuery.refetch()}><RefreshCw className="h-4 w-4" /> {(" " + uiI18n.t("reloadButton", {ns: "help"}))}</Button>
      </div>
    );
  }

  const enhancements = journey.optionalEnhancements.filter((item) => !demo || isDemoRouteAvailable(item.route));
  const currentStep = journey.milestones.findIndex((step) => step.key === journey.currentMilestone) + 1;

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <section className="relative overflow-hidden rounded-3xl bg-[#122033] px-6 py-7 text-white shadow-[0_24px_70px_rgba(15,23,42,0.20)] sm:px-8 sm:py-9">
        <div className="absolute -right-24 -top-32 h-80 w-80 rounded-full bg-sky-400/15 blur-3xl" />
        <div className="relative grid gap-8 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-end">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="border-white/15 bg-white/10 text-sky-100 hover:bg-white/10">{uiI18n.t("creationGuideBadge", {ns: "help"})}</Badge>
              <Badge className="border-white/15 bg-white/10 text-slate-200 hover:bg-white/10">
                {journey.graduated ? uiI18n.t("workReadable", {ns: "help"}) : uiI18n.t("stepProgress", {ns: "help", value1: uiTextValue((currentStep), "template"), totalCount: uiTextValue((journey.totalCount), "template")})}
              </Badge>
            </div>
            <h1 className="mt-5 max-w-3xl text-3xl font-semibold leading-tight tracking-normal sm:text-4xl">{localizeMessage(journey.headlineUiMessage, journey.headline)}</h1>
            <p className="mt-4 max-w-3xl text-sm leading-7 text-slate-300">{localizeMessage(journey.descriptionUiMessage, journey.description)}</p>
            <div className="mt-6 border-l border-sky-300/70 pl-4">
              <div className="text-xs font-medium uppercase tracking-[0.12em] text-sky-200">{uiI18n.t("whyRecommendStep", {ns: "help"})}</div>
              <p className="mt-2 text-sm leading-6 text-slate-300">{localizeMessage(journey.reasonUiMessage, journey.reason)}</p>
            </div>
          </div>
          <div className="space-y-3">
            <FirstNovelAction action={journey.primaryAction} />
            {journey.novel ? (
              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <div className="text-xs text-slate-400">{uiI18n.t("currentWork", {ns: "help"})}</div>
                <div className="mt-1 truncate font-semibold">{journey.novel.title}</div>
                <div className="mt-1 text-xs text-slate-300">{journey.novel.narrativeForm === "short_story" ? uiI18n.t("shortStoryCreation", {ns: "help"}) : journey.novel.creationExperience === "simple" ? uiI18n.t("simpleCreation", {ns: "help"}) : uiI18n.t("advancedWorkspace", {ns: "help"})}</div>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <Card className="overflow-hidden">
        <CardHeader className="border-b bg-muted/15">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2"><Compass className="h-5 w-5 text-primary" /> {(" " + uiI18n.t("firstBookRoute", {ns: "help"}))}</CardTitle>
              <p className="mt-2 text-sm text-muted-foreground">{uiI18n.t("journeyNextStep", {ns: "help"})}</p>
            </div>
            <div className="text-sm font-medium text-muted-foreground"><UiText namespace="help" messageKey="completedProgress" values={{completedCount: (journey.completedCount), totalCount: (journey.totalCount)}} /></div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <ol>
            {journey.milestones.map((milestone, index) => (
              <li
                key={milestone.key}
                className={cn(
                  "grid gap-3 border-b px-5 py-4 last:border-b-0 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] sm:items-center sm:px-6",
                  milestone.status === "current" && "bg-primary/[0.04]",
                  milestone.status === "attention" && "bg-amber-50/70",
                )}
              >
                <span className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full border",
                  milestone.status === "completed" && "border-emerald-500 bg-emerald-500 text-white",
                  milestone.status === "current" && "border-primary bg-primary text-primary-foreground",
                  milestone.status === "attention" && "border-amber-500 bg-amber-500 text-white",
                  milestone.status === "pending" && "text-muted-foreground",
                )}>
                  <MilestoneIcon milestone={milestone} index={index} />
                </span>
                <div className="min-w-0">
                  <div className="font-semibold">{localizeMessage(milestone.titleUiMessage, milestone.title)}</div>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">{localizeMessage(milestone.descriptionUiMessage, milestone.description)}</p>
                </div>
                <div className="pl-12 text-xs sm:pl-0 sm:text-right">
                  {milestone.resultSummary ? (
                    <span className="inline-flex max-w-56 rounded-full bg-muted px-3 py-1.5 text-muted-foreground">{localizeMessage(milestone.resultSummaryUiMessage, milestone.resultSummary)}</span>
                  ) : milestone.status === "current" ? (
                    <Badge>{uiI18n.t("currentStep", {ns: "help"})}</Badge>
                  ) : milestone.status === "attention" ? (
                    <Badge variant="destructive">{uiI18n.t("needsAttention", {ns: "help"})}</Badge>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      {enhancements.length > 0 && <section>
        <div className="mb-3">
          <h2 className="text-lg font-semibold">{uiI18n.t("optionalEnhancements", {ns: "help"})}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{uiI18n.t("enhancementEntry", {ns: "help"})}</p>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          {enhancements.map((item) => {
            const Icon = OPTIONAL_ICONS[item.key];
            return (
              <Link key={item.key} to={item.route} className="group rounded-2xl border bg-background p-5 transition hover:border-primary/35 hover:bg-primary/[0.025]">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-muted text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="mt-4 font-semibold">{localizeMessage(item.titleUiMessage, item.title)}</div>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">{localizeMessage(item.descriptionUiMessage, item.description)}</p>
              </Link>
            );
          })}
        </div>
      </section>}

      {journey.graduated ? (
        <section className="flex flex-col gap-4 rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-6 w-6 text-emerald-700" />
            <div>
              <div className="font-semibold text-emerald-950">{uiI18n.t("firstBookRouteCompleted", {ns: "help"})}</div>
              <p className="mt-1 text-sm leading-6 text-emerald-900/75">{uiI18n.t("routeCompletedDescription", {ns: "help"})}</p>
            </div>
          </div>
          <Button variant="outline" asChild><Link to="/novels"><BookOpenText className="h-4 w-4" /> {(" " + uiI18n.t("viewAllNovels", {ns: "help"}))}</Link></Button>
        </section>
      ) : (
        <section className="rounded-2xl border border-primary/15 bg-primary/[0.035] p-5">
          <div className="flex items-start gap-3">
            <Sparkles className="mt-0.5 h-5 w-5 text-primary" />
            <div>
              <div className="font-semibold">{uiI18n.t("noNeedToLearnAll", {ns: "help"})}</div>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("followRecommendedAction", {ns: "help"})}</p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
