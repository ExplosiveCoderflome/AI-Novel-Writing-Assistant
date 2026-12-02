import { getVolumeBeatSlot } from "@ai-novel/shared/types/volumeBeatSlots";
import type { VolumeRebalanceDirection, VolumeRebalanceSeverity } from "@ai-novel/shared/types/novel";
import { i18n } from "@/i18n";
import { formatBeatDisplayLabel } from "./plan";

/** Display known roles without changing shared slot labels or the beat object. */
export function formatBeatUiLabel(beat: Parameters<typeof formatBeatDisplayLabel>[0]): string {
  const slot = getVolumeBeatSlot(beat.key);
  if (!slot && beat.label?.trim()) return formatBeatDisplayLabel(beat);
  const roleKeys = {
    open_hook: "presentation.openingHook",
    first_escalation: "presentation.firstEscalation",
    early_complication: "presentation.earlyComplication",
    midpoint_turn: "presentation.midpointTurn",
    pressure_lock: "presentation.pressureBeforeClimax",
    late_complication: "presentation.lateComplication",
    climax: "presentation.volumeClimax",
    end_hook: "presentation.endingHook",
  } as const;
  const role = i18n.t(slot ? roleKeys[slot.key] : "presentation.genericBeat", {ns: "novelStructuredOutlineWorkspace"});
  const rawRole = slot?.roleLabel ?? "节奏段";
  const title = beat.title?.trim() || "";
  if (!title || title === rawRole) return role;
  // Keep the existing formatter's handling of an already composed role prefix.
  const prefix = `${rawRole} · `;
  return i18n.t("presentation.beatTitle", {
    ns: "novelStructuredOutlineWorkspace", role,
    title: title.startsWith(prefix) ? title.slice(prefix.length) : title,
  });
}

export function formatRebalanceDirection(value: VolumeRebalanceDirection): string {
  const keys = {
    pull_forward: "presentation.pullForward", push_back: "presentation.pushBack",
    tighten_current: "presentation.tightenCurrent", expand_adjacent: "presentation.expandAdjacent",
    hold: "presentation.hold",
  } as const;
  return keys[value] ? i18n.t(keys[value], {ns: "novelStructuredOutlineWorkspace"}) : value;
}

export function formatRebalanceSeverity(value: VolumeRebalanceSeverity): string {
  const keys = {low: "presentation.lowRisk", medium: "presentation.mediumRisk", high: "presentation.highRisk"} as const;
  return keys[value] ? i18n.t(keys[value], {ns: "novelStructuredOutlineWorkspace"}) : value;
}
