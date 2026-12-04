import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { Database, ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import { getRagSettings } from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import StyleEngineRuntimeSettingsCard from "../components/StyleEngineRuntimeSettingsCard";
import { SettingsShell } from "../components/SettingsShell";

export default function KnowledgeSettingsPage() {
  useUiTranslation("settingsPages");
  const ragQuery = useQuery({ queryKey: queryKeys.settings.rag, queryFn: getRagSettings });
  const rag = ragQuery.data?.data;
  return (
    <SettingsShell title={uiI18n.t("knowledgeAndStyles", {ns: "settingsPages"})} description={uiI18n.t("theseOptionalFeaturesHelpAiUnderstandYourReferenceMaterial", {ns: "settingsPages"})}>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Database className="h-4 w-4" />{uiI18n.t("knowledgeRetrieval", {ns: "settingsPages"})}</CardTitle>
          <CardDescription>
            {ragQuery.isLoading ? uiI18n.t("loadingRetrievalStatus", {ns: "settingsPages"}) : rag?.enabled ? uiI18n.t("knowledgeRetrievalIsEnabledWith", {ns: "settingsPages", value1: uiTextValue((rag.embeddingModel || uiI18n.t("defaultEmbeddingModel", {ns: "settingsPages"})), "template")}) : uiI18n.t("knowledgeRetrievalIsDisabledBookSetupAndChapterProduction", {ns: "settingsPages"})}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{uiI18n.t("manageTheEmbeddingModelDatabaseUrlIndexingAndRecall", {ns: "settingsPages"})}</p>
          <Button asChild variant="outline"><Link to="/knowledge?tab=settings">{uiI18n.t("configureRetrieval", {ns: "settingsPages"})}<ExternalLink className="h-4 w-4" /></Link></Button>
        </CardContent>
      </Card>
      <StyleEngineRuntimeSettingsCard />
    </SettingsShell>
  );
}
