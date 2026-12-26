import { HumanMessage } from "@langchain/core/messages";

export interface PromptDocumentAttachment {
  fileName: string;
  textContent: string;
  charCount: number;
  originalCharCount?: number;
  truncated?: boolean;
}

export interface PromptImageAttachment {
  fileName: string;
  mimeType: string;
  dataUrl: string;
}

export function formatConversationSummaryBlock(
  summary: string | null | undefined,
  isEnglish = false,
): string {
  const trimmed = summary?.trim();
  if (!trimmed) return "";
  const heading = isEnglish
    ? "=== Earlier Conversation Summary ==="
    : "=== 较早对话压缩摘要 ===";
  return `${heading}\n${trimmed}`;
}

export function formatDocumentAttachmentsBlock(
  documents: readonly PromptDocumentAttachment[] | undefined,
  isEnglish = false,
): string {
  if (!documents || documents.length === 0) return "";
  const heading = isEnglish
    ? "=== Uploaded Reference Documents ==="
    : "=== 作者上传的参考文档 ===";
  const body = documents.map((doc, index) => {
    const metaParts = [
      isEnglish ? `${doc.charCount} chars` : `${doc.charCount} 字`,
      doc.truncated
        ? (isEnglish
          ? `truncated from ${doc.originalCharCount ?? doc.charCount} chars`
          : `原文 ${doc.originalCharCount ?? doc.charCount} 字，已按上限截取`)
        : null,
    ].filter(Boolean).join(", ");
    return [
      `[${index + 1}] ${doc.fileName} (${metaParts})`,
      doc.textContent.trim(),
    ].join("\n");
  }).join("\n\n---\n\n");
  return `${heading}\n${body}`;
}

export function buildHumanMessageWithAttachments(
  text: string,
  images?: readonly PromptImageAttachment[],
): HumanMessage {
  if (!images || images.length === 0) {
    return new HumanMessage(text);
  }
  return new HumanMessage({
    content: [
      { type: "text", text },
      ...images.map((image) => ({
        type: "image_url" as const,
        image_url: { url: image.dataUrl },
      })),
    ],
  });
}
