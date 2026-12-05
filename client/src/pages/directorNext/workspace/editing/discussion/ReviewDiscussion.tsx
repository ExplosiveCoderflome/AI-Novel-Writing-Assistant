import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { apiClient } from "@/api/client";
import { directorCharacterProfilePath } from "@/api/directorCharacterProfile";
import { AgentConversation, type AgentConversationAdapter } from "@/components/agentConversation/AgentConversation";
import { Button } from "@/components/ui/button";
import type { AgentConversationTurn } from "@ai-novel/shared/types/agentConversation/turn";
import { castFieldLabels } from "@ai-novel/shared/types/director/castReview/discussion";
import { volumeFieldLabels } from "@ai-novel/shared/types/director/volumeReview/discussion";
import type { ReviewChange, ReviewProposal } from "@ai-novel/shared/types/director/review/fieldSuggestions";

const labels = { ...castFieldLabels, ...volumeFieldLabels };
const fieldMessages = {
  personality: "discussionPersonality", storyFunction: "discussionStoryFunction", currentGoal: "discussionCurrentGoal",
  summary: "discussionVolumeSummary", mainPromise: "discussionReaderPromise", climax: "discussionVolumeClimax", nextVolumeHook: "discussionNextVolumeHook",
} as const;
type Proposal = ReviewProposal<string>;
type Scope = {type:"final_review";sourceHash:string;finding:number|"all"} | { type: "character_cast" | "character_profile" } | {type:"chapter_batch_closed"; bodyHash:string} | { type: "volume_strategy" | "chapter_task_sheet"; planVersionId: string };

const inline = { errorPresentation: "inline" } as const;
interface Props {
  novelId: string; runId?: string; version?: number; scope: Scope; subject: { id: string; title: string };
  base: Record<string, string>; draft: Record<string, string>; disabled: boolean;
  message: string; onMessage: (value: string) => void;
  fieldLabels?: Record<string,string>;
  lockedField?: string;
  onRenameSuggested?: (name: string) => void;
  onAccept: (changes: ReviewChange<string>[]) => void;
}

function Suggestions({ proposal, draft, disabled, onAccept, fieldLabels, lockedField, onRenameSuggested }: {
  fieldLabels: Record<string,string>; proposal: Proposal; draft: Record<string, string>; disabled: boolean; onAccept: Props["onAccept"];
  lockedField?: string;
  onRenameSuggested?: (name: string) => void;
}) {
  useUiTranslation("characterRename");
  useUiTranslation("directorNext");
  const [picked, setPicked] = useState(() => new Set(proposal.changes.map(item => item.field)));
  const selectable = proposal.changes.filter(item => item.field !== lockedField && draft[item.field] === item.before);
  const selected = selectable.filter(item => picked.has(item.field));
  return <div className="space-y-3">
    {proposal.changes.map(item => {
      const accepted = draft[item.field] === item.value;
      const locked = item.field === lockedField;
      const available = !locked && draft[item.field] === item.before;
      return <div key={item.field} className="space-y-1.5 border-b border-border/40 pb-3">
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" disabled={disabled || !available} checked={accepted || (available && picked.has(item.field))}
            onChange={event => { const checked = event.target.checked; setPicked(previous => {
              const next = new Set(previous);
              if (checked) next.add(item.field); else next.delete(item.field);
              return next;
            }); }}/>
          {fieldLabels[item.field]}
        </label>
        <p className="whitespace-pre-wrap text-muted-foreground"><UiText namespace="directorNext" messageKey="discussionOriginal" values={{value1: (item.before || uiI18n.t("discussionNotFilled", {ns: "directorNext"}))}} /></p>
        <p className="whitespace-pre-wrap"><UiText namespace="directorNext" messageKey="discussionSuggested" values={{value: (item.value)}} /></p>
        <p className="text-sm text-muted-foreground">{item.reason}</p>
        {locked ? item.field === "name" && onRenameSuggested ? <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => onRenameSuggested(item.value)}>{uiI18n.t("openRename", {ns: "characterRename"})}</Button> : <p className="text-xs">{uiI18n.t("discussionLocked", {ns: "directorNext"})}</p>
          : !available && <p className="text-xs">{accepted ? uiI18n.t("discussionAccepted", {ns: "directorNext"}) : uiI18n.t("discussionDraftChanged", {ns: "directorNext"})}</p>}
      </div>;
    })}
    {selectable.length > 0 && <Button type="button" size="sm" disabled={disabled || !selected.length} onClick={() => onAccept(selected)}><UiText namespace="directorNext" messageKey="discussionAcceptSelected" values={{length: (selected.length)}} /></Button>}
  </div>;
}

