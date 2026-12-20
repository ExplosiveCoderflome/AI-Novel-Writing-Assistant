export const PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXTS = {
  "zh-CN": "我已了解自动放行风险",
  en: "I understand the risk of automatic acceptance",
} as const;

export const DEFAULT_PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXT =
  PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXTS["zh-CN"];

export const PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXT_LIST: readonly string[] = Object.values(
  PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXTS,
);

const ACCEPTED_PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXTS = new Set<string>(
  PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXT_LIST,
);

export function isAcceptedPendingReviewAutoPromotionAckText(value: string | null | undefined): boolean {
  if (typeof value !== "string") {
    return false;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 && ACCEPTED_PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXTS.has(trimmed);
}
