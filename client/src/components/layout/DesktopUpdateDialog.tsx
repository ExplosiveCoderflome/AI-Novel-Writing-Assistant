import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { ReactNode } from "react";
import { AppDialogContent, Dialog, DialogTrigger } from "@/components/ui/dialog";
import { useDesktopUpdater } from "@/lib/desktop";
import { ReleaseNotesContent } from "./DesktopReleaseNotesDialog";
import { CURRENT_DESKTOP_RELEASE_NOTES as notes } from "./desktopReleaseNotes";
import DesktopUpdatePanel from "./DesktopUpdatePanel";

interface DesktopUpdateDialogProps {
  trigger: ReactNode;
}

export default function DesktopUpdateDialog({ trigger }: DesktopUpdateDialogProps) {
  useUiTranslation("layout");
  const updater = useDesktopUpdater();

  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <AppDialogContent
        className="max-w-2xl"
        title={uiI18n.t("versionAndUpdates", {ns: "layout"})}
        description={uiI18n.t("desktopUpdateDialogDescription", {ns: "layout"})}
      >
        <DesktopUpdatePanel updater={updater} />
        <details className="mt-4 border-t pt-4">
          <summary className="cursor-pointer text-sm font-medium">{notes.title} · v{notes.version}</summary>
          <div className="pt-3"><ReleaseNotesContent /></div>
        </details>
      </AppDialogContent>
    </Dialog>
  );
}
