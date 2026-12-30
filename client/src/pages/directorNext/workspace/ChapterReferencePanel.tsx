import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useEffect } from "react";
import { AlertTriangle, BookOpenCheck, Compass, ShieldAlert, X } from "lucide-react";
import type { ChapterContractPreview as Preview } from "@ai-novel/shared/types/director/chapterContract/preview";
import type { VolumeChapterPlan } from "@ai-novel/shared/types/novel";
import { Button } from "@/components/ui/button";

export interface ChapterReferencePanelProps {
  plan?: VolumeChapterPlan | null;
  preview?: Preview | null;
  loading?: boolean;
  error?: boolean;
  closeOnEscape?: boolean;
  onClose: () => void;
}

export interface ChapterReferencePanelBodyProps {
  plan?: VolumeChapterPlan | null;
  preview?: Preview | null;
  loading?: boolean;
  error?: boolean;
}

function ReferenceField({ label, value, emphasize = false }: { label: string; value?: string | null; emphasize?: boolean }) {
  if (!value?.trim()) return null;
  return (
    <div className="space-y-1">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className={emphasize ? "whitespace-pre-wrap break-words text-sm font-medium leading-6 text-foreground" : "whitespace-pre-wrap break-words text-sm leading-6 text-foreground/85"}>
        {value.trim()}
      </dd>
    </div>
  );
}

function ReferenceList({ label, items }: { label: string; items?: string[] }) {
  const valid = items?.map((item) => item.trim()).filter(Boolean) ?? [];
  if (valid.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd>
        <ul className="space-y-1.5">
          {valid.map((item, index) => (
            <li key={`${label}-${index}`} className="flex items-start gap-2 text-sm leading-6 text-foreground/85">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-warning/80" aria-hidden="true" />
              <span className="min-w-0 whitespace-pre-wrap break-words">{item}</span>
            </li>
          ))}
        </ul>
      </dd>
    </div>
  );
}

export function ChapterReferencePanelBody({
  plan,
  preview,
  loading = false,
  error = false,
}: ChapterReferencePanelBodyProps) {
  useUiTranslation("directorNext");

  const objective = preview?.chapterMission.objective?.trim() || plan?.purpose?.trim() || null;
  const summary = preview?.chapterMission.summary?.trim() || plan?.summary?.trim() || null;
  const exclusiveEvent = preview?.chapterBoundary?.exclusiveEvent?.trim() || plan?.exclusiveEvent?.trim() || null;
  const entryState = preview?.chapterBoundary?.entryState?.trim() || null;
  const endingState = preview?.chapterBoundary?.endingState?.trim() || plan?.endingState?.trim() || null;
  const nextEntryState = preview?.chapterBoundary?.nextChapterEntryState?.trim() || null;
  const doNotCross = preview?.chapterBoundary?.doNotCross ?? [];
  const protectedReveals = preview?.chapterBoundary?.protectedReveals ?? [];

  const hasCore = Boolean(objective || summary || exclusiveEvent);
  const hasFlow = Boolean(entryState || endingState || nextEntryState);
  const hasGuardrails = doNotCross.some((item) => item.trim()) || protectedReveals.some((item) => item.trim());
  const hasAnyContent = hasCore || hasFlow || hasGuardrails;

  return (
    <div className="space-y-5">
      {preview?.needsSync ? (
        <div role="status" className="flex items-start gap-2.5 rounded-lg bg-warning/10 p-3 text-xs leading-5 text-foreground">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
          <p className="min-w-0">{uiI18n.t("chapterContractStale", { ns: "directorNext" })}</p>
        </div>
      ) : null}

      {loading && !hasAnyContent ? (
        <p className="py-4 text-xs text-muted-foreground">{uiI18n.t("chapterContractLoading", { ns: "directorNext" })}</p>
      ) : null}

      {error && !hasAnyContent ? (
        <p role="status" className="py-4 text-sm text-muted-foreground">{uiI18n.t("chapterContractReadFailed", { ns: "directorNext" })}</p>
      ) : null}

      {!loading && !error && !hasAnyContent ? (
        <p className="py-4 text-sm leading-6 text-muted-foreground">
          {uiI18n.t("chapterReferenceEmpty", { ns: "directorNext" })}
        </p>
      ) : null}

      {hasCore ? (
        <section className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <Compass className="size-3.5" aria-hidden="true" />
            {uiI18n.t("chapterReferenceSectionCore", { ns: "directorNext" })}
          </div>
          <dl className="space-y-3 rounded-lg bg-muted/35 p-3.5">
            <ReferenceField label={uiI18n.t("contractFieldObjective", { ns: "directorNext" })} value={objective} emphasize />
            <ReferenceField label={uiI18n.t("contractFieldSummary", { ns: "directorNext" })} value={summary} />
            <ReferenceField label={uiI18n.t("contractFieldExclusiveEvent", { ns: "directorNext" })} value={exclusiveEvent} />
          </dl>
        </section>
      ) : null}

      {hasFlow ? (
        <section className="space-y-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {uiI18n.t("chapterReferenceSectionFlow", { ns: "directorNext" })}
          </div>
          <dl className="space-y-3 border-l-2 border-border/70 pl-3.5">
            <ReferenceField label={uiI18n.t("contractFieldEntryState", { ns: "directorNext" })} value={entryState} />
            <ReferenceField label={uiI18n.t("contractFieldEndingState", { ns: "directorNext" })} value={endingState} />
            <ReferenceField label={uiI18n.t("contractFieldNextEntryState", { ns: "directorNext" })} value={nextEntryState} />
          </dl>
        </section>
      ) : null}

      {hasGuardrails ? (
        <section className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            <ShieldAlert className="size-3.5 text-warning" aria-hidden="true" />
            {uiI18n.t("chapterReferenceSectionGuardrails", { ns: "directorNext" })}
          </div>
          <dl className="space-y-3 rounded-lg bg-muted/30 p-3.5">
            <ReferenceList label={uiI18n.t("contractFieldDoNotCross", { ns: "directorNext" })} items={doNotCross} />
            <ReferenceList label={uiI18n.t("contractFieldProtectedReveals", { ns: "directorNext" })} items={protectedReveals} />
          </dl>
        </section>
      ) : null}

      <p className="border-t border-border/50 pt-3 text-xs leading-5 text-muted-foreground">
        {uiI18n.t("chapterContractHelp", { ns: "directorNext" })}
      </p>
    </div>
  );
}

export function ChapterReferencePanel({
  plan,
  preview,
  loading = false,
  error = false,
  closeOnEscape = true,
  onClose,
}: ChapterReferencePanelProps) {
  useUiTranslation("directorNext");

  useEffect(() => {
    if (!closeOnEscape) {
      return undefined;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [closeOnEscape, onClose]);

  return (
    <aside
      aria-label={uiI18n.t("chapterReferencePanelTitle", { ns: "directorNext" })}
      className="app-page-enter flex h-full min-h-0 w-full flex-col border-l border-border/60 bg-background/95 backdrop-blur-sm [@container_(min-width:56rem)]:bg-muted/15"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <BookOpenCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <h3 className="truncate text-sm font-semibold text-foreground">
            {uiI18n.t("chapterReferencePanelTitle", { ns: "directorNext" })}
          </h3>
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            {uiI18n.t("chapterReferenceReadOnlyBadge", { ns: "directorNext" })}
          </span>
        </div>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={uiI18n.t("chapterReferenceClose", { ns: "directorNext" })}
          onClick={onClose}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4">
        <ChapterReferencePanelBody
          plan={plan}
          preview={preview}
          loading={loading}
          error={error}
        />
      </div>
    </aside>
  );
}
