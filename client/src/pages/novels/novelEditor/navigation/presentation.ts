import {i18n} from "@/i18n";
import {normalizeNovelWorkspaceTab,getNovelWorkspaceTabLabel} from "./policy.ts";

export function presentNovelWorkspaceTabLabel(value: string | null | undefined): string {
  const tab = normalizeNovelWorkspaceTab(value);
  return i18n.t("presentation.navigation." + tab, {ns:"novelEditView",defaultValue:getNovelWorkspaceTabLabel(tab)});
}
