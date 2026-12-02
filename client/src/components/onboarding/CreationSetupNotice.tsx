import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, KeyRound } from "lucide-react";
import { getQuickSetupStatus } from "@/api/onboarding";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { useCreationSetup } from "./CreationSetupContext";

export default function CreationSetupNotice() {
  useUiTranslation("onboarding");
  const { openQuickSetup } = useCreationSetup();
  const statusQuery = useQuery({
    queryKey: queryKeys.settings.quickSetup,
    queryFn: getQuickSetupStatus,
    staleTime: 60_000,
  });
  const status = statusQuery.data?.data;
  if (statusQuery.isPending || statusQuery.isError || status?.readyForCreation) {
    return null;
  }
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-amber-300 bg-amber-50/80 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
          <KeyRound className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="font-semibold text-amber-950">{uiI18n.t("quickSetupReadyToStart", {ns: "onboarding"})}</div>
          <p className="mt-1 text-sm leading-6 text-amber-900/80">
            {status?.blockingReasons[0] ?? uiI18n.t("selectTextModelAutoRoutes", {ns: "onboarding"})}
          </p>
        </div>
      </div>
      <Button className="shrink-0" onClick={openQuickSetup}>
        {(uiI18n.t("quickSetup", {ns: "onboarding"}) + " ")}<ArrowRight className="h-4 w-4" />
      </Button>
    </section>
  );
}
