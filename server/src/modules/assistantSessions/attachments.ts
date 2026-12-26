import { randomUUID } from "node:crypto";
import path from "node:path";
import sharp from "sharp";
import {
  ASSISTANT_ATTACHMENT_LIMITS,
  type AssistantAttachmentInput,
  type AssistantDocumentAttachmentInput,
  type AssistantImageAttachmentInput,
  type AssistantTurnAttachmentSummary,
  type PrepareAssistantAttachmentInput,
} from "@ai-novel/shared/types/assistantEnhancements";
import { AppError } from "../../middleware/errorHandler";
import { extractDocxText } from "./docxParser";

const TEXT_EXTENSIONS = new Set([".txt", ".md", ".markdown", ".json", ".csv"]);
const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);

function isCanonicalBase64(value: string): boolean {
  const cleaned = value.replace(/\s+/g, "");
  return cleaned.length > 0 && cleaned.length % 4 === 0 && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(cleaned);
}

function decodeBase64Payload(raw: string): Buffer {
  const stripped = raw.includes(",") && raw.startsWith("data:")
    ? raw.slice(raw.indexOf(",") + 1)
    : raw;
  const normalized = stripped.replace(/\s+/g, "");
  if (!isCanonicalBase64(normalized)) {
    throw new AppError("上传文件编码无效，请重新选择文件。", 400, {
      uiMessage: { key: "serviceErrors:assistantAttachmentEncodingInvalid" },
    });
  }
  return Buffer.from(normalized, "base64");
}

function detectImageMimeByMagicBytes(buffer: Buffer): AssistantImageAttachmentInput["mimeType"] | null {
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return "image/png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (buffer.length >= 6 && buffer.toString("ascii", 0, 4) === "GIF8") {
    return "image/gif";
  }
  if (
    buffer.length >= 12
    && buffer.toString("ascii", 0, 4) === "RIFF"
    && buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

function decodeTextWithFallback(buffer: Buffer): string {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(buffer.subarray(2));
  }
  const hasUtf8Bom = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf;
  const payload = hasUtf8Bom ? buffer.subarray(3) : buffer;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(payload);
  } catch {
    try {
      return new TextDecoder("gb18030").decode(payload);
    } catch {
      return new TextDecoder("utf-8").decode(payload);
    }
  }
}

function clampChars(text: string, maxChars: number): { text: string; truncated: boolean; originalCharCount: number } {
  const originalCharCount = text.length;
  if (originalCharCount <= maxChars) {
    return { text, truncated: false, originalCharCount };
  }
  let end = maxChars;
  const last = text.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) {
    end -= 1;
  }
  return {
    text: text.slice(0, end),
    truncated: true,
    originalCharCount,
  };
}