function presentation(scope: Scope, version: number | undefined, title: string) {
  if (scope.type === "character_profile") return {
    path: "characters", key: "director-character-profile", assistant: uiI18n.t("discussionCharacterAssistant", {ns: "directorNext"}),
    welcome: {title: uiI18n.t("discussionProfileTitle", {ns: "directorNext", title}), body: uiI18n.t("discussionProfileBody", {ns: "directorNext"}),
      starters: [{label: uiI18n.t("discussionDistinctCharacter", {ns: "directorNext"}), text: "保留这个人的关键经历，给出能让人物更有辨识度的改法。"}]},
    hint: uiI18n.t("discussionProfileHint", {ns: "directorNext"}), placeholder: uiI18n.t("discussionProfilePlaceholder", {ns: "directorNext"}),
  };
  if(scope.type==="final_review") return {path:"final-review",key:"director-final-review",assistant:uiI18n.t("discussionFinalAssistant", {ns: "directorNext"}),
    welcome:{title:scope.finding==="all"?uiI18n.t("discussionFinalAllTitle", {ns: "directorNext"}):uiI18n.t("discussionFinalIssueTitle", {ns: "directorNext"}),body:uiI18n.t("discussionFinalBody", {ns: "directorNext"}),starters:[{label:uiI18n.t("discussionParagraphChanges", {ns: "directorNext"}),text:scope.finding==="all"?"通读本章，对需要打磨的段落给出具体修改建议。":"针对选中的检查问题，给出可以逐段采纳的修改建议。"}]},hint:uiI18n.t("discussionFinalHint", {ns: "directorNext"}),placeholder:uiI18n.t("discussionFinalPlaceholder", {ns: "directorNext"})};
  if (scope.type === "chapter_batch_closed") return {
    path:`prose-review/${version}/versions/${encodeURIComponent(scope.bodyHash)}/chapters`,key:"director-prose",assistant:uiI18n.t("discussionProseAssistant", {ns: "directorNext"}),
    welcome:{title:uiI18n.t("discussionProseTitle", {ns: "directorNext"}),body:uiI18n.t("discussionProseBody", {ns: "directorNext"}),starters:[
      {label:uiI18n.t("discussionSlowPacing", {ns: "directorNext"}),text:"读一遍本章，告诉我哪里节奏慢，为什么。"},
      {label:uiI18n.t("discussionEndingResonance", {ns: "directorNext"}),text:"保留本章发生的事，帮我改一改结尾，给读者留一点余味。"},
    ]},hint:uiI18n.t("discussionProseHint", {ns: "directorNext"}),placeholder:uiI18n.t("discussionProsePlaceholder", {ns: "directorNext"}),
  };
  if (scope.type === "chapter_task_sheet") return {
    path: `chapter-review/${version}/plans/${encodeURIComponent(scope.planVersionId)}/chapters`, key: "director-chapter", assistant:uiI18n.t("discussionChapterAssistant", {ns: "directorNext"}),
    welcome:{ title: uiI18n.t("discussionChapterTitle", {ns: "directorNext"}), body:uiI18n.t("discussionChapterBody", {ns: "directorNext"}), starters:[
      {label:uiI18n.t("discussionChapterProgress", {ns: "directorNext"}), text:"结合本章路线，解释主角要做什么、会遇到什么阻力。"},
      {label:uiI18n.t("discussionSecondSceneCost", {ns: "directorNext"}), text:"帮我调整第二场的转折，让主角必须做一个有代价的选择。"},
    ]}, hint:uiI18n.t("discussionChapterHint", {ns: "directorNext"}), placeholder:uiI18n.t("discussionChapterPlaceholder", {ns: "directorNext"}),
  };
  if (scope.type === "volume_strategy") return {
    path:`volume-review/${version}/plans/${encodeURIComponent(scope.planVersionId)}/volumes`, key:"director-volume", assistant:uiI18n.t("discussionVolumeAssistant", {ns: "directorNext"}),
    welcome:{ title:uiI18n.t("discussionVolumeTitle", {ns: "directorNext", title}), body:uiI18n.t("discussionVolumeBody", {ns: "directorNext"}), starters:[
      {label:uiI18n.t("discussionClimaxPromise", {ns: "directorNext"}),text:"这卷的高潮能兑现前面给读者的期待吗？说说你的判断。"},
      {label:uiI18n.t("discussionClimaxCost", {ns: "directorNext"}),text:"保留本卷的主线，让主角在高潮做一个更有代价的选择。"},
    ]}, hint:uiI18n.t("discussionVolumeHint", {ns: "directorNext"}), placeholder:uiI18n.t("discussionVolumePlaceholder", {ns: "directorNext"}),
  };
  return {path:`cast-review/${version}/characters`, key:"director-cast", assistant:uiI18n.t("discussionCharacterAssistant", {ns: "directorNext"}),
    welcome:{title:uiI18n.t("discussionCastTitle", {ns: "directorNext", title}), body:uiI18n.t("discussionCastBody", {ns: "directorNext"}), starters:[
      {label:uiI18n.t("discussionCharacterGoal", {ns: "directorNext"}),text:"结合开书方向，说说这个角色最想做成什么事，为什么。"},
      {label:uiI18n.t("discussionCharacterAgency", {ns: "directorNext"}),text:"保留现有的人物关系，让这个角色主动做一个影响剧情的选择。"},
    ]}, hint:uiI18n.t("discussionCastHint", {ns: "directorNext"}), placeholder:uiI18n.t("discussionCastPlaceholder", {ns: "directorNext"}),
  };
}

