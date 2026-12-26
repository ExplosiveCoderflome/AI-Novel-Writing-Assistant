import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import { ManuscriptReviewPanel } from "./ManuscriptReviewPanel";

interface ManuscriptReviewDialogProps {
  open: boolean;
  novelId: string;
  currentChapterOrder?: number | null;
  onClose: () => void;
  onDiscussChapter?: (chapterOrder: number) => void;
  onHandoffToBookEdit?: (prompt: string) => void;
}

export function ManuscriptReviewDialog({
  open,
  novelId,
  currentChapterOrder = null,
  onClose,
  onDiscussChapter,
  onHandoffToBookEdit,
}: ManuscriptReviewDialogProps) {
  const { t } = useTranslation("directorNext");
  if (!open) return null;
  return (
    <Dialog open onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <AppDialogContent
        title={t("readerStudio.manuscriptReview.dialogTitle")}
        description={t("readerStudio.manuscriptReview.dialogDescription")}
        className="lg:max-h-[88dvh] lg:max-w-4xl"
        bodyClassName="overflow-y-auto"
      >
        <ManuscriptReviewPanel
          novelId={novelId}
          sourcePage="reader"
          currentChapterOrder={currentChapterOrder}
          onDiscussChapter={(order) => {
            onDiscussChapter?.(order);
            onClose();
          }}
          onHandoffToBookEdit={onHandoffToBookEdit ? (prompt) => {
            onHandoffToBookEdit(prompt);
            onClose();
          } : undefined}
        />
      </AppDialogContent>
    </Dialog>
  );
}
