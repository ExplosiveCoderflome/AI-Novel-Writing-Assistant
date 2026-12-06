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
    for (const [index, reference] of input.references.entries()) {
      let image = sharp(reference.filePath);
      if (reference.kind === "character_sheet") {
        const metadata = await image.metadata();
        if (!metadata.width || !metadata.height) throw new Error("Character sheet dimensions are unavailable.");
        // Sheet contract: left third = face; right two-thirds = front / side / back.
        const left = Math.floor(metadata.width / 3);
        const right = Math.floor(metadata.width * 5 / 9);
        image = image.extract({ left, top: 0, width: Math.max(1, right - left), height: metadata.height });
      }
      const buffer = await image.resize(cellWidth, cellHeight, {
        fit: "contain", background: "white",
      }).png().toBuffer();
      images.push({ input: buffer, left: gap + (index % columns) * (cellWidth + gap),
        top: gap + Math.floor(index / columns) * (cellHeight + gap) });
    }
    const buffer = await sharp({ create: { width, height, channels: 3, background: "white" } })
      .composite(images).png().toBuffer();
    const filePath = path.join(os.tmpdir(), `comic-reference-${randomUUID()}.png`);
    await fs.writeFile(filePath, buffer);
    return { filePath, cleanup: () => fs.unlink(filePath).catch(() => {}) };
  }
}

export const comicSpriteSheetService = new ComicSpriteSheetService();
