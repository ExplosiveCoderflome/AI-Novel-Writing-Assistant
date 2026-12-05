import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Dialog, AppDialogContent } from "@/components/ui/dialog";
import { VisualAssetLibrary } from "./VisualAssetLibrary";
import type { VisualAssetLibraryDialogProps } from "./visualAssetLibrary.types";

export function VisualAssetLibraryDialog({
  open,
  onOpenChange,
  onCloseAutoFocus,
  selectionMode = "browse",
  ...libraryProps
}: VisualAssetLibraryDialogProps) {
  useUiTranslation("visualAssets");
  const isPicker = selectionMode !== "browse";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        title={isPicker ? uiI18n.t("selectVisualAssetsTitle", {ns: "visualAssets"}) : uiI18n.t("visualAssetLibraryLabel", {ns: "visualAssets"})}
        description={isPicker ? uiI18n.t("pickerDescription", {ns: "visualAssets"}) : uiI18n.t("libraryDescription", {ns: "visualAssets"})}
        className="h-[min(88dvh,900px)] w-[min(90vw,1440px)] max-w-none"
        bodyClassName="overflow-hidden p-0"
      >
        <VisualAssetLibrary {...libraryProps} selectionMode={selectionMode} />
      </AppDialogContent>
    </Dialog>
  );
}
