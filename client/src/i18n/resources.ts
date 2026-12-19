import { GENERATED_LOCALE_RESOURCES } from "./generated/localeRegistry.ts";
import type { UiLocale } from "./localeCatalog.ts";

type TranslationShape<T> = { [K in keyof T]: T[K] extends string ? string : TranslationShape<T[K]> };

const chinese = GENERATED_LOCALE_RESOURCES["zh-CN"];

export const resources = GENERATED_LOCALE_RESOURCES satisfies Record<UiLocale, TranslationShape<typeof chinese>>;
export type UiNamespace = keyof typeof chinese;
