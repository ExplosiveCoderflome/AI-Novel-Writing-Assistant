import fs from "node:fs";
import path from "node:path";

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DesktopWindowState {
  width: number;
  height: number;
  x?: number;
  y?: number;
  isMaximized: boolean;
}

export const DEFAULT_WINDOW_WIDTH = 1440;
export const DEFAULT_WINDOW_HEIGHT = 960;
export const MIN_WINDOW_WIDTH = 1100;
export const MIN_WINDOW_HEIGHT = 720;

const MIN_VISIBLE_OVERLAP_PX = 80;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isWindowVisibleOnDisplays(
  bounds: { x: number; y: number; width: number; height: number },
  workAreas: DisplayWorkArea[],
): boolean {
  if (workAreas.length === 0) {
    return true;
  }

  return workAreas.some((area) => {
    const overlapX = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapY = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapX >= MIN_VISIBLE_OVERLAP_PX && overlapY >= MIN_VISIBLE_OVERLAP_PX;
  });
}

function normalizeWindowState(raw: unknown, workAreas: DisplayWorkArea[]): DesktopWindowState {
  const fallback: DesktopWindowState = {
    width: DEFAULT_WINDOW_WIDTH,
    height: DEFAULT_WINDOW_HEIGHT,
    isMaximized: false,
  };
  if (!raw || typeof raw !== "object") {
    return fallback;
  }

  const record = raw as Record<string, unknown>;
  const width = isFiniteNumber(record.width)
    ? Math.max(MIN_WINDOW_WIDTH, Math.round(record.width))
    : DEFAULT_WINDOW_WIDTH;
  const height = isFiniteNumber(record.height)
    ? Math.max(MIN_WINDOW_HEIGHT, Math.round(record.height))
    : DEFAULT_WINDOW_HEIGHT;
  const isMaximized = record.isMaximized === true;

  if (isFiniteNumber(record.x) && isFiniteNumber(record.y)) {
    const x = Math.round(record.x);
    const y = Math.round(record.y);
    if (isWindowVisibleOnDisplays({ x, y, width, height }, workAreas)) {
      return { width, height, x, y, isMaximized };
    }
  }

  return { width, height, isMaximized };
}

export function createWindowStateStore(filePath: string) {
  const read = (workAreas: DisplayWorkArea[] = []): DesktopWindowState => {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      return normalizeWindowState(parsed, workAreas);
    } catch {
      return {
        width: DEFAULT_WINDOW_WIDTH,
        height: DEFAULT_WINDOW_HEIGHT,
        isMaximized: false,
      };
    }
  };

  const write = (state: DesktopWindowState): boolean => {
    try {
      const payload = {
        version: 1,
        width: Math.max(MIN_WINDOW_WIDTH, Math.round(state.width)),
        height: Math.max(MIN_WINDOW_HEIGHT, Math.round(state.height)),
        ...(isFiniteNumber(state.x) ? { x: Math.round(state.x) } : {}),
        ...(isFiniteNumber(state.y) ? { y: Math.round(state.y) } : {}),
        isMaximized: state.isMaximized === true,
      };
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(payload), "utf8");
      fs.renameSync(tempPath, filePath);
      return true;
    } catch {
      return false;
    }
  };

  return { read, write };
}

export function createDebouncedWindowStateSaver(
  persist: () => void,
  delayMs = 250,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = (): void => {
    cancel();
    timer = setTimeout(() => {
      timer = null;
      persist();
    }, delayMs);
  };

  const flush = (): void => {
    cancel();
    persist();
  };

  return { schedule, flush, cancel };
}
