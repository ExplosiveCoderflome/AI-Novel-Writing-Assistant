import zhAuthorFeedback from "./locales/zh-CN/authorFeedback.ts";
import enAuthorFeedback from "./locales/en/authorFeedback.ts";
import zhServiceErrors from "./locales/zh-CN/serviceErrors.ts";
import enServiceErrors from "./locales/en/serviceErrors.ts";
import zhInteraction from "./locales/zh-CN/interaction.ts";
import enInteraction from "./locales/en/interaction.ts";
import zhCommon from "./locales/zh-CN/common.ts";
import zhNavigation from "./locales/zh-CN/navigation.ts";
import zhSettings from "./locales/zh-CN/settings.ts";
import zhBootstrap from "./locales/zh-CN/bootstrap.ts";
import zhErrors from "./locales/zh-CN/errors.ts";
import enCommon from "./locales/en/common.ts";
import enNavigation from "./locales/en/navigation.ts";
import enSettings from "./locales/en/settings.ts";
import enBootstrap from "./locales/en/bootstrap.ts";
import enErrors from "./locales/en/errors.ts";
import zhDesktop from "./locales/zh-CN/desktop.ts";
import enDesktop from "./locales/en/desktop.ts";
import zhHome from "./locales/zh-CN/home.ts";
import enHome from "./locales/en/home.ts";
import zhValidation from "./locales/zh-CN/validation.ts";
import enValidation from "./locales/en/validation.ts";
import zhFeatures from "./locales/zh-CN/features/index.ts";
import enFeatures from "./locales/en/features/index.ts";
import type { UiLocale } from "./localeCatalog.ts";

type TranslationShape<T> = { [K in keyof T]: T[K] extends string ? string : TranslationShape<T[K]> };

const chinese = {authorFeedback: zhAuthorFeedback, serviceErrors: zhServiceErrors, interaction: zhInteraction, common: zhCommon, navigation: zhNavigation, settings: zhSettings, bootstrap: zhBootstrap, errors: zhErrors, desktop: zhDesktop, home: zhHome, validation: zhValidation, ...zhFeatures} as const;
const english = {authorFeedback: enAuthorFeedback, serviceErrors: enServiceErrors, interaction: enInteraction, common: enCommon, navigation: enNavigation, settings: enSettings, bootstrap: enBootstrap, errors: enErrors, desktop: enDesktop, home: enHome, validation: enValidation, ...enFeatures} as const satisfies TranslationShape<typeof chinese>;

export const resources = {"zh-CN": chinese, en: english} as const satisfies Record<UiLocale, TranslationShape<typeof chinese>>;
export type UiNamespace = keyof typeof chinese;
