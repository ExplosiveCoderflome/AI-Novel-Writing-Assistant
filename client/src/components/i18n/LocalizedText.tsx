import { Fragment, type ReactNode } from "react";
import type { ParseKeys } from "i18next";
import { useTranslation, type UiNamespace } from "@/i18n";

/** Translate a complete sentence while retaining React children and their identity. */
export default function LocalizedText<N extends UiNamespace>({namespace, messageKey, values = {}, count}: {
  namespace: N;
  messageKey: ParseKeys<NoInfer<N>>;
  values?: Readonly<Record<string, ReactNode>>;
  count?: number;
}) {
  const {i18n} = useTranslation(namespace);
  const entries = Object.entries(values);
  // Numeric primitives can be formatted by i18next. Rich/literal children retain
  // markers so translated text never coerces, reinterprets or recreates them.
  const tokens = Object.fromEntries(entries.map(([name, child], index) => [name, typeof child === "number" ? child : `\uE000${index}\uE001`]));
  // Call sites retain namespace-specific key checking. Erase only the internal
  // dynamic dispatch signature to avoid expanding every namespace's key union.
  const translate = i18n.t as (key: string, options: Record<string, string | number>) => unknown;
  const translated = translate(String(messageKey), {...tokens, ns: namespace, defaultValue: String(messageKey), ...(count===undefined?{}:{count})});
  const text = typeof translated === "string" ? translated : String(messageKey);
  const occurrences = new Map<string, number>();
  return text.split(/(\uE000\d+\uE001)/u).map(part => {
    const match = /^\uE000(\d+)\uE001$/u.exec(part);
    if (!match) return part;
    const entry = entries[Number(match[1])];
    if (!entry) return part;
    const [name, child] = entry;
    const occurrence = occurrences.get(name) ?? 0;
    occurrences.set(name, occurrence + 1);
    return <Fragment key={`${name}:${occurrence}`}>{child}</Fragment>;
  });
}
