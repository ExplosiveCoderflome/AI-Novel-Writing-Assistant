import { i18n as uiI18n } from "../../i18n/index.ts";
import type {
  VisualAssetKind,
  VisualAssetOrigin,
  VisualAssetScopeKind,
  VisualAssetSourceDomain,
} from "@ai-novel/shared/types/visualAsset";

const KIND_LABELS: Record<VisualAssetKind, string> = {
  get character() { return uiI18n.t("asset_character", { ns: "interaction" }); },
  get cover() { return uiI18n.t("asset_cover", { ns: "interaction" }); },
  get illustration() { return uiI18n.t("asset_illustration", { ns: "interaction" }); },
  get comic_character_sheet() { return uiI18n.t("asset_comic_character_sheet", { ns: "interaction" }); },
  get comic_character_asset() { return uiI18n.t("asset_comic_character_asset", { ns: "interaction" }); },
  get comic_scene() { return uiI18n.t("asset_comic_scene", { ns: "interaction" }); },
  get comic_panel() { return uiI18n.t("asset_comic_panel", { ns: "interaction" }); },
  get drama_character_sheet() { return uiI18n.t("asset_drama_character_sheet", { ns: "interaction" }); },
  get drama_shot_keyframe() { return uiI18n.t("asset_drama_shot_keyframe", { ns: "interaction" }); },
};

const SOURCE_LABELS: Record<VisualAssetSourceDomain, string> = {
  get image_asset() { return uiI18n.t("asset_image_asset", { ns: "interaction" }); },
  get comic() { return uiI18n.t("asset_comic", { ns: "interaction" }); },
  get drama() { return uiI18n.t("asset_drama", { ns: "interaction" }); },
};

const ORIGIN_LABELS: Record<VisualAssetOrigin, string> = {
  get generated() { return uiI18n.t("asset_generated", { ns: "interaction" }); },
  get uploaded() { return uiI18n.t("asset_uploaded", { ns: "interaction" }); },
  get imported() { return uiI18n.t("asset_imported", { ns: "interaction" }); },
  get unknown() { return uiI18n.t("asset_unknown", { ns: "interaction" }); },
};

const SCOPE_LABELS: Record<VisualAssetScopeKind, string> = {
  get global() { return uiI18n.t("asset_global", { ns: "interaction" }); },
  get novel() { return uiI18n.t("asset_novel", { ns: "interaction" }); },
  get book_analysis() { return uiI18n.t("asset_book_analysis", { ns: "interaction" }); },
  get comic_project() { return uiI18n.t("asset_comic_project", { ns: "interaction" }); },
  get drama_project() { return uiI18n.t("asset_drama_project", { ns: "interaction" }); },
};

export function getVisualAssetKindLabel(kind: VisualAssetKind) {
  return KIND_LABELS[kind];
}

export function getVisualAssetSourceLabel(source: VisualAssetSourceDomain) {
  return SOURCE_LABELS[source];
}

export function getVisualAssetOriginLabel(origin: VisualAssetOrigin) {
  return ORIGIN_LABELS[origin];
}

export function getVisualAssetScopeLabel(kind: VisualAssetScopeKind) {
  return SCOPE_LABELS[kind];
}

export function formatVisualAssetDate(createdAt: string) {
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) {
    return uiI18n.t("dateUnknown", { ns: "interaction" });
  }
  return new Intl.DateTimeFormat(uiI18n.resolvedLanguage, { month: "short", day: "numeric", year: "numeric" }).format(date);
}