function documentMimeForExtension(ext: string, provided?: string): string {
  if (provided?.trim()) return provided.trim().toLowerCase();
  if (ext === ".md" || ext === ".markdown") return "text/markdown";
  if (ext === ".json") return "application/json";
  if (ext === ".csv") return "text/csv";
  if (ext === ".docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return "text/plain";
}

function sanitizeFileName(name: string): string {
  const base = path.basename(name.trim()) || "attachment";
  return base.slice(0, 200);
}

export async function prepareUploadedAttachment(
  input: PrepareAssistantAttachmentInput,
): Promise<AssistantAttachmentInput> {
  const fileName = sanitizeFileName(input.fileName);
  const ext = path.extname(fileName).toLowerCase();
  const providedMime = input.mimeType?.trim().toLowerCase() || "";
  const buffer = decodeBase64Payload(input.fileBase64);
  if (buffer.byteLength === 0) {
    throw new AppError("上传文件内容为空，请重新选择文件。", 400, {
      uiMessage: { key: "serviceErrors:assistantAttachmentEmpty" },
    });
  }

  const magicImageMime = detectImageMimeByMagicBytes(buffer);
  const looksLikeImage = Boolean(magicImageMime) || IMAGE_EXTENSIONS.has(ext) || providedMime.startsWith("image/");

  if (looksLikeImage) {
    if (!magicImageMime) {
      throw new AppError("仅支持 PNG、JPEG、WebP 或 GIF 图片文件。", 400, {
        uiMessage: { key: "serviceErrors:assistantAttachmentUnsupportedType" },
      });
    }
    if (buffer.byteLength > ASSISTANT_ATTACHMENT_LIMITS.maxImageBytes) {
      throw new AppError("图片大小超过 8 MB 上限，请压缩后再上传。", 400, {
        uiMessage: { key: "serviceErrors:assistantImageTooLarge" },
      });
    }
    let normalizedBuffer: Buffer;
    let normalizedMime: AssistantImageAttachmentInput["mimeType"];
    let width: number;
    let height: number;
    let thumbnailBuffer: Buffer;
    try {
      const metadata = await sharp(buffer).metadata();
      if (
        !metadata.width
        || !metadata.height
        || metadata.width > ASSISTANT_ATTACHMENT_LIMITS.maxInputImageDimensionPx
        || metadata.height > ASSISTANT_ATTACHMENT_LIMITS.maxInputImageDimensionPx
      ) {
        throw new AppError("图片尺寸无效或过大，请缩小后重试。", 400, {
          uiMessage: { key: "serviceErrors:assistantImageInvalid" },
        });
      }
      const resized = sharp(buffer)
        .rotate()
        .resize({
          width: ASSISTANT_ATTACHMENT_LIMITS.maxImageDimensionPx,
          height: ASSISTANT_ATTACHMENT_LIMITS.maxImageDimensionPx,
          fit: "inside",
          withoutEnlargement: true,
        });
      if (magicImageMime === "image/png" || magicImageMime === "image/webp") {
        const result = magicImageMime === "image/png"
          ? await resized.png({ compressionLevel: 8 }).toBuffer({ resolveWithObject: true })
          : await resized.webp({ quality: 84 }).toBuffer({ resolveWithObject: true });
        normalizedBuffer = result.data;
        normalizedMime = magicImageMime;
        width = result.info.width;
        height = result.info.height;
      } else {
        const result = await resized.jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
        normalizedBuffer = result.data;
        normalizedMime = "image/jpeg";
        width = result.info.width;
        height = result.info.height;
      }
      thumbnailBuffer = await sharp(normalizedBuffer)
        .resize({
          width: ASSISTANT_ATTACHMENT_LIMITS.thumbnailDimensionPx,
          height: ASSISTANT_ATTACHMENT_LIMITS.thumbnailDimensionPx,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 72 })
        .toBuffer();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("无法读取该图片，请确认文件未损坏。", 400, {
        uiMessage: { key: "serviceErrors:assistantImageInvalid" },
      });
    }

    const dataUrl = `data:${normalizedMime};base64,${normalizedBuffer.toString("base64")}`;
    if (dataUrl.length > ASSISTANT_ATTACHMENT_LIMITS.maxImageDataUrlLength) {
      throw new AppError("图片大小超过上限，请压缩后再上传。", 400, {
        uiMessage: { key: "serviceErrors:assistantImageTooLarge" },
      });
    }
    const thumbnailDataUrl = `data:image/jpeg;base64,${thumbnailBuffer.toString("base64")}`;
    return {
      id: `att_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
      kind: "image",
      fileName,
      mimeType: normalizedMime,
      sizeBytes: normalizedBuffer.byteLength,
      dataUrl,
      width,
      height,
      thumbnailDataUrl,
    };
  }

  if (ext !== ".docx" && !TEXT_EXTENSIONS.has(ext)) {
    throw new AppError("暂不支持该文件格式。文档支持 TXT、MD、JSON、CSV、DOCX；图片支持 PNG、JPEG、WebP、GIF。", 400, {
      uiMessage: { key: "serviceErrors:assistantAttachmentUnsupportedType" },
    });
  }
  if (buffer.byteLength > ASSISTANT_ATTACHMENT_LIMITS.maxDocumentBytes) {
    throw new AppError("参考文档超过 5 MB 上限，请拆分或精简后再上传。", 400, {
      uiMessage: { key: "serviceErrors:assistantDocumentTooLarge" },
    });
  }

  const rawText = (ext === ".docx" ? extractDocxText(buffer) : decodeTextWithFallback(buffer))
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .trim();
  if (!rawText) {
    throw new AppError("未能从该文档中提取到可用文本。", 422, {
      uiMessage: { key: "serviceErrors:assistantAttachmentEmpty" },
    });
  }
  const clamped = clampChars(rawText, ASSISTANT_ATTACHMENT_LIMITS.maxDocumentChars);
  return {
    id: `att_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
    kind: "document",
    fileName,
    mimeType: documentMimeForExtension(ext, providedMime),
    sizeBytes: buffer.byteLength,
    textContent: clamped.text,
    charCount: clamped.text.length,
    originalCharCount: clamped.originalCharCount,
    truncated: clamped.truncated,
  };
}

export function validateTurnAttachments(attachments?: readonly AssistantAttachmentInput[] | null): {
  documents: AssistantDocumentAttachmentInput[];
  images: AssistantImageAttachmentInput[];
} {
  if (!attachments || attachments.length === 0) {
    return { documents: [], images: [] };
  }
  if (attachments.length > ASSISTANT_ATTACHMENT_LIMITS.maxAttachmentsPerTurn) {
    throw new AppError(`单轮最多附带 ${ASSISTANT_ATTACHMENT_LIMITS.maxAttachmentsPerTurn} 个附件。`, 400, {
      uiMessage: {
        key: "serviceErrors:assistantTooManyAttachments",
        params: { max: String(ASSISTANT_ATTACHMENT_LIMITS.maxAttachmentsPerTurn) },
      },
    });
  }

  const documents: AssistantDocumentAttachmentInput[] = [];
  const images: AssistantImageAttachmentInput[] = [];
  let totalDocChars = 0;

  for (const attachment of attachments) {
    if (attachment.kind === "document") {
      documents.push(attachment);
      totalDocChars += attachment.textContent.length;
    } else {
      if (!/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(attachment.dataUrl)) {
        throw new AppError("图片附件格式无效，请重新上传。", 400, {
          uiMessage: { key: "serviceErrors:assistantImageInvalid" },
        });
      }
      if (attachment.dataUrl.length > ASSISTANT_ATTACHMENT_LIMITS.maxImageDataUrlLength) {
        throw new AppError("图片大小超过上限，请压缩后再上传。", 400, {
          uiMessage: { key: "serviceErrors:assistantImageTooLarge" },
        });
      }
      images.push(attachment);
    }
  }

  if (documents.length > ASSISTANT_ATTACHMENT_LIMITS.maxDocumentsPerTurn) {
    throw new AppError(`单轮最多附带 ${ASSISTANT_ATTACHMENT_LIMITS.maxDocumentsPerTurn} 份文档。`, 400, {
      uiMessage: {
        key: "serviceErrors:assistantTooManyDocuments",
        params: { max: String(ASSISTANT_ATTACHMENT_LIMITS.maxDocumentsPerTurn) },
      },
    });
  }
  if (images.length > ASSISTANT_ATTACHMENT_LIMITS.maxImagesPerTurn) {
    throw new AppError(`单轮最多附带 ${ASSISTANT_ATTACHMENT_LIMITS.maxImagesPerTurn} 张图片。`, 400, {
      uiMessage: {
        key: "serviceErrors:assistantTooManyImages",
        params: { max: String(ASSISTANT_ATTACHMENT_LIMITS.maxImagesPerTurn) },
      },
    });
  }
  if (totalDocChars > ASSISTANT_ATTACHMENT_LIMITS.maxTotalDocumentChars) {
    throw new AppError(`单轮参考文档总字数超过 ${ASSISTANT_ATTACHMENT_LIMITS.maxTotalDocumentChars} 字上限，请精简后重试。`, 400, {
      uiMessage: {
        key: "serviceErrors:assistantDocumentCharsExceeded",
        params: { max: String(ASSISTANT_ATTACHMENT_LIMITS.maxTotalDocumentChars) },
      },
    });
  }

  return { documents, images };
}

export function toTurnAttachmentSummaries(
  attachments: readonly AssistantAttachmentInput[] | undefined,
  visionDegraded = false,
): AssistantTurnAttachmentSummary[] {
  if (!attachments || attachments.length === 0) return [];
  return attachments.map((attachment) => {
    if (attachment.kind === "document") {
      const snippet = attachment.textContent.slice(0, ASSISTANT_ATTACHMENT_LIMITS.maxExcerptChars);
      return {
        id: attachment.id,
        kind: "document",
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        charCount: attachment.charCount,
        originalCharCount: attachment.originalCharCount,
        truncated: attachment.truncated,
        excerpt: attachment.textContent.length > snippet.length ? `${snippet}…` : snippet,
      };
    }
    return {
      id: attachment.id,
      kind: "image",
      fileName: attachment.fileName,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
      width: attachment.width,
      height: attachment.height,
      thumbnailDataUrl: attachment.thumbnailDataUrl,
      ...(visionDegraded ? { visionDegraded: true } : {}),
    };
  });
}
