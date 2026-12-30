import { useRef } from "react";
import { AlertTriangle, FileText, Image as ImageIcon, Loader2, Paperclip, X } from "lucide-react";
import type {
  AssistantAttachmentInput,
  AssistantImageFallbackMode,
  AssistantVisionCapability,
} from "@ai-novel/shared/types/assistantEnhancements";
import { Button } from "@/components/ui/button";
import { getLocale, i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";

const ACCEPT_ATTR = ".txt,.md,.markdown,.json,.csv,.docx,image/png,image/jpeg,image/webp,image/gif";

export function AssistantAttachmentBar({
  attachments,
  uploading,
  disabled,
  visionCapability,
  imageFallbackMode,
  onImageFallbackModeChange,
  onFilesSelected,
  onRemove,
  compact = false,
}: {
  attachments: AssistantAttachmentInput[];
  uploading: boolean;
  disabled?: boolean;
  visionCapability?: AssistantVisionCapability | null;
  imageFallbackMode: AssistantImageFallbackMode;
  onImageFallbackModeChange: (mode: AssistantImageFallbackMode) => void;
  onFilesSelected: (files: FileList) => void;
  onRemove: (id: string) => void;
  compact?: boolean;
}) {
  useUiTranslation("agentConversation");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hasImages = attachments.some((item) => item.kind === "image");
  const modelDisplay = visionCapability?.provider && visionCapability?.model
    ? `${visionCapability.provider}/${visionCapability.model}`
    : (visionCapability?.model || visionCapability?.provider || uiI18n.t("visionCurrentModelFallback", { ns: "agentConversation" }));
  const isZhLocale = getLocale().startsWith("zh");
  const localizedReason = visionCapability?.reasonUiMessage
    ? localizeMessage(
      {
        ...visionCapability.reasonUiMessage,
        fallback: isZhLocale ? visionCapability.reasonUiMessage.fallback : undefined,
      },
      "",
    )
    : "";
  const visionReasonText = localizedReason
    || (isZhLocale ? visionCapability?.reason?.trim() ?? "" : "");
  const visionBadgeClass = visionCapability?.state === "supported"
    ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300"
    : visionCapability?.state === "unsupported"
      ? "rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground"
      : "rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] text-amber-800 dark:text-amber-300";
  const visionBadgeKey = visionCapability?.state === "supported"
    ? "visionSupportedBadge"
    : visionCapability?.state === "unsupported"
      ? "visionUnsupportedBadge"
      : "visionUnknownBadge";

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          className="hidden"
          onChange={(event) => {
            if (event.target.files?.length) {
              onFilesSelected(event.target.files);
            }
            event.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
          title={compact
            ? [
              uiI18n.t("attachmentHint", { ns: "agentConversation" }),
              visionCapability ? `${uiI18n.t(visionBadgeKey, { ns: "agentConversation" })}${visionReasonText ? ` · ${visionReasonText}` : ""}` : "",
            ].filter(Boolean).join(" | ")
            : undefined}
          className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
        >
          {uploading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Paperclip className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>
            {uploading
              ? uiI18n.t("attachmentUploading", { ns: "agentConversation" })
              : uiI18n.t("attachmentUploadButton", { ns: "agentConversation" })}
          </span>
        </Button>
        {!compact && visionCapability ? (
          <span
            className={visionBadgeClass}
            title={visionReasonText || undefined}
          >
            {uiI18n.t(visionBadgeKey, { ns: "agentConversation" })}
          </span>
        ) : null}
        {!compact ? (
          <span className="truncate text-[10px] text-muted-foreground/80">
            {uiI18n.t("attachmentHint", { ns: "agentConversation" })}
          </span>
        ) : null}
      </div>

      {attachments.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {attachments.map((item) => (
            <div
              key={item.id}
              className="inline-flex max-w-[240px] items-center gap-1.5 rounded-lg bg-muted/60 px-2 py-1 text-xs"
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
              <div className="min-w-0 flex-1">
                <div className="truncate text-[11px] font-medium text-foreground">{item.fileName}</div>
                {item.kind === "document" ? (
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
              </div>
              <button
                type="button"
                aria-label={uiI18n.t("attachmentRemove", { ns: "agentConversation" })}
                onClick={() => onRemove(item.id)}
                className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {hasImages && visionCapability?.state === "unsupported" ? (
        <div
          role="status"
          className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {visionReasonText || uiI18n.t("visionUnsupportedBanner", { ns: "agentConversation", model: modelDisplay })}
            </span>
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-primary"
              checked={imageFallbackMode === "strip_images"}
              onChange={(event) =>
                onImageFallbackModeChange(event.target.checked ? "strip_images" : "require_vision")
              }
            />
            <span>{uiI18n.t("visionFallbackCheckbox", { ns: "agentConversation" })}</span>
          </label>
        </div>
      ) : null}

      {hasImages && visionCapability?.state === "unknown" ? (
        <div
          role="status"
          className="space-y-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              {visionReasonText || uiI18n.t("visionUnknownBanner", { ns: "agentConversation", model: modelDisplay })}
            </span>
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-primary"
              checked={imageFallbackMode === "strip_images"}
              onChange={(event) =>
                onImageFallbackModeChange(event.target.checked ? "strip_images" : "require_vision")
              }
            />
            <span>{uiI18n.t("visionFallbackCheckbox", { ns: "agentConversation" })}</span>
          </label>
        </div>
      ) : null}
    </div>
  );
}
