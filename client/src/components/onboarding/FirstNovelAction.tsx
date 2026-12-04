import { ArrowRight } from "lucide-react";
import { Link } from "react-router-dom";
import type { FirstNovelOnboardingProjection } from "@ai-novel/shared/types/onboarding";
import { Button } from "@/components/ui/button";
import { useCreationSetup } from "./CreationSetupContext";
import { localizeMessage, useTranslation } from "@/i18n";

export function FirstNovelAction({ action }: { action: FirstNovelOnboardingProjection["primaryAction"] }) {
  useTranslation("onboarding");
  const { openQuickSetup } = useCreationSetup();
  const label = <>{localizeMessage(action.labelUiMessage, action.label)}<ArrowRight className="h-4 w-4" aria-hidden="true" /></>;
  return action.kind === "open_quick_setup"
    ? <Button onClick={openQuickSetup}>{label}</Button>
    : <Button asChild><Link to={action.route}>{label}</Link></Button>;
}
