import { useEffect, useState, type ReactElement } from "react";
import { useTranslation } from "@/i18n";
import { AppDialogContent, Dialog, DialogTrigger } from "@/components/ui/dialog";
import { formatAppDisplayVersion } from "@ai-novel/shared/diagnostics";
import { APP_BUILD_CHANNEL, APP_BUILD_SHA, APP_RUNTIME } from "@/lib/constants";
import { CURRENT_DESKTOP_RELEASE_NOTES as notes } from "./desktopReleaseNotes";

const SEEN_PREFIX = "ai-novel.desktop.release-notes.seen.";

export function ReleaseNotesContent() {
  const { t } = useTranslation("layout");
  return (
    <div className="space-y-4 break-words text-sm leading-6">
      <p className="font-medium text-foreground">{notes.summary}</p>
      <ul className="list-disc space-y-2 pl-5 text-muted-foreground marker:text-primary">
        {notes.items.map(item => <li key={item}>{item}</li>)}
      </ul>
      {notes.credits.length > 0 && (
        <section className="space-y-2 border-t pt-4">
          <h3 className="font-semibold text-foreground">{t("presentation.release.credits")}</h3>
          {notes.creditIntro && <p>{notes.creditIntro}</p>}
          <ul className="space-y-2 text-muted-foreground">
            {notes.credits.map(credit => <li key={credit}>{credit}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

export default function DesktopReleaseNotesDialog({ trigger }: { trigger?: ReactElement }) {
  const { t } = useTranslation("layout");
  const [open, setOpen] = useState(false);
  const autoShow = APP_RUNTIME === "desktop" && !trigger && notes.version !== "0.0.0";
  useEffect(() => {
    if (!autoShow) return;
    const key = SEEN_PREFIX + notes.version;
    if (window.localStorage.getItem(key) === "true") return;
    window.localStorage.setItem(key, "true");
    setOpen(true);
  }, [autoShow]);

  if (!trigger && !autoShow) return null;
  const versionLabel = formatAppDisplayVersion(notes.version, {
    channel: APP_BUILD_CHANNEL,
    sha: APP_BUILD_SHA,
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <AppDialogContent
        className="max-w-xl"
        title={notes.title}
        description={APP_RUNTIME === "desktop"
          ? t("desktopVersionReady", { value1: versionLabel })
          : t("currentVersionLabel", { versionLabel })}
      >
        <ReleaseNotesContent />
      </AppDialogContent>
    </Dialog>
  );
}
