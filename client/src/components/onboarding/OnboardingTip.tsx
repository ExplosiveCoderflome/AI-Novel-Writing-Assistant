import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useState } from "react";
import { Lightbulb, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dismissOnboardingTip, loadOnboardingTipDismissal } from "./onboardingTipState";

interface OnboardingTipProps {
  storageKey: string;
  title: string;
  description: string;
  next?: string;
}

function getTipStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export default function OnboardingTip({
  storageKey,
  title,
  description,
  next,
}: OnboardingTipProps) {
  useUiTranslation("onboarding");
  const [visibleKey, setVisibleKey] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    setVisibleKey(null);
    void loadOnboardingTipDismissal(storageKey, getTipStorage(), window.__AI_NOVEL_DESKTOP__)
      .then((dismissed) => {
        if (active) setVisibleKey(dismissed ? null : storageKey);
      });
    return () => { active = false; };
  }, [storageKey]);

  if (visibleKey !== storageKey) {
    return null;
  }
  const dismiss = () => {
    setVisibleKey(null);
    void dismissOnboardingTip(storageKey, getTipStorage(), window.__AI_NOVEL_DESKTOP__);
  };
  return (
    <aside className="flex items-start gap-3 rounded-xl border border-sky-200/80 bg-sky-50/70 px-4 py-3 text-sky-950">
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-100">
        <Lightbulb className="h-4 w-4 text-sky-700" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold">{title}</div>
        <p className="mt-1 text-xs leading-5 text-sky-900/75">{description}</p>
        {next ? <p className="mt-1 text-xs font-medium text-sky-800"><UiText namespace="onboarding" messageKey="nextStep" values={{next: (next)}} /></p> : null}
      </div>
      <Button type="button" variant="ghost" size="icon" className="h-7 w-7 shrink-0 text-sky-800 hover:bg-sky-100" onClick={dismiss} aria-label={uiI18n.t("dismissThisTip", {ns: "onboarding"})}>
        <X className="h-3.5 w-3.5" />
      </Button>
    </aside>
  );
}
