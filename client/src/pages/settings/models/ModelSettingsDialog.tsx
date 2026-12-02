import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { lazy, Suspense } from "react";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";

const ModelProviderSettings = lazy(() => import("../SettingsPage"));

export function ModelSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  useUiTranslation("settingsPages");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        title={uiI18n.t("modelsAndProviders", {ns: "settingsPages"})}
        description={uiI18n.t("manageProvidersConnectionsAndAvailableModelsForWriting", {ns: "settingsPages"})}
        className="max-w-5xl"
        bodyClassName="min-h-[min(32rem,65dvh)] p-4 sm:p-6"
      >
        <Suspense fallback={<div role="status" className="py-8 text-sm text-muted-foreground">{uiI18n.t("loadingModelConfiguration", {ns: "settingsPages"})}</div>}>
          {open ? <ModelProviderSettings embedded /> : null}
        </Suspense>
      </AppDialogContent>
    </Dialog>
  );
}
