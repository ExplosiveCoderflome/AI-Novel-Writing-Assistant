export const BOOK_OPENING_HISTORY_RECENT_FULL_TURNS = 4;
export const BOOK_OPENING_HISTORY_RECENT_ASSISTANT_MAX_CHARS = 600;
export const BOOK_OPENING_HISTORY_EARLY_AUTHOR_MAX_CHARS = 200;
export const BOOK_OPENING_HISTORY_TOTAL_CHAR_BUDGET = 6_000;

export interface BookOpeningHistoryRow {
  status: string;
  requestText: string;
  replyText: string | null;
}

export interface BookOpeningHistoryEntry {
  requestText: string;
  replyText: string | null;
}

function sliceUtf16WithEllipsis(text: string, maxChars: number): string {
  if (maxChars <= 0) {
    return "";
  }
  if (text.length <= maxChars) {
    return text;
  }
  if (maxChars === 1) {
    return "…";
  }
  let end = maxChars - 1;
  const lastCode = text.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return `${text.slice(0, end)}…`;
}

/**
 * Compresses completed book-opening turns for prompt injection:
 * - Keeps the most recent 4 completed turns with author + assistant (assistant capped at 600 chars).
 * - Keeps earlier completed turns with author only (capped at 200 chars) and drops assistant text.
 * - Enforces a total 6,000-char ceiling from newest to oldest without truncating the latest author request.
 */
export function buildBookOpeningHistory(
  rows: readonly BookOpeningHistoryRow[],
): BookOpeningHistoryEntry[] {
  const completed = rows.filter((row) => row.status === "completed");
  const selected: BookOpeningHistoryEntry[] = [];
  let usedChars = 0;

  for (let i = completed.length - 1; i >= 0; i -= 1) {
    const row = completed[i];
    const recentIndex = completed.length - 1 - i;

    if (recentIndex < BOOK_OPENING_HISTORY_RECENT_FULL_TURNS) {
      const requestText = row.requestText;
      let replyText = row.replyText !== null
        ? sliceUtf16WithEllipsis(row.replyText, BOOK_OPENING_HISTORY_RECENT_ASSISTANT_MAX_CHARS)
        : null;

      if (recentIndex === 0) {
        const remainingForReply = BOOK_OPENING_HISTORY_TOTAL_CHAR_BUDGET - requestText.length;
        if (replyText !== null && replyText.length > remainingForReply) {
          replyText = remainingForReply > 0
            ? sliceUtf16WithEllipsis(replyText, remainingForReply)
            : null;
        }
        selected.push({ requestText, replyText });
        usedChars += requestText.length + (replyText?.length ?? 0);
        continue;
      }

      const entryChars = requestText.length + (replyText?.length ?? 0);
      if (usedChars + entryChars > BOOK_OPENING_HISTORY_TOTAL_CHAR_BUDGET) {
        break;
      }
      selected.push({ requestText, replyText });
      usedChars += entryChars;
      continue;
    }

    const requestText = sliceUtf16WithEllipsis(row.requestText, BOOK_OPENING_HISTORY_EARLY_AUTHOR_MAX_CHARS);
    if (usedChars + requestText.length > BOOK_OPENING_HISTORY_TOTAL_CHAR_BUDGET) {
      break;
    }
    selected.push({ requestText, replyText: null });
    usedChars += requestText.length;
  }

  return selected.reverse();
}
