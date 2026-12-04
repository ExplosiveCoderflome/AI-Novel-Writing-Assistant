import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMutation } from "@tanstack/react-query";
import { BookOpen, Download } from "lucide-react";
import { Link } from "react-router-dom";
import type { NovelBookCompletion } from "@ai-novel/shared/types/director/bookProgress";
import { downloadNovelExport } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";

interface NovelBookDeliveryActionsProps {
  novelId: string;
  title: string;
  completion?: NovelBookCompletion | null;
  allowDraftExport?: boolean;
  onFinalReview?:()=>void;
}

export default function NovelBookDeliveryActions({
  novelId,
  title,
  completion,
  allowDraftExport = false,
  onFinalReview,
}: NovelBookDeliveryActionsProps) {
  useUiTranslation("novelBookDeliveryActions");
  const download = useMutation({
    mutationFn: () => downloadNovelExport(novelId, "txt", "full", title),
    onSuccess: ({ blob, fileName }) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    },
    onError: () => toast.error(uiI18n.t("presentation.exportFailedPleaseTryAgainLater", {ns: "novelBookDeliveryActions"})),
  });
  const firstChapterId = completion?.status === "completed" ? completion.firstChapterId : null;
  if (!firstChapterId && !allowDraftExport) return null;

  return (
    <div className="flex flex-wrap items-center gap-2">
      {firstChapterId ? (
        <span role="status" className="text-sm font-medium text-success"><UiText namespace="novelBookDeliveryActions" messageKey="bookCompleteCompletedchaptersNumberChapters" values={{completedChapters: (completion?.completedChapters)}} /></span>
      ) : null}
      {firstChapterId && onFinalReview ? <Button size="sm" onClick={onFinalReview}>{uiI18n.t("finalReviewTitle", {ns: "novelBookDeliveryActions"})}</Button> : firstChapterId && completion?.finalReviewRoute ? <Button asChild size="sm"><Link to={completion.finalReviewRoute}>{uiI18n.t("finalReviewTitle", {ns: "novelBookDeliveryActions"})}</Link></Button> : <Button variant={firstChapterId ? "default" : "outline"} size="sm" onClick={() => download.mutate()} disabled={download.isPending}>
        <Download className="h-4 w-4" aria-hidden="true" />
        {download.isPending ? uiI18n.t("exporting", {ns: "novelBookDeliveryActions"}) : firstChapterId ? uiI18n.t("exportFullBook", {ns: "novelBookDeliveryActions"}) : uiI18n.t("exportCurrentDraft", {ns: "novelBookDeliveryActions"})}
      </Button>}
      {firstChapterId ? (
        <Button asChild variant="outline" size="sm">
          <Link to={`/novels/${encodeURIComponent(novelId)}/preview?${new URLSearchParams({ chapterId: firstChapterId })}`}>
            <BookOpen className="h-4 w-4" aria-hidden="true" /> {(" " + uiI18n.t("readFromChapterOne", {ns: "novelBookDeliveryActions"}))}</Link>
        </Button>
      ) : null}
    </div>
  );
}
