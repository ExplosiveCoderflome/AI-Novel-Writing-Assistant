import { actionFeedback, type UiFeedback, useTranslation as useUiTranslation } from "@/i18n";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getAutoDirectorIssuePolicy,
  saveAutoDirectorIssuePolicy,
} from "@/api/settings";
import { queryKeys } from "@/api/queryKeys";
import { AutoDirectorBrowserNotificationSettingsCard } from "./AutoDirectorBrowserNotificationSettingsCard";
import { AutoDirectorIssuePolicyCard } from "./AutoDirectorIssuePolicyCard";
import { ChapterBudgetSettingsSection } from "./director/ChapterBudgetSettingsSection";

export default function AutoDirectorSettingsSection(props: {
  onActionResult: (message: UiFeedback) => void;
}) {
  useUiTranslation("settingsPages");
  const { onActionResult } = props;
  const queryClient = useQueryClient();

  const issuePolicyQuery = useQuery({
    queryKey: queryKeys.settings.autoDirectorIssuePolicy,
    queryFn: getAutoDirectorIssuePolicy,
  });

  const saveIssuePolicyMutation = useMutation({
    mutationFn: saveAutoDirectorIssuePolicy,
    onSuccess: async (response) => {
      onActionResult(actionFeedback(response, { key: "settingsPages:issueHandlingRulesSaved" }));
      await queryClient.invalidateQueries({ queryKey: queryKeys.settings.autoDirectorIssuePolicy });
    },
    onError: (error) => {
      onActionResult(error instanceof Error ? error : { key: "settingsPages:issueHandlingRulesSaveFailed" });
    },
  });

  return (
    <>
      <ChapterBudgetSettingsSection />
      <AutoDirectorBrowserNotificationSettingsCard onActionResult={onActionResult} />
      <AutoDirectorIssuePolicyCard
        policy={issuePolicyQuery.data?.data}
        isLoading={issuePolicyQuery.isLoading}
        isSaving={saveIssuePolicyMutation.isPending}
        onSave={(nextPolicy) => saveIssuePolicyMutation.mutate(nextPolicy)}
      />
    </>
  );
}
