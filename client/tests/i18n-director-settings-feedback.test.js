import assert from "node:assert/strict";
import test from "node:test";
import {
  isAcceptedPendingReviewAutoPromotionAckText,
  PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXTS,
} from "@ai-novel/shared/types/pendingReviewAutoPromotion";
import {
  actionFeedback,
  createUiMessageError,
  presentUiFeedback,
  setLocale,
} from "../src/i18n/index.ts";
import { resources } from "../src/i18n/resources.ts";
import {
  buildPendingReviewAutoPromotionFeedback,
  canConfirmPendingReviewAutoPromotion,
  resolvePendingReviewAutoPromotionAckText,
} from "../src/pages/settings/pendingReviewAutoPromotionUi.ts";

test("director settings save feedback and browser notification descriptors update across locales", async (t) => {
  t.after(() => setLocale("zh-CN"));

  const channelsFeedback = actionFeedback(
    { message: "Auto director channel settings saved." },
    { key: "settingsPages:directorNotificationChannelsSaved" },
  );
  const approvalFeedback = actionFeedback(
    { message: "Auto director approval preferences saved." },
    { key: "settingsPages:approvalPreferencesSaved" },
  );
  const issuePolicyFeedback = actionFeedback(
    { message: "自动导演问题处理规则已保存。" },
    { key: "settingsPages:issueHandlingRulesSaved" },
  );
  const enabledFeedback = buildPendingReviewAutoPromotionFeedback({
    data: { enabled: true },
    message: "待确认状态自动放行已开启。",
    uiMessage: { key: "settingsPages:pendingReviewAutoPromotionEnabled" },
  });
  const disabledFeedback = buildPendingReviewAutoPromotionFeedback({
    data: { enabled: false },
    message: "待确认状态自动放行已关闭。",
  });
  const notificationFeedback = { key: "settingsPages:aiDirectorPauseNotificationsEnabled" };
  const ackError = createUiMessageError({ key: "serviceErrors:enterAutomaticAcceptanceConfirmationText" });

  await setLocale("zh-CN");
  assert.equal(presentUiFeedback(channelsFeedback), "导演跟进通道配置已保存。");
  assert.equal(presentUiFeedback(approvalFeedback), "审批授权偏好已保存。");
  assert.equal(presentUiFeedback(issuePolicyFeedback), "问题处理规则已保存。");
  assert.equal(presentUiFeedback(enabledFeedback), "待确认状态自动放行已开启。");
  assert.equal(presentUiFeedback(disabledFeedback), "待确认状态自动放行已关闭。");
  assert.equal(presentUiFeedback(notificationFeedback), "自动导演暂停提醒已开启。");
  assert.equal(presentUiFeedback(ackError), "请输入确认文本：我已了解自动放行风险");

  await setLocale("en");
  assert.equal(presentUiFeedback(channelsFeedback), "Director notification channels saved.");
  assert.equal(presentUiFeedback(approvalFeedback), "Approval preferences saved.");
  assert.equal(presentUiFeedback(issuePolicyFeedback), "Issue handling rules saved.");
  assert.equal(presentUiFeedback(enabledFeedback), "Automatic acceptance of pending proposals is enabled.");
  assert.equal(presentUiFeedback(disabledFeedback), "Automatic acceptance of pending proposals is disabled.");
  assert.equal(presentUiFeedback(notificationFeedback), "AI Director pause notifications are on.");
  assert.equal(
    presentUiFeedback(ackError),
    "Enter this confirmation text: I understand the risk of automatic acceptance",
  );
});

test("pending-review auto-promotion confirmation uses active locale phrase and never auto-authorizes on locale switch", async (t) => {
  t.after(() => setLocale("zh-CN"));

  for (const [locale, catalog] of Object.entries(resources)) {
    const phrase = catalog.settingsPages.automaticAcceptanceAcknowledgementText;
    assert.equal(
      isAcceptedPendingReviewAutoPromotionAckText(phrase),
      true,
      `Expected locale ${locale} confirmation phrase to be accepted by server contract`,
    );
  }

  await setLocale("zh-CN");
  const zhPhrase = resolvePendingReviewAutoPromotionAckText();
  assert.equal(zhPhrase, PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXTS["zh-CN"]);
  assert.equal(
    canConfirmPendingReviewAutoPromotion({
      acknowledgedRisks: false,
      confirmationText: zhPhrase,
      acknowledgementText: zhPhrase,
      isSaving: false,
    }),
    false,
  );
  assert.equal(
    canConfirmPendingReviewAutoPromotion({
      acknowledgedRisks: true,
      confirmationText: "   ",
      acknowledgementText: zhPhrase,
      isSaving: false,
    }),
    false,
  );
  assert.equal(
    canConfirmPendingReviewAutoPromotion({
      acknowledgedRisks: true,
      confirmationText: ` ${zhPhrase} `,
      acknowledgementText: zhPhrase,
      isSaving: false,
    }),
    true,
  );

  await setLocale("en");
  const enPhrase = resolvePendingReviewAutoPromotionAckText();
  assert.equal(enPhrase, PENDING_REVIEW_AUTO_PROMOTION_ACK_TEXTS.en);
  // Switching from zh-CN to en with the previously typed zh-CN phrase must not stay authorized.
  assert.equal(
    canConfirmPendingReviewAutoPromotion({
      acknowledgedRisks: true,
      confirmationText: zhPhrase,
      acknowledgementText: enPhrase,
      isSaving: false,
    }),
    false,
  );
  assert.equal(
    canConfirmPendingReviewAutoPromotion({
      acknowledgedRisks: false,
      confirmationText: enPhrase,
      acknowledgementText: enPhrase,
      isSaving: false,
    }),
    false,
  );
  assert.equal(
    canConfirmPendingReviewAutoPromotion({
      acknowledgedRisks: true,
      confirmationText: enPhrase,
      acknowledgementText: enPhrase,
      isSaving: false,
    }),
    true,
  );
});
