import { inflateRawSync } from "node:zlib";
import { AppError } from "../../middleware/errorHandler";

const EOCD_SIGNATURE = 0x06054b50;
const CD_FILE_HEADER_SIGNATURE = 0x02014b50;
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const MAX_XML_BYTES = 10 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 120;

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_match, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlToPlainText(xml: string): string {
  const withBreaks = xml
    .replace(/<w:tab(?:\s[^>]*)?\/>/gi, "\t")
    .replace(/<w:br(?:\s[^>]*)?\/>/gi, "\n")
    .replace(/<w:cr(?:\s[^>]*)?\/>/gi, "\n")
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<\/w:tc>/gi, "\t")
    .replace(/<[^>]+>/g, "");
  return decodeXmlEntities(withBreaks)
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function findEocdOffset(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 65_557);
  for (let offset = buffer.length - 22; offset >= minOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      return offset;
    }
  }
  return -1;
}

function invalidDocxError(): AppError {
  return new AppError("无法解析该 DOCX 文件，请确认文件未损坏且未加密。", 422, {
    uiMessage: { key: "serviceErrors:assistantDocxParseFailed" },
  });
}

/**
 * Extracts plain text from `word/document.xml` inside a `.docx` ZIP archive
 * using only Node built-in `zlib`, with strict size and zip-bomb guards.
 */
export function extractDocxText(buffer: Buffer): string {
  if (buffer.length < 22 || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw invalidDocxError();
  }
  const eocdOffset = findEocdOffset(buffer);
  if (eocdOffset < 0) {
    throw invalidDocxError();
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > buffer.length) {
    throw invalidDocxError();
  }

  let cursor = cdOffset;
  let documentXmlBuffer: Buffer | null = null;

  for (let i = 0; i < totalEntries && cursor + 46 <= buffer.length; i += 1) {
    if (buffer.readUInt32LE(cursor) !== CD_FILE_HEADER_SIGNATURE) {
      throw invalidDocxError();
    }
    const generalPurposeFlags = buffer.readUInt16LE(cursor + 8);
    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const fileNameStart = cursor + 46;
    const fileNameEnd = fileNameStart + fileNameLength;
    if (fileNameEnd > buffer.length) {
      throw invalidDocxError();
    }
    const entryName = buffer.toString("utf8", fileNameStart, fileNameEnd);
    cursor = fileNameEnd + extraLength + commentLength;

    if (entryName !== "word/document.xml") continue;
    if ((generalPurposeFlags & 0x01) !== 0) {
      throw invalidDocxError();
    }
    if (uncompressedSize > MAX_XML_BYTES) {
      throw new AppError("DOCX 文档解压后内容过大，请精简后重试。", 422, {
        uiMessage: { key: "serviceErrors:assistantDocxTooLarge" },
      });
    }
    if (compressedSize > 0 && uncompressedSize / compressedSize > MAX_COMPRESSION_RATIO) {
      throw new AppError("DOCX 文档压缩比异常，已拒绝解析。", 422, {
        uiMessage: { key: "serviceErrors:assistantDocxTooLarge" },
      });
    }
    if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_HEADER_SIGNATURE) {
      throw invalidDocxError();
    }
    const localNameLength = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buffer.length) {
      throw invalidDocxError();
    }
    const compressedSlice = buffer.subarray(dataStart, dataEnd);
    try {
      if (compressionMethod === 0) {
        documentXmlBuffer = compressedSlice;
      } else if (compressionMethod === 8) {
        documentXmlBuffer = inflateRawSync(compressedSlice, { maxOutputLength: MAX_XML_BYTES });
      } else {
        throw invalidDocxError();
      }
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw invalidDocxError();
    }
    break;
  }

  if (!documentXmlBuffer) {
    throw invalidDocxError();
  }
  return xmlToPlainText(documentXmlBuffer.toString("utf8"));
}
