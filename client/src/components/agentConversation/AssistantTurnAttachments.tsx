import { AlertTriangle, FileText, Image as ImageIcon } from "lucide-react";
import type { AssistantTurnAttachmentSummary } from "@ai-novel/shared/types/assistantEnhancements";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";

export function AssistantTurnAttachments({
  attachments,
}: {
  attachments?: AssistantTurnAttachmentSummary[];
}) {
  useUiTranslation("agentConversation");
  if (!attachments?.length) return null;

  return (
    <div className="mb-1.5 flex flex-wrap justify-end gap-1.5">
      {attachments.map((item) => (
        <div
          key={item.id}
          title={item.excerpt || item.fileName}
          className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg bg-background/80 px-2 py-1 text-[11px] text-foreground/90"
        >
          {item.kind === "image" ? (
            item.thumbnailDataUrl ? (
              <img
                src={item.thumbnailDataUrl}
                alt={item.fileName}
                className="h-7 w-7 shrink-0 rounded object-cover"
              />
            ) : (
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )
          ) : (
            <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="truncate font-medium">{item.fileName}</div>
            {item.kind === "document" && typeof item.charCount === "number" ? (
              <div className="text-[10px] text-muted-foreground">
                {item.truncated
                  ? uiI18n.t("attachmentTruncatedBadge", {
                    ns: "agentConversation",
                    chars: item.charCount,
                    total: item.originalCharCount ?? item.charCount,
                  })
                  : uiI18n.t("attachmentCharsBadge", {
                    ns: "agentConversation",
                    chars: item.charCount,
                  })}
              </div>
            ) : null}
            {item.visionDegraded ? (
              <div className="flex items-center gap-1 text-[10px] text-amber-700 dark:text-amber-300">
                <AlertTriangle className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                <span>{uiI18n.t("attachmentVisionDegradedBadge", { ns: "agentConversation" })}</span>
              </div>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
