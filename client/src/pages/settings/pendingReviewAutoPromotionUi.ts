import type { ApiResponse } from "@ai-novel/shared/types/api";
import { actionFeedback, i18n as uiI18n, type UiFeedback } from "../../i18n/index.ts";

export function resolvePendingReviewAutoPromotionAckText(): string {
  return uiI18n.t("automaticAcceptanceAcknowledgementText", { ns: "settingsPages" });
}

export function canConfirmPendingReviewAutoPromotion(params: {
  acknowledgedRisks: boolean;
  confirmationText: string;
  acknowledgementText: string;
  isSaving: boolean;
}): boolean {
  const expected = params.acknowledgementText.trim();
  return (
    params.acknowledgedRisks === true
    && !params.isSaving
    && expected.length > 0
    && params.confirmationText.trim() === expected
  );
}

export function buildPendingReviewAutoPromotionFeedback(
  response: Pick<ApiResponse<{ enabled?: boolean } | null | undefined>, "data" | "message" | "uiMessage">,
): UiFeedback {
  const key = response.data?.enabled === true
    ? "settingsPages:pendingReviewAutoPromotionEnabled"
    : response.data?.enabled === false
      ? "settingsPages:pendingReviewAutoPromotionDisabled"
      : "settingsPages:pendingReviewAutoPromotionSaved";
  return actionFeedback(response, { key });
}
