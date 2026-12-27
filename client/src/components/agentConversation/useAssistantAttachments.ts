import { useCallback, useState, type ClipboardEvent } from "react";
import {
  ASSISTANT_ATTACHMENT_LIMITS,
  type AssistantAttachmentInput,
  type AssistantImageFallbackMode,
} from "@ai-novel/shared/types/assistantEnhancements";
import { prepareAssistantAttachment } from "@/api/assistantSessions";
import { toast } from "@/components/ui/toast";
import { i18n as uiI18n } from "@/i18n";

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error(uiI18n.t("attachmentReadFailed", { ns: "agentConversation" })));
    reader.readAsDataURL(file);
  });
}

export function useAssistantAttachments() {
  const [attachments, setAttachments] = useState<AssistantAttachmentInput[]>([]);
  const [uploading, setUploading] = useState(false);
  const [imageFallbackMode, setImageFallbackMode] = useState<AssistantImageFallbackMode>("require_vision");

  const addFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (!files.length) return;
    if (attachments.length + files.length > ASSISTANT_ATTACHMENT_LIMITS.maxAttachmentsPerTurn) {
      toast.error(uiI18n.t("attachmentTooManyError", {
        ns: "agentConversation",
        max: ASSISTANT_ATTACHMENT_LIMITS.maxAttachmentsPerTurn,
      }));
      return;
    }

    setUploading(true);
    try {
      const prepared: AssistantAttachmentInput[] = [];
      for (const file of files) {
        const base64 = await readFileAsBase64(file);
        const response = await prepareAssistantAttachment({
          fileName: file.name || "pasted-image.png",
          mimeType: file.type || undefined,
          fileBase64: base64,
        });
        if (!response.success || !response.data) {
          toast.error(response.error || uiI18n.t("attachmentReadFailed", { ns: "agentConversation" }));
          continue;
        }
        prepared.push(response.data);
      }
      if (prepared.length > 0) {
        setAttachments((prev) => [...prev, ...prepared].slice(0, ASSISTANT_ATTACHMENT_LIMITS.maxAttachmentsPerTurn));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : uiI18n.t("attachmentReadFailed", { ns: "agentConversation" }));
    } finally {
      setUploading(false);
    }
  }, [attachments.length]);

  const handlePaste = useCallback((event: ClipboardEvent<HTMLElement>) => {
    const items = event.clipboardData?.items;
    if (!items?.length) return;
    const files: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
    if (files.length > 0) {
      event.preventDefault();
      void addFiles(files);
    }
  }, [addFiles]);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments([]);
    setImageFallbackMode("require_vision");
  }, []);

  const hasImages = attachments.some((item) => item.kind === "image");

  return {
    attachments,
    uploading,
    hasImages,
    imageFallbackMode,
    setImageFallbackMode,
    addFiles,
    handlePaste,
    removeAttachment,
    clearAttachments,
  };
}
