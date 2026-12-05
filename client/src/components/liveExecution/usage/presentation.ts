import { i18n as uiI18n, formatNumber } from "../../../i18n/index.ts";

export function formatCacheTokens(value: number | null | undefined, phase: string, status?: string): string {
    if (status === "invalid")
        return uiI18n.t("presentation.statisticsUnavailable", {ns: "liveExecution"});
    if (status === "reported" && typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
        return formatNumber(value);
    if (!["completed", "failed", "cancelled"].includes(phase))
        return uiI18n.t("presentation.counting", {ns: "liveExecution"});
    return status === undefined ? uiI18n.t("presentation.notRecorded", {ns: "liveExecution"}) : uiI18n.t("presentation.notProvided", {ns: "liveExecution"});
}
