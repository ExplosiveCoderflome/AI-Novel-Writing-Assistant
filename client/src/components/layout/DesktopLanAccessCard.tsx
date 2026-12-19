import { useEffect, useState } from "react";
import { Copy, ExternalLink, RefreshCw } from "lucide-react";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { APP_RUNTIME } from "@/lib/constants";
import {
  getDesktopLanAccessSnapshot,
  restartDesktopApp,
  setDesktopLanAccessEnabled,
  type DesktopLanAccessSnapshot,
} from "@/lib/desktop";

async function copyTextWithLanFallback(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // LAN pages are commonly served over HTTP, where the Clipboard API may be unavailable.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("copy failed");
}

export default function DesktopLanAccessCard() {
  useUiTranslation("settingsPages");
  const isDesktop = APP_RUNTIME === "desktop";
  const [snapshot, setSnapshot] = useState<DesktopLanAccessSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isDesktop) return;
    let cancelled = false;
    setIsLoading(true);
    void getDesktopLanAccessSnapshot()
      .then((next) => {
        if (!cancelled) setSnapshot(next);
      })
      .catch((error) => {
        if (!cancelled) {
          toast.error(error instanceof Error ? error.message : uiI18n.t("lanAccessSaveFailed", { ns: "settingsPages" }));
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isDesktop]);

  if (!isDesktop) return null;

  const supported = snapshot?.supported !== false;

  const handleToggle = async () => {
    if (!snapshot || isSaving || !supported) return;
    try {
      setIsSaving(true);
      const next = await setDesktopLanAccessEnabled(!snapshot.enabled);
      if (next) {
        setSnapshot(next);
        toast.success(uiI18n.t("lanAccessRequiresRestart", { ns: "settingsPages" }));
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : uiI18n.t("lanAccessSaveFailed", { ns: "settingsPages" }));
    } finally {
      setIsSaving(false);
    }
  };

  const copyValue = async (value: string | null) => {
    if (!value) return;
    try {
      await copyTextWithLanFallback(value);
      toast.success(uiI18n.t("lanAccessCopied", { ns: "settingsPages" }));
    } catch {
      toast.error(uiI18n.t("lanAccessSaveFailed", { ns: "settingsPages" }));
    }
  };

  return (
    <Card className="min-w-0 overflow-hidden">
      <CardHeader className="pb-3">
        <CardTitle>{uiI18n.t("lanAccessTitle", { ns: "settingsPages" })}</CardTitle>
        <CardDescription className="leading-relaxed">
          {uiI18n.t("lanAccessDescription", { ns: "settingsPages" })}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isLoading && !snapshot ? (
          <p className="text-sm text-muted-foreground">{uiI18n.t("lanAccessLoading", { ns: "settingsPages" })}</p>
        ) : null}
        {!supported ? (
          <p className="rounded-lg bg-muted/40 px-3.5 py-3 text-sm text-muted-foreground">
            {uiI18n.t("lanAccessUnsupported", { ns: "settingsPages" })}
          </p>
        ) : null}
        {snapshot && supported ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/40 px-3.5 py-3">
              <div className="space-y-1">
                <p className="text-sm font-medium text-foreground">
                  {snapshot.running
                    ? uiI18n.t("lanAccessEnabled", { ns: "settingsPages" })
                    : uiI18n.t("lanAccessDisabled", { ns: "settingsPages" })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {uiI18n.t("lanAccessSecurityHint", { ns: "settingsPages" })}
                </p>
              </div>
              <Button type="button" variant={snapshot.enabled ? "outline" : "default"} disabled={isSaving} onClick={() => void handleToggle()}>
                {isSaving ? uiI18n.t("lanAccessSaving", { ns: "settingsPages" }) : snapshot.enabled ? uiI18n.t("lanAccessDisable", { ns: "settingsPages" }) : uiI18n.t("lanAccessEnable", { ns: "settingsPages" })}
              </Button>
            </div>
            {snapshot.restartRequired ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-3 text-sm">
                <p className="text-foreground">{uiI18n.t("lanAccessRequiresRestart", { ns: "settingsPages" })}</p>
                <Button type="button" size="sm" onClick={() => void restartDesktopApp()}>
                  <RefreshCw className="mr-1.5 size-4" aria-hidden="true" />
                  {uiI18n.t("lanAccessRestart", { ns: "settingsPages" })}
                </Button>
              </div>
            ) : null}
            {snapshot.running && snapshot.url ? (
              <div className="space-y-3 text-sm">
                <div className="space-y-1">
                  <p className="font-medium text-foreground">{uiI18n.t("lanAccessAddress", { ns: "settingsPages" })}</p>
                  <div className="flex min-w-0 items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-2.5 py-2 text-xs">{snapshot.url}</code>
                    <Button type="button" variant="outline" size="icon" aria-label={uiI18n.t("lanAccessCopyAddress", { ns: "settingsPages" })} onClick={() => void copyValue(snapshot.url)}>
                      <Copy className="size-4" aria-hidden="true" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" asChild aria-label={uiI18n.t("lanAccessOpenAddress", { ns: "settingsPages" })}>
                      <a href={snapshot.url} target="_blank" rel="noreferrer"><ExternalLink className="size-4" aria-hidden="true" /></a>
                    </Button>
                  </div>
                </div>
                {snapshot.accessToken ? (
                  <div className="space-y-1">
                    <p className="font-medium text-foreground">{uiI18n.t("lanAccessToken", { ns: "settingsPages" })}</p>
                    <div className="flex min-w-0 items-center gap-2">
                      <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-2.5 py-2 text-xs">{snapshot.accessToken}</code>
                      <Button type="button" variant="outline" size="icon" aria-label={uiI18n.t("lanAccessCopyToken", { ns: "settingsPages" })} onClick={() => void copyValue(snapshot.accessToken)}>
                        <Copy className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

