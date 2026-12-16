export type ReadingDisplayFont = "default" | "song" | "sans" | "kai";
export type ReadingDisplayLineHeight = 1.75 | 1.95 | 2.2;

export interface ReadingDisplayPreferences {
  fontSize: number;
  font: ReadingDisplayFont;
  lineHeight: ReadingDisplayLineHeight;
}

const STORAGE_KEY = "ai-novel:director-v2:reading-display:v1";
export const READING_FONT_SIZE_MIN = 14;
export const READING_FONT_SIZE_MAX = 32;
export const READING_LINE_HEIGHT_OPTIONS: ReadonlyArray<{
  value: ReadingDisplayLineHeight;
  labelKey: "lineHeightCompact" | "lineHeightComfortable" | "lineHeightRelaxed";
}> = [
  { value: 1.75, labelKey: "lineHeightCompact" },
  { value: 1.95, labelKey: "lineHeightComfortable" },
  { value: 2.2, labelKey: "lineHeightRelaxed" },
];
export const DEFAULT_READING_DISPLAY: Readonly<ReadingDisplayPreferences> = {
  fontSize: 17,
  font: "default",
  lineHeight: 1.95,
};
export const READING_FONT_OPTIONS: ReadonlyArray<{
  value: ReadingDisplayFont;
  label: string;
  labelKey: "fontOptionDefault" | "fontOptionSong" | "fontOptionSans" | "fontOptionKai";
  family: string;
}> = [
  {
    value: "default",
    label: "现代黑体（默认）",
    labelKey: "fontOptionDefault",
    family: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC", "Source Han Sans SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  },
  {
    value: "song",
    label: "书卷衬线",
    labelKey: "fontOptionSong",
    family: '"Noto Serif SC", "Source Han Serif SC", "Songti SC", "STZhongsong", "STSong", "FangSong", Georgia, serif',
  },
  {
    value: "sans",
    label: "雅致等线",
    labelKey: "fontOptionSans",
    family: '"DengXian", "Microsoft YaHei UI", "PingFang SC", "Noto Sans SC", sans-serif',
  },
  {
    value: "kai",
    label: "温润楷体",
    labelKey: "fontOptionKai",
    family: '"LXGW WenKai", "Kaiti SC", "STKaiti", "KaiTi", Georgia, serif',
  },
];

export function normalizeReadingDisplayPreferences(value: unknown): ReadingDisplayPreferences {
  const row = value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const fontSize = typeof row.fontSize === "number" && Number.isFinite(row.fontSize)
    ? Math.min(READING_FONT_SIZE_MAX, Math.max(READING_FONT_SIZE_MIN, Math.round(row.fontSize)))
    : DEFAULT_READING_DISPLAY.fontSize;
  const font = READING_FONT_OPTIONS.find((option) => option.value === row.font)?.value ?? DEFAULT_READING_DISPLAY.font;
  const lineHeight = READING_LINE_HEIGHT_OPTIONS.find((option) => option.value === row.lineHeight)?.value
    ?? DEFAULT_READING_DISPLAY.lineHeight;
  return { fontSize, font, lineHeight };
}

export function loadReadingDisplayPreferences(storage: Pick<Storage, "getItem"> | null): ReadingDisplayPreferences {
  try {
    return normalizeReadingDisplayPreferences(JSON.parse(storage?.getItem(STORAGE_KEY) ?? "null"));
  } catch {
    return { ...DEFAULT_READING_DISPLAY };
  }
}

export function saveReadingDisplayPreferences(
  preferences: ReadingDisplayPreferences,
  storage: Pick<Storage, "setItem"> | null,
): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(normalizeReadingDisplayPreferences(preferences)));
  } catch {
    // Reading remains adjustable when browser storage is unavailable.
  }
}

export function readingTextStyle(preferences: ReadingDisplayPreferences): {
  fontSize: string;
  fontFamily: string;
  lineHeight: string;
} {
  const safe = normalizeReadingDisplayPreferences(preferences);
  const family = READING_FONT_OPTIONS.find((option) => option.value === safe.font)!.family;
  return {
    fontSize: `${safe.fontSize}px`,
    fontFamily: family,
    lineHeight: String(safe.lineHeight),
  };
}
