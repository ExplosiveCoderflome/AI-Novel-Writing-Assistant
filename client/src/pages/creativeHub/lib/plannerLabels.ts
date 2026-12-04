import { getLocale, i18n } from "@/i18n";

function plannerLabel(value: unknown, group: "plannerIntent" | "plannerSource") {
  const raw = typeof value === "string" && value.trim() ? value.trim() : "unknown";
  return () => {
    const labels: unknown = i18n.getResource(getLocale(), "creativeHub", `display.${group}`);
    const translated: unknown = labels && typeof labels === "object" && Object.hasOwn(labels, raw)
      ? Reflect.get(labels, raw) : undefined;
    const label = typeof translated === "string" ? translated : i18n.t(
      group === "plannerIntent" ? "display.unmappedIntent" : "display.unmappedSource",
      { ns: "creativeHub" },
    );
    return i18n.t("display.plannerLabel", { ns: "creativeHub", label, raw });
  };
}

export const getIntentDisplayLabel = (intent: unknown) => plannerLabel(intent, "plannerIntent");
export const getPlannerSourceDisplayLabel = (source: unknown) => plannerLabel(source, "plannerSource");
