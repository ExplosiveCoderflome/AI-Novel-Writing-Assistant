import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { OutlineDocument } from "@ai-novel/shared/types/outline";
import type { OutlineConversationResult, OutlineConversationTurn } from "@ai-novel/shared/types/agentConversation/outline";
import { apiClient } from "@/api/client";
import { AgentConversation, type AgentConversationAdapter } from "@/components/agentConversation/AgentConversation";

const inline = { errorPresentation: "inline" } as const;
const labels: Record<string, string> = { get pending() { return uiI18n.t("currentAwaitingConfirmation", {ns: "outlines"}); }, get superseded() { return uiI18n.t("currentFollowUpProposalAvailable", {ns: "outlines"}); }, get applied() { return uiI18n.t("currentAccepted", {ns: "outlines"}); }, get partially_applied() { return uiI18n.t("currentPartiallyAccepted", {ns: "outlines"}); }, get rejected() { return uiI18n.t("currentDiscarded", {ns: "outlines"}); }, get stale() { return uiI18n.t("currentANewerOutlineRevisionIsAvailable", {ns: "outlines"}); } };
function proposalStatus(result: OutlineConversationResult, version: number) {
  if (result.status === "pending" && result.baseVersion !== version) return uiI18n.t("currentANewerOutlineRevisionIsAvailable", {ns: "outlines"});
  const label = labels[result.status] ?? uiI18n.t("currentFinished", {ns: "outlines"});
  return result.adoptedVersion && ["applied", "partially_applied"].includes(result.status)
    ? uiI18n.t("currentStatusAdopted", {ns:"outlines",label,version:result.adoptedVersion}) : label;
}
const welcomeIdea = { get title() { return uiI18n.t("currentWhatIdeaStartsYourStory", {ns: "outlines"}); }, get body() { return uiI18n.t("currentStartWithAPersonAnUnexpectedEventOr", {ns: "outlines"}); },
  starters: [{ get label() { return uiI18n.t("currentIOnlyHaveASceneInMind", {ns: "outlines"}); }, text: "我有一个画面，想从它开始构思故事。你可以先问我一个问题吗？" },
    { get label() { return uiI18n.t("currentHelpMeFindAStoryDirection", {ns: "outlines"}); }, text: "我还没想好写什么。请给我两个不同的故事方向，让我选一个继续聊。" }] };
const welcomeEdit = { get title() { return uiI18n.t("currentHowWouldYouLikeToAdjustTheWhole", {ns: "outlines"}); }, get body() { return uiI18n.t("currentDiscussTheStorylineCharacterRelationshipsAndChapterArrangement", {ns: "outlines"}); },
  starters: [{ get label() { return uiI18n.t("currentCheckWhetherTheOpeningEngagesReaders", {ns: "outlines"}); }, text: "请读一遍开篇，告诉我哪里最吸引人，哪里还可以改。先聊思路。" },
    { get label() { return uiI18n.t("currentReviewSetupsAndPayoffs", {ns: "outlines"}); }, text: "帮我梳理大纲里还没有回收的伏笔，提出可以落到具体卷章的调整。" }] };

interface Props {
  projectId: string; version: number; document: OutlineDocument; starting: boolean; dirty: boolean;
  value: string; onChange: (value: string) => void; onSent: (turnId: string) => void; onOpenResult: (id: string) => void;
}
export function OutlineConversation({ projectId, version, document, starting, dirty, value, onChange, onSent, onOpenResult }: Props) {
  useUiTranslation("outlines");
  const queryKey = ["agent-conversation", "outline-workbench", projectId];
  const url = `/outlines/${projectId}/conversation`;
  const adapter: AgentConversationAdapter<OutlineConversationResult> = {
    streamUrl: turnId => apiClient.getUri({url: url + "/turns/" + encodeURIComponent(turnId) + "/stream"}),
    queryKey, load: async () => (await apiClient.get(url, inline)).data.data as OutlineConversationTurn[],
    send: async input => { const response = await apiClient.post(url + "/turns", { ...input, baseVersion: version }, inline); onSent(response.data.data.turnId); },
    interrupt: turnId => apiClient.post(url + "/interrupt", { turnId }, inline),
  };
  const idea = starting || !(document.story.premise || document.story.synopsis || document.chapters.length || document.volumes.length || document.characters.length || document.payoffs.length || document.facts.length);
  return <div className="outline-conversation-host">
    <AgentConversation adapter={adapter} confirmationHint={uiI18n.t("currentChangesEnterTheOutlineAfterYourConfirmation", {ns: "outlines"})} title={uiI18n.t("currentOutlineAssistant", {ns: "outlines"})} context={uiI18n.t("currentFullOutlineContext", {ns:"outlines",version})} welcome={idea ? welcomeIdea : welcomeEdit}
      inputLabel={uiI18n.t("currentMessageTheOutlineAssistant", {ns: "outlines"})} placeholder={idea ? uiI18n.t("currentDescribeAPersonSceneOrLineOfDialogue", {ns: "outlines"}) : uiI18n.t("currentHowWouldYouLikeToAdjustTheOutline", {ns: "outlines"})}
      followUpPlaceholder={uiI18n.t("currentWhichPartsOfThisProposalWouldYouLike", {ns: "outlines"})}
      initialAction={uiI18n.t("currentSendToTheOutlineAssistant", {ns: "outlines"})} followUpAction={(result, n) => result.draftSummary ? uiI18n.t("currentFollowUpDraftTitle", {ns:"outlines",title:result.draftSummary.title}) : uiI18n.t("currentFollowUpProposalRound", {ns:"outlines",number:n})} versionLabel={v => uiI18n.t("currentOutlineVersionLabel", {ns:"outlines",version:v})}
      maxLength={6000} disabled={dirty} value={value} onChange={onChange}
      canContinue={result => ["pending", "applied", "partially_applied"].includes(result.status)}
      describeResult={result => proposalStatus(result, version)}
      draftPreview={({ draftSummary: d }) => d && ({
        title: d.title, counts: uiI18n.t("currentDraftSummaryCounts", {ns:"outlines",volumeCount:d.volumeCount,chapterCount:d.chapterCount,characterCount:d.characterCount}),
      })}
      followUpTopic={(result, number) => result.draftSummary ? uiI18n.t("currentTopicDraft", {ns:"outlines",title:result.draftSummary.title})
        : result.kind === "edit" ? uiI18n.t("currentTopicEdit", {ns:"outlines",title:document.story.title}) : uiI18n.t("currentTopicInitial", {ns:"outlines",number})}
      onOpenResult={onOpenResult} />
  </div>;
}
