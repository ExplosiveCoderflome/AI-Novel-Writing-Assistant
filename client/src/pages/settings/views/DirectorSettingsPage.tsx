import { useQuery } from "@tanstack/react-query";
import { Database, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import { getRagSettings } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { i18n as uiI18n, toUiText as uiTextValue, useFeedbackState, useTranslation as useUiTranslation } from "@/i18n";
import AutoDirectorSettingsSection from "../AutoDirectorSettingsSection";
import SettingsActionResult from "../SettingsActionResult";
import { SettingsShell } from "../components/SettingsShell";
import StyleEngineRuntimeSettingsCard from "../components/StyleEngineRuntimeSettingsCard";
import { useSettingsModal } from "../settingsModalState";

export default function DirectorSettingsPage() {
  const { t } = useUiTranslation(["settingsPages", "settings"]);
  const { closeSettings } = useSettingsModal();
  const [message, setMessage] = useFeedbackState();
  const ragQuery = useQuery({ queryKey: queryKeys.settings.rag, queryFn: getRagSettings });
  const rag = ragQuery.data?.data;

  return (
    <SettingsShell
      title={t("settings:modal.tabs.director")}
      description={t("settings:modal.tabs.directorDescription")}
    >
      <AutoDirectorSettingsSection onActionResult={setMessage} />
      <SettingsActionResult message={message} />

      <section className="space-y-4 border-t border-border/60 pt-5">
        <div className="space-y-0.5">
          <h2 className="text-sm font-semibold text-foreground">
            {t("settings:modal.knowledgeAndStyleSectionTitle")}
          </h2>
          <p className="text-xs leading-5 text-muted-foreground">
            {uiI18n.t("theseOptionalFeaturesHelpAiUnderstandYourReferenceMaterial", { ns: "settingsPages" })}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/35 px-4 py-3.5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Database className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
              <span>{uiI18n.t("knowledgeRetrieval", { ns: "settingsPages" })}</span>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              {ragQuery.isLoading
                ? uiI18n.t("loadingRetrievalStatus", { ns: "settingsPages" })
                : rag?.enabled
                  ? uiI18n.t("knowledgeRetrievalIsEnabledWith", {
                    ns: "settingsPages",
                    value1: uiTextValue(rag.embeddingModel || uiI18n.t("defaultEmbeddingModel", { ns: "settingsPages" }), "template"),
                  })
                  : uiI18n.t("knowledgeRetrievalIsDisabledBookSetupAndChapterProduction", { ns: "settingsPages" })}
            </p>
          </div>
          <Button asChild variant="outline" size="sm" onClick={closeSettings}>
            <Link to="/knowledge?tab=settings">
              {uiI18n.t("configureRetrieval", { ns: "settingsPages" })}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>

        <StyleEngineRuntimeSettingsCard />
      </section>
    </SettingsShell>
  );
}
