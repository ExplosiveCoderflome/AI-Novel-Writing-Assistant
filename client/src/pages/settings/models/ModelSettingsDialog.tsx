import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { lazy, Suspense } from "react";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { DemoAiUnavailableNotice } from "@/components/layout/demo/DemoAiUnavailableNotice";
import { DemoModelForm } from "@/components/layout/demo/DemoModelForm";
import { useDemoSession } from "@/components/layout/demo/DemoRuntime";
import { useDemoModel } from "@/components/layout/demo/useDemoModelConnection";

const ModelProviderSettings = lazy(() => import("../SettingsPage"));

export function ModelSettingsDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  useUiTranslation("demo");
  useUiTranslation("settingsPages");
  const demoSession = useDemoSession();
  const demoModel = useDemoModel();
  if (demoSession && !demoModel) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <AppDialogContent
          title={uiI18n.t("showcaseTopBarBadge", { ns: "demo" })}
          description={uiI18n.t("showcaseAiDisabledNotice", { ns: "demo" })}
          className="max-w-lg"
        >
          <DemoAiUnavailableNotice />
        </AppDialogContent>
      </Dialog>
    );
  }
  if (demoModel) return <Dialog open={open} onOpenChange={onOpenChange}>
    <AppDialogContent title={uiI18n.t("dialogTitle", {ns: "demo"})} description={uiI18n.t("dialogDescription", {ns: "demo"})} className="max-w-lg">
      {open ? <DemoModelForm onSaved={() => onOpenChange(false)} /> : null}
    </AppDialogContent>
  </Dialog>;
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
