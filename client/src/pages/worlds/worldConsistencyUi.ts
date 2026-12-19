import { i18n as uiI18n } from "../../i18n/index.ts";
import { presentLabel, presentationFallback } from "../../i18n/presentation/labels.ts";
import type { WorldConsistencyIssue, WorldConsistencyReport } from "@ai-novel/shared/types/world";

const ISSUE_CODE_LABELS: Record<string, string> = {
  get THEMATIC_INCOHERENCE() { return uiI18n.t("issueTheme", { ns: "interaction" }); },
  get REDUNDANT_AXIOM_APPLICATION() { return uiI18n.t("issueRepeated", { ns: "interaction" }); },
  get AXIOM_VIOLATION() { return uiI18n.t("issueAxiom", { ns: "interaction" }); },
  get GENRE_MISMATCH() { return uiI18n.t("issueGenre", { ns: "interaction" }); },
  get AXIOM_MAGIC_CONFLICT() { return uiI18n.t("issuePower", { ns: "interaction" }); },
  get TECH_ERA_MISMATCH() { return uiI18n.t("issueEra", { ns: "interaction" }); },
  get CONFLICT_WEAK() { return uiI18n.t("issueConflict", { ns: "interaction" }); },
  get BASELINE_PASS() { return uiI18n.t("issuePass", { ns: "interaction" }); },
};

const ISSUE_MESSAGE_LABELS: Record<string, string> = {
  get THEMATIC_INCOHERENCE() { return uiI18n.t("msgTheme", { ns: "interaction" }); },
  get REDUNDANT_AXIOM_APPLICATION() { return uiI18n.t("msgRepeated", { ns: "interaction" }); },
  get AXIOM_VIOLATION() { return uiI18n.t("msgAxiom", { ns: "interaction" }); },
  get GENRE_MISMATCH() { return uiI18n.t("msgGenre", { ns: "interaction" }); },
  get AXIOM_MAGIC_CONFLICT() { return uiI18n.t("msgPower", { ns: "interaction" }); },
  get TECH_ERA_MISMATCH() { return uiI18n.t("msgEra", { ns: "interaction" }); },
  get CONFLICT_WEAK() { return uiI18n.t("msgConflict", { ns: "interaction" }); },
  get BASELINE_PASS() { return uiI18n.t("msgPass", { ns: "interaction" }); },
};

const ISSUE_DETAIL_LABELS: Record<string, string> = {
  get THEMATIC_INCOHERENCE() { return uiI18n.t("detailTheme", { ns: "interaction" }); },
  get REDUNDANT_AXIOM_APPLICATION() { return uiI18n.t("detailRepeated", { ns: "interaction" }); },
  get AXIOM_VIOLATION() { return uiI18n.t("detailAxiom", { ns: "interaction" }); },
  get GENRE_MISMATCH() { return uiI18n.t("detailGenre", { ns: "interaction" }); },
  get AXIOM_MAGIC_CONFLICT() { return uiI18n.t("detailPower", { ns: "interaction" }); },
  get TECH_ERA_MISMATCH() { return uiI18n.t("detailEra", { ns: "interaction" }); },
  get CONFLICT_WEAK() { return uiI18n.t("detailConflict", { ns: "interaction" }); },
};

const FIELD_LABELS: Record<string, string> = {
  get description() { return uiI18n.t("worldDescription", { ns: "interaction" }); },
  get background() { return uiI18n.t("worldBackground", { ns: "interaction" }); },
  get geography() { return uiI18n.t("worldGeography", { ns: "interaction" }); },
  get cultures() { return uiI18n.t("worldCultures", { ns: "interaction" }); },
  get magicSystem() { return uiI18n.t("worldMagic", { ns: "interaction" }); },
  get politics() { return uiI18n.t("worldPolitics", { ns: "interaction" }); },
  get races() { return uiI18n.t("worldRaces", { ns: "interaction" }); },
  get religions() { return uiI18n.t("worldReligions", { ns: "interaction" }); },
  get technology() { return uiI18n.t("worldTech", { ns: "interaction" }); },
  get conflicts() { return uiI18n.t("worldConflicts", { ns: "interaction" }); },
  get history() { return uiI18n.t("worldHistory", { ns: "interaction" }); },
  get economy() { return uiI18n.t("worldEconomy", { ns: "interaction" }); },
  get factions() { return uiI18n.t("worldFactions", { ns: "interaction" }); },
};

