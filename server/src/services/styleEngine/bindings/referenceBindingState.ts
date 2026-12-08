import type { Prisma } from "@prisma/client";
import type { LanguageRules } from "@ai-novel/shared/types/styleEngine";

export const REFERENCE_STYLE_BINDING_ID_PREFIX = "novel-reference-default:";
export const REFERENCE_STYLE_SETTLED = "settled";

export function withoutReferenceStyleExamples(languageRules: LanguageRules): LanguageRules {
  const { voiceExemplars, contrastPairs, ...rules } = languageRules;
  return rules;
}

export function referenceStyleBindingStateKey(novelId: string): string {
  return `novel.reference-style-binding:${novelId}`;
}

/** An author's choice consumes the pending automatic handoff, including on unbind. */
export async function settlePendingReferenceStyle(db: Pick<Prisma.TransactionClient, "appSetting">, novelId: string): Promise<void> {
  await db.appSetting.updateMany({
    where: { key: referenceStyleBindingStateKey(novelId), value: { not: REFERENCE_STYLE_SETTLED } },
    data: { value: REFERENCE_STYLE_SETTLED },
  });
}
