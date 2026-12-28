import type { UiMessage } from "@ai-novel/shared/types/api";
import {
  D1_MINI_COLD_READ_MAX_CHAPTER,
  D1_MINI_COLD_READ_MIN_CHAPTER,
} from "@ai-novel/shared/types/novel/independentReader";
import { AppError } from "../../../middleware/errorHandler";

export function assertReaderRange(input: {
  mode: "d1_mini_cold_read" | "cumulative_chapter_read";
  fromChapterOrder: number;
  toChapterOrder: number;
  standalone: boolean;
}): void {
  const { fromChapterOrder: from, toChapterOrder: to } = input;
  if (
    input.mode === "d1_mini_cold_read"
    && (
      from < D1_MINI_COLD_READ_MIN_CHAPTER
      || from > D1_MINI_COLD_READ_MAX_CHAPTER
      || to > D1_MINI_COLD_READ_MAX_CHAPTER
    )
  ) {
    throw new AppError(
      `开篇冷读仅支持第 ${D1_MINI_COLD_READ_MIN_CHAPTER}～${D1_MINI_COLD_READ_MAX_CHAPTER} 章，请调整章节范围。`,
      400,
      undefined,
      {
        uiMessage: {
          key: "serviceErrors:readerMiniColdReadRangeExceeded",
          params: { min: D1_MINI_COLD_READ_MIN_CHAPTER, max: D1_MINI_COLD_READ_MAX_CHAPTER },
        },
      },
    );
  }
  if (input.standalone && from !== to) {
    throw new AppError(
      "单章独立试读一次只能选择一章，请把起始章和结束章设为同一章。",
      400,
      undefined,
      { uiMessage: { key: "serviceErrors:readerStandaloneSingleChapterOnly" } },
    );
  }
}

export interface ReaderContinuityPlan {
  chapterOrdersToRead: number[];
  missingChapterOrders: number[];
  blockedChapterOrder?: number;
  warning?: { fallback: string; uiMessage: UiMessage };
}

function formatChapterOrders(orders: number[]): string {
  const ranges: Array<[number, number]> = [];
  for (const order of orders) {
    const last = ranges[ranges.length - 1];
    if (last && order === last[1] + 1) last[1] = order;
    else ranges.push([order, order]);
  }
  return ranges.map(([start, end]) => (start === end ? `${start}` : `${start}–${end}`)).join(", ");
}

/**
 * Cumulative reading never jumps over a chapter without saved prose: reading stops at the gap
 * so memory from before it is not carried into chapters after it.
 */
export function planReaderContinuity(input: {
  proseChapterOrders: number[];
  fromChapterOrder: number;
  toChapterOrder: number;
  standalone: boolean;
}): ReaderContinuityPlan {
  const { fromChapterOrder: from, toChapterOrder: to } = input;
  const orders = [...input.proseChapterOrders].sort((a, b) => a - b);
  const inRange = orders.filter((order) => order >= from && order <= to);
  const chapterOrdersToRead: number[] = [];

  if (!input.standalone) {
    const previousOrder = orders.filter((order) => order < from).pop();
    let expected = previousOrder === undefined ? from : previousOrder + 1;
    for (const order of inRange) {
      if (order > expected) {
        const missingChapterOrders = Array.from({ length: order - expected }, (_, index) => expected + index);
        const missingChapters = formatChapterOrders(missingChapterOrders);
        return {
          chapterOrdersToRead,
          missingChapterOrders,
          blockedChapterOrder: order,
          warning: {
            fallback: `第 ${missingChapters} 章没有已保存正文，连续试读停在缺章处，第 ${order} 章未承接此前的阅读记忆。请先补齐缺失章节后再读，或改用单章独立试读（不承接前文记忆）。`,
            uiMessage: {
              key: "serviceErrors:readerContinuityMissingChapters",
              params: { missingChapters, blockedChapterOrder: order },
            },
          },
        };
      }
      chapterOrdersToRead.push(order);
      expected = order + 1;
    }
    // A requested range can end on a chapter with no saved prose, even when a later chapter exists.
    if (chapterOrdersToRead.length > 0 && expected <= to) {
      const missingChapterOrders = Array.from({ length: to - expected + 1 }, (_, index) => expected + index);
      const missingChapters = formatChapterOrders(missingChapterOrders);
      return {
        chapterOrdersToRead,
        missingChapterOrders,
        warning: {
          fallback: `第 ${missingChapters} 章没有已保存正文，连续试读停在缺章处。请先补齐缺失章节后再读。`,
          uiMessage: {
            key: "serviceErrors:readerContinuityTrailingMissingChapters",
            params: { missingChapters },
          },
        },
      };
    }
  } else {
    chapterOrdersToRead.push(...inRange);
  }

  if (inRange.length > 0) {
    return { chapterOrdersToRead, missingChapterOrders: [] };
  }
  if (from === to) {
    return {
      chapterOrdersToRead,
      missingChapterOrders: [from],
      warning: {
        fallback: `第 ${from} 章没有已保存正文，无法试读。`,
        uiMessage: { key: "serviceErrors:readerChapterProseMissing", params: { chapterOrder: from } },
      },
    };
  }
  return {
    chapterOrdersToRead,
    missingChapterOrders: [],
    warning: {
      fallback: `第 ${from}～${to} 章没有已保存正文，无法试读。`,
      uiMessage: {
        key: "serviceErrors:readerRangeProseMissing",
        params: { fromChapterOrder: from, toChapterOrder: to },
      },
    },
  };
}
