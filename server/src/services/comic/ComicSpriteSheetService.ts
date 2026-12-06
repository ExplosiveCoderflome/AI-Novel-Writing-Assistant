import fs from "fs/promises";
import os from "os";
import path from "path";
import { randomUUID } from "crypto";
import sharp from "sharp";
import type { ImageSize } from "../image/types";

interface PanelReference {
  filePath: string;
  kind: string;
}

/** Model-only references: no labels, one character view, and the requested output aspect ratio. */
export class ComicSpriteSheetService {
  async buildSpriteSheet(input: { references: PanelReference[]; size: ImageSize }) {
    if (input.references.length === 0) return null;
    const [width, height] = input.size.split("x").map(Number);
    const columns = Math.min(input.references.length, Math.max(1, Math.ceil(Math.sqrt(input.references.length * width / height))));
    const rows = Math.ceil(input.references.length / columns);
    const gap = 16;
    const cellWidth = Math.floor((width - gap * (columns + 1)) / columns);
    const cellHeight = Math.floor((height - gap * (rows + 1)) / rows);
    const images: sharp.OverlayOptions[] = [];
    const usedReferenceIndexes: number[] = [];
    for (const [index, reference] of input.references.entries()) {
      let buffer: Buffer;
      try {
        let image = sharp(reference.filePath);
        if (reference.kind === "character_sheet") {
          const metadata = await image.metadata();
          if (!metadata.width || !metadata.height) throw new Error("Character sheet dimensions are unavailable.");
          // Sheet contract: left third = face; right two-thirds = front / side / back.
          const left = Math.floor(metadata.width / 3);
          const right = Math.floor(metadata.width * 5 / 9);
          image = image.extract({ left, top: 0, width: Math.max(1, right - left), height: metadata.height });
        }
        buffer = await image.resize(cellWidth, cellHeight, {
          fit: "contain", background: "white",
        }).png().toBuffer();
      } catch (error) {
        // A single unreadable upload must not fail the panel; keep the references that still decode.
        console.warn(`[sprite] 跳过无法读取的参考图（${reference.kind}）：${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      usedReferenceIndexes.push(index);
      images.push({ input: buffer, left: gap + (images.length % columns) * (cellWidth + gap),
        top: gap + Math.floor(images.length / columns) * (cellHeight + gap) });
    }
    if (images.length === 0) return null;
    const buffer = await sharp({ create: { width, height, channels: 3, background: "white" } })
      .composite(images).png().toBuffer();
    const filePath = path.join(os.tmpdir(), `comic-reference-${randomUUID()}.png`);
    await fs.writeFile(filePath, buffer);
    return { filePath, usedReferenceIndexes, cleanup: () => fs.unlink(filePath).catch(() => {}) };
  }
}

export const comicSpriteSheetService = new ComicSpriteSheetService();
