import {candidateFieldLabels as candidateFieldLabel,candidateProposalStatusLabels as labels} from "@/lib/directorPresentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { AgentConversationTurn } from "@ai-novel/shared/types/agentConversation/turn";
import { type CandidateProposal, type CandidateStoryField } from "@ai-novel/shared/types/director/candidateReview";
import type { DirectorCandidate } from "@ai-novel/shared/types/novelDirector";
import { apiClient, type ApiHttpError } from "@/api/client";
import { queryKeys } from "@/api/queryKeys";
import { AgentConversation, type AgentConversationAdapter } from "@/components/agentConversation/AgentConversation";
import { Button } from "@/components/ui/button";

const inline = { errorPresentation: "inline" } as const;

interface Props {
  taskId: string; batchId: string; candidate: DirectorCandidate; disabled: boolean;
  context: ReactNode;
  draft: string;
  onDraftChange: (value: string) => void;
  onApplied: (batchId: string, candidate: DirectorCandidate) => void;
}

function ProposalReview({ proposal, disabled, apply }: {
  proposal: CandidateProposal; disabled: boolean; apply: (fields: CandidateStoryField[]) => void;
}) {
  useUiTranslation("novelSetup");
  const [fields, setFields] = useState(proposal.changes.map(item => item.field));
  const pending = proposal.status === "pending";
  return <div className="space-y-3">
    {proposal.changes.map(item => <div key={item.field} className="space-y-1.5 border-b border-border/45 pb-3">
      <label className="flex items-center gap-2 font-medium">
        {pending && <input type="checkbox" checked={fields.includes(item.field)} disabled={disabled}
          onChange={e => setFields(previous => e.target.checked ? [...previous, item.field] : previous.filter(field => field !== item.field))} />}
        {candidateFieldLabel[item.field]}
        {proposal.appliedFields.includes(item.field) && <small className="text-muted-foreground">{uiI18n.t("openingApplied", {ns: "novelSetup"})}</small>}
      </label>
      <p className="text-muted-foreground">{uiI18n.t("openingOriginal",{ns:"novelSetup",value1:item.before})}</p>
      <p>{uiI18n.t("openingSuggested",{ns:"novelSetup",value1:item.value})}</p>
      <p className="text-sm text-muted-foreground">{item.reason}</p>
    </div>)}
    {pending && <Button type="button" size="sm" onClick={() => apply(fields)} disabled={disabled || !fields.length}>
      {uiI18n.t("openingApplySelectedChanges",{ns:"novelSetup",value1:fields.length})}
    </Button>}
  </div>;
}

export function CandidateDiscussion({ taskId, batchId, candidate, disabled, onApplied, context, draft, onDraftChange }: Props) {
  useUiTranslation("novelSetup");
  const client = useQueryClient();
  const key = ["agent-conversation", "opening-candidate", taskId, batchId, candidate.id];
  const url = `/novels/director/tasks/${encodeURIComponent(taskId)}/batches/${encodeURIComponent(batchId)}/candidates/${encodeURIComponent(candidate.id)}/conversation`;
  async function refreshCandidate() {
    await client.invalidateQueries({ queryKey: queryKeys.tasks.detail("novel_workflow", taskId) });
  }
  const apply = useMutation({
    mutationKey: ["apply-opening-candidate", taskId],
    mutationFn: async ({ id, fields }: { id: string; fields: CandidateStoryField[] }) =>
      (await apiClient.post(url + "/proposals/" + encodeURIComponent(id) + "/apply", { fields }, inline)).data.data as DirectorCandidate,
    onSuccess: result => onApplied(batchId, result),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: key }), refreshCandidate()]),
  });
  const adapter: AgentConversationAdapter<CandidateProposal> = {
    queryKey: key,
    load: async () => (await apiClient.get(url, inline)).data.data as AgentConversationTurn<CandidateProposal>[],
    send: async input => {
      try { await apiClient.post(url + "/turns", { ...input, revision: candidate.reviewRevision ?? 0 }, inline); }
      catch (error) { if ((error as ApiHttpError).status === 409) await refreshCandidate(); throw error; }
    },
    interrupt: id => apiClient.post(url + "/turns/" + encodeURIComponent(id) + "/interrupt", {}, inline),
    streamUrl: id => apiClient.getUri({ url: url + "/turns/" + encodeURIComponent(id) + "/stream" }),
  };
  return <>
      <AgentConversation adapter={adapter} title={uiI18n.t("openingNovelOpeningAssistant", {ns: "novelSetup"})} context={context}
        confirmationHint={uiI18n.t("openingApplyChangesToThisCandidateThenChoose",{ns:"novelSetup"})} inputLabel={uiI18n.t("openingWhatWouldYouLikeToDiscussAbout",{ns:"novelSetup"})}
        welcome={{ title: candidate.hookStrategy?.trim() ? candidateFieldLabel.hookStrategy : uiI18n.t("openingStorySynopsis",{ns:"novelSetup"}),
          body: candidate.hookStrategy?.trim() || candidate.logline,
          starters: [{ label: uiI18n.t("openingWhichSceneCouldOpenTheFirstChapter",{ns:"novelSetup"}), text: "结合这套方向，聊聊第一章可以从哪一幕切入，以及为什么。" },
            { label: uiI18n.t("openingCouldTheProtagonistMakeAnotherChoice",{ns:"novelSetup"}), text: "保留故事背景，让主角在开局做一个不同的选择，会怎样改变后面的冲突？" }] }}
        placeholder={uiI18n.t("openingWhatDoYouLikeWhatWouldYou", {ns: "novelSetup"})} followUpPlaceholder={uiI18n.t("openingWhatWouldYouKeepOrChangeFrom",{ns:"novelSetup"})}
        initialAction={uiI18n.t("openingSendToTheNovelOpeningAssistant",{ns:"novelSetup"})} followUpAction={(_, n) => uiI18n.t("openingFollowUpOnRound",{ns:"novelSetup",n})} followUpTopic={(_, n) => uiI18n.t("openingDiscussRound",{ns:"novelSetup",n})}
        versionLabel={v => uiI18n.t("openingCandidateDraft",{ns:"novelSetup",value1:Number(v)+1})} disabled={disabled || apply.isPending} maxLength={4000}
        value={draft} onChange={onDraftChange} canContinue={result => result.status !== "superseded"}
        describeResult={result => result.status === "applied" ? uiI18n.t("openingAppliedChanges",{ns:"novelSetup",value1:result.appliedFields.length}) : labels[result.status]}
        renderResult={(result, busy) => <ProposalReview key={result.id} proposal={result} disabled={disabled || busy || apply.isPending}
          apply={fields => apply.mutate({ id: result.id, fields })} />} />
      {apply.error && <p role="alert" className="px-4 pb-3 text-sm text-destructive">{apply.error.message}</p>}
  </>;
}