function localizeSummary(summary: string, status: WorldConsistencyReport["status"], issues: WorldConsistencyIssue[]): string {
  if (summary === "一致性检查通过，未发现明显硬冲突。" || /^Consistency check passed[.!]?$/i.test(summary)) {
    return uiI18n.t("worldCheckPassed", { ns: "interaction" });
  }
  const errorCount = issues.filter((item) => item.severity === "error").length;
  const warnCount = issues.filter((item) => item.severity === "warn").length;
  if (summary && summary !== `检测到 ${errorCount} 个严重冲突，${warnCount} 个警告项。`
    && summary !== `检测到 ${warnCount} 个警告项，建议继续修正。`) return summary;
  if (status === "error") {
    return uiI18n.t("worldCounts", { ns: "interaction", errors: errorCount, warnings: warnCount });
  }
  if (status === "warn") {
    return uiI18n.t("worldWarnings", { ns: "interaction", warnings: warnCount });
  }
  return uiI18n.t("worldCompleted", { ns: "interaction" });
}

export function parseConsistencyReport(raw: string | null | undefined, issues: WorldConsistencyIssue[]): WorldConsistencyReport | null {
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<WorldConsistencyReport>;
    if (!parsed || typeof parsed !== "object") {
      return null;
    }
    const status = parsed.status === "error" || parsed.status === "warn" || parsed.status === "pass"
      ? parsed.status
      : "pass";
    return {
      worldId: typeof parsed.worldId === "string" ? parsed.worldId : "",
      score: typeof parsed.score === "number" ? parsed.score : 0,
      summary: localizeSummary(typeof parsed.summary === "string" ? parsed.summary : "", status, issues),
      status,
      generatedAt: typeof parsed.generatedAt === "string" ? parsed.generatedAt : undefined,
      issues,
    };
  } catch {
    return null;
  }
}

export function localizeConsistencySeverity(severity: WorldConsistencyIssue["severity"]): string {
  switch (severity) {
    case "error":
      return uiI18n.t("conflictSevere", { ns: "interaction" });
    case "warn":
      return uiI18n.t("conflictWarning", { ns: "interaction" });
    case "pass":
      return uiI18n.t("checkPass", { ns: "interaction" });
    default:
      return presentationFallback("status");
  }
}

export function localizeConsistencyStatus(status: WorldConsistencyIssue["status"] | WorldConsistencyReport["status"]): string {
  switch (status) {
    case "open":
      return uiI18n.t("conflictOpen", { ns: "interaction" });
    case "resolved":
      return uiI18n.t("conflictResolved", { ns: "interaction" });
    case "ignored":
      return uiI18n.t("conflictIgnored", { ns: "interaction" });
    case "error":
      return uiI18n.t("conflictErrors", { ns: "interaction" });
    case "warn":
      return uiI18n.t("conflictWarnings", { ns: "interaction" });
    case "pass":
      return uiI18n.t("conflictPassed", { ns: "interaction" });
    default:
      return presentationFallback("status");
  }
}

export function localizeConsistencySource(source: WorldConsistencyIssue["source"]): string {
  return source === "llm" ? uiI18n.t("conflictModel", { ns: "interaction" }) : uiI18n.t("conflictRules", { ns: "interaction" });
}

export function localizeConsistencyField(targetField?: string | null): string {
  if (!targetField) {
    return uiI18n.t("fieldMissing", { ns: "interaction" });
  }
  return presentLabel(FIELD_LABELS, targetField, presentationFallback("field"));
}

export function localizeConsistencyIssueTitle(code: string): string {
  return presentLabel(ISSUE_CODE_LABELS, code, presentationFallback("field"));
}

export function localizeConsistencyIssueMessage(issue: WorldConsistencyIssue): string {
  if (issue.source === "rule" && Object.hasOwn(ISSUE_MESSAGE_LABELS, issue.code)) {
    return ISSUE_MESSAGE_LABELS[issue.code];
  }
  return issue.message || uiI18n.t("fieldRisk", { ns: "interaction", field: localizeConsistencyField(issue.targetField) });
}

export function localizeConsistencyIssueDetail(issue: WorldConsistencyIssue): string | null {
  if (issue.source === "rule" && Object.hasOwn(ISSUE_DETAIL_LABELS, issue.code)) {
    return ISSUE_DETAIL_LABELS[issue.code];
  }
  return issue.detail || null;
}
