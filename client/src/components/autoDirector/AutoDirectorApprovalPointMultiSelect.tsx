import { getLocale, useTranslation } from "@/i18n";
import { cockpitText } from "./presentation";
import {
  DIRECTOR_AUTO_APPROVAL_GROUPS,
  DIRECTOR_AUTO_APPROVAL_POINTS,
  normalizeDirectorAutoApprovalPointCodes,
  type DirectorAutoApprovalGroup,
  type DirectorAutoApprovalPoint,
} from "@ai-novel/shared/types/autoDirectorApproval";
import { Badge } from "@/components/ui/badge";
import { AUTO_DIRECTOR_MOBILE_CLASSES } from "@/mobile/autoDirector";

interface AutoDirectorApprovalPointMultiSelectProps {
  value: string[];
  onChange: (next: string[]) => void;
  groups?: DirectorAutoApprovalGroup[];
  approvalPoints?: DirectorAutoApprovalPoint[];
  compact?: boolean;
}

function riskLabel(riskLevel: DirectorAutoApprovalPoint["riskLevel"]): string {
  return cockpitText(`approval.risk.${riskLevel}`, { defaultValue: riskLevel });
}

function riskClassName(riskLevel: DirectorAutoApprovalPoint["riskLevel"]): string {
  if (riskLevel === "high") return "border-amber-500/40 bg-amber-500/10 text-amber-800";
  if (riskLevel === "medium") return "border-sky-500/30 bg-sky-500/10 text-sky-800";
  return "";
}

function toggleCodes(current: string[], targetCodes: string[], checked: boolean): string[] {
  const currentSet = new Set(current);
  if (checked) {
    targetCodes.forEach((code) => currentSet.add(code));
  } else {
    targetCodes.forEach((code) => currentSet.delete(code));
  }
  return normalizeDirectorAutoApprovalPointCodes(Array.from(currentSet), []);
}

function pointText(point: DirectorAutoApprovalPoint, field: "label" | "description"): string {
  return cockpitText(`approval.point.${point.code}.${field}`, { defaultValue: point[field] });
}

export function summarizeDirectorAutoApprovalPoints(codes: string[]): string {
  const normalized = normalizeDirectorAutoApprovalPointCodes(codes, []);
  if (normalized.length === 0) {
    return cockpitText("approval.none");
  }
  const labels = normalized.flatMap(code => {
    const point = DIRECTOR_AUTO_APPROVAL_POINTS.find(item => item.code === code);
    return point ? [pointText(point, "label")] : [];
  });
  const list = new Intl.ListFormat(getLocale(), { type: "unit" }).format(labels.slice(0, 2));
  return labels.length <= 2 ? list : cockpitText("approval.selection", { list, count: labels.length });
}

export default function AutoDirectorApprovalPointMultiSelect({
  value,
  onChange,
  groups = DIRECTOR_AUTO_APPROVAL_GROUPS.map((item) => ({ ...item })),
  approvalPoints = DIRECTOR_AUTO_APPROVAL_POINTS.map((item) => ({ ...item })),
  compact = false,
}: AutoDirectorApprovalPointMultiSelectProps) {
  useTranslation("autoDirector");
  const selected = normalizeDirectorAutoApprovalPointCodes(value, []);

  return (
    <div className="min-w-0 space-y-3">
      {groups.map((group) => {
        const points = approvalPoints.filter((item) => item.groupId === group.id);
        if (points.length === 0) {
          return null;
        }
        const pointCodes = points.map((item) => item.code);
        const selectedCount = pointCodes.filter((code) => selected.includes(code)).length;
        const allSelected = selectedCount === pointCodes.length;
        return (
          <section key={group.id} className="min-w-0 rounded-md border bg-background p-3">
            <label className="flex min-w-0 items-start gap-3">
              <input
                type="checkbox"
                className="mt-1"
                checked={allSelected}
                onChange={(event) => onChange(toggleCodes(selected, pointCodes, event.target.checked))}
              />
              <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className={`${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText} text-sm font-medium text-foreground`}>{cockpitText(`approval.group.${group.id}.label`, { defaultValue: group.label })}</span>
                  <Badge variant="outline">{selectedCount}/{pointCodes.length}</Badge>
                </div>
                <div className={`mt-1 text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{cockpitText(`approval.group.${group.id}.description`, { defaultValue: group.description })}</div>
              </div>
            </label>

            <div className={`mt-3 grid min-w-0 gap-2 ${compact ? "" : "md:grid-cols-2"}`}>
              {points.map((point) => {
                const checked = selected.includes(point.code);
                return (
                  <label key={point.code} className="flex min-w-0 items-start gap-3 rounded-md border p-3">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={checked}
                      onChange={(event) => onChange(toggleCodes(selected, [point.code], event.target.checked))}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className={`${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText} text-sm font-medium text-foreground`}>{pointText(point, "label")}</span>
                        <Badge variant="outline" className={riskClassName(point.riskLevel)}>
                          {riskLabel(point.riskLevel)}
                        </Badge>
                      </div>
                      <div className={`text-xs leading-5 text-muted-foreground ${AUTO_DIRECTOR_MOBILE_CLASSES.wrapText}`}>{pointText(point, "description")}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