export function ReviewDiscussion({ novelId, runId, version, subject, scope, base, draft, fieldLabels = labels, lockedField, onRenameSuggested, disabled, message, onMessage, onAccept }: Props) {
  useUiTranslation("characterRename");
  useUiTranslation("directorNext");
  const config = presentation(scope, version, subject.title);
  const displayLabels = Object.fromEntries(Object.entries(fieldLabels).map(([field, label]) => [field,
    scope.type === "final_review" || scope.type === "chapter_batch_closed"
      ? uiI18n.t("discussionParagraphLabel", {ns: "directorNext", paragraph: field})
      : Object.hasOwn(fieldMessages, field) ? uiI18n.t(fieldMessages[field as keyof typeof fieldMessages], {ns: "directorNext"}) : label,
  ]));
  const root = `/director-next/novels/${encodeURIComponent(novelId)}`;
  const url = scope.type === "character_profile" ? directorCharacterProfilePath(novelId, subject.id) + "/conversation"
    : scope.type==="final_review" ? `${root}/final-review/chapters/${encodeURIComponent(subject.id)}/${scope.sourceHash}/findings/${scope.finding}/conversation` : `${root}/runs/${encodeURIComponent(runId!)}/${config.path}/${encodeURIComponent(subject.id)}/conversation`;
  const adapter: AgentConversationAdapter<Proposal> = {
    queryKey: ["agent-conversation", config.key, novelId, ...(scope.type==="final_review" ? [scope.sourceHash,String(scope.finding)] : scope.type==="character_profile" ? [] : [runId!, String(version)]), ...("planVersionId" in scope ? [scope.planVersionId] : "bodyHash" in scope ? [scope.bodyHash] : []), subject.id],
    load: async () => (await apiClient.get(url, inline)).data.data as AgentConversationTurn<Proposal>[],
    send: input => apiClient.post(url + "/turns", { ...input, base, draft }, inline),
    interrupt: id => apiClient.post(url + "/turns/" + encodeURIComponent(id) + "/interrupt", {}, inline),
    streamUrl: id => apiClient.getUri({ url: url + "/turns/" + encodeURIComponent(id) + "/stream" }),
  };
  return <div className="min-w-0 [container-type:inline-size] lg:flex lg:min-h-0 lg:[&_.agent-feed]:overflow-y-auto">
    <AgentConversation adapter={adapter} title={config.assistant} context={uiI18n.t("discussionContext", {ns: "directorNext", title: subject.title})}
      welcome={config.welcome} confirmationHint={config.hint} inputLabel={uiI18n.t("discussionInputLabel", {ns: "directorNext", title: subject.title})}
      placeholder={config.placeholder} followUpPlaceholder={uiI18n.t("discussionFollowUpPlaceholder", {ns: "directorNext"})}
      initialAction={uiI18n.t("discussionSendTo", {ns: "directorNext", assistant: config.assistant})} followUpAction={(_, number) => uiI18n.t("discussionFollowUpAction", {ns: "directorNext", number})} followUpTopic={(_, number) => uiI18n.t("discussionFollowUpTopic", {ns: "directorNext", number})}
      versionLabel={() => subject.title} disabled={disabled} maxLength={4000}
      value={message} onChange={onMessage} canContinue={() => true} describeResult={result => uiI18n.t("discussionSuggestionCount", {ns: "directorNext", length: result.changes.length})}
      renderResult={(proposal, busy) => <Suggestions fieldLabels={displayLabels} key={proposal.id} proposal={proposal} draft={draft}
        disabled={busy || disabled} lockedField={lockedField} onRenameSuggested={onRenameSuggested} onAccept={onAccept}/>}/>
  </div>;
}
