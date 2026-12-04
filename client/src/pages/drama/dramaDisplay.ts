import type { DramaSourceType } from "@/api/drama";
import { i18n } from "@/i18n";

const tracks = [
  "counterattack", "rebirth_revenge", "war_god", "live_in_son",
  "miracle_doctor", "rich_family", "sweet_love", "hidden_identity",
] as const;

export const DRAMA_TRACK_OPTIONS = tracks.map(value => ({
  value,
  get label() { return i18n.t(`completion.track.${value}`, { ns: "drama" }); },
}));

export const DRAMA_SOURCE_LABELS: Record<DramaSourceType, string> = {
  get novel_import() { return i18n.t("completion.sourceType.novel_import", { ns: "drama" }); },
  get original() { return i18n.t("completion.sourceType.original", { ns: "drama" }); },
  get text_import() { return i18n.t("completion.sourceType.text_import", { ns: "drama" }); },
};

export function dramaTrackLabel(track?: string | null): string {
  if (!track) return i18n.t("completion.noTrack", { ns: "drama" });
  return DRAMA_TRACK_OPTIONS.find(option => option.value === track)?.label ?? track;
}

export function dramaProjectLabel(group: "status" | "strategyField" | "score" | "severity" | "compliance" | "batchStatus" | "videoStatus" | "readiness" | "sourceAction" | "priority", value: string): string {
  const labels: Readonly<Record<string, string>> = i18n.t(`completion.${group}`, { ns: "drama", returnObjects: true });
  return Object.hasOwn(labels, value) ? labels[value] : value;
}
