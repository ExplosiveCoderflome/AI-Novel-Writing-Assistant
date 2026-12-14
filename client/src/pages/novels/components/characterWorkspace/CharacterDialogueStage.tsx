import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { FormEvent } from "react";
import type { CharacterDialogueInfluence, CharacterDialogueInfluenceStatus } from "@ai-novel/shared/types/characterDialogue";
import type { CharacterConversationPolicy } from "@ai-novel/shared/types/characterConversation";
import type { CharacterConversationSessionView } from "@/api/characterConversation";
import { MessageCircle, Send, Sparkles } from "lucide-react";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface CharacterDialogueStageProps {
  className?: string;
  characterName: string;
  interactionPolicy: CharacterConversationPolicy;
  session: CharacterConversationSessionView | null;
  isLoading: boolean;
  isCreating: boolean;
  isSending: boolean;
  isActivating: boolean;
  isDismissing: boolean;
  isWithdrawing?: boolean;
  error: unknown;
  message: string;
  onMessageChange: (value: string) => void;
  onCreate: () => void;
  onSend: (sessionId: string) => void;
  onActivate: (sessionId: string, influence: CharacterDialogueInfluence) => void;
  onDismiss: (sessionId: string, influence: CharacterDialogueInfluence) => void;
  onWithdraw?: (influenceId: string) => void;
}

const POLICY_DESCRIPTION: Record<CharacterConversationPolicy, string> = {
  get novel_influence(){return uiI18n.t("presentation.policyNovel", {ns: "novelCharacterWorkspace"});},
  get read_only(){return uiI18n.t("presentation.policyReadOnly", {ns: "novelCharacterWorkspace"});},
  get evidence_interview(){return uiI18n.t("presentation.policyEvidence", {ns: "novelCharacterWorkspace"});},
};

export default function CharacterDialogueStage(props: CharacterDialogueStageProps) {
  useUiTranslation("novelCharacterWorkspace");
  const influence = props.interactionPolicy === "novel_influence" ? props.session?.latestInfluence ?? null : null;
  const submitMessage = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (props.session && props.message.trim() && !props.isSending) {
      props.onSend(props.session.id);
    }
  };

  return (
    <section className={cn("flex min-h-[520px] min-w-0 flex-col overflow-hidden bg-background xl:max-h-[calc(100dvh-15rem)]", props.className)}>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border/60 py-3.5">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <MessageCircle className="h-4 w-4 text-primary" />
            {uiI18n.t("presentation.chatWith",{ns:"novelCharacterWorkspace",characterName:props.characterName})}</div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{POLICY_DESCRIPTION[props.interactionPolicy]}</p>
        </div>
        <span className="pt-0.5 text-xs text-muted-foreground">{props.session ? uiI18n.t("conversationInProgress", {ns: "novelCharacterWorkspace"}) : uiI18n.t("readyToStart", {ns: "novelCharacterWorkspace"})}</span>
      </header>

      {props.isLoading ? <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{uiI18n.t("loadingTheConversation", {ns: "novelCharacterWorkspace"})}</div> : null}
      {!props.isLoading && !props.session ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-primary/10 text-primary"><MessageCircle className="h-5 w-5" /></div>
          <div className="mt-4 text-base font-semibold">{uiI18n.t("startWithAMessage", {ns: "novelCharacterWorkspace"})}</div>
          <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground"><UiText namespace="novelCharacterWorkspace" messageKey="askCharacternameAboutTheirConcernsQuestionTheirChoicesOr" values={{characterName: (props.characterName)}} /></p>
          <AiButton className="mt-5" onClick={props.onCreate} disabled={props.isCreating}>
            <Sparkles className="mr-1.5 h-4 w-4" />{props.isCreating ? uiI18n.t("preparingTheConversation", {ns: "novelCharacterWorkspace"}) : uiI18n.t("startAConversationWithCharactername", {ns: "novelCharacterWorkspace", characterName: uiTextValue((props.characterName), "template")})}
          </AiButton>
        </div>
      ) : null}
      {props.session ? (
        <>
          <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-1 py-6 sm:px-2">
            {props.session.turns.length ? props.session.turns.map((turn) => (
              <article key={turn.id} className={turn.role === "author" ? "ml-auto max-w-[82%] rounded-lg bg-primary px-4 py-3.5 text-primary-foreground" : "mr-auto max-w-[88%] border-l-2 border-primary/35 pl-4"}>
                <div className={`mb-2 text-xs font-medium ${turn.role === "author" ? "text-primary-foreground/70" : "text-primary"}`}>{turn.role === "author" ? uiI18n.t("you", {ns: "novelCharacterWorkspace"}) : props.characterName}</div>
                <div className="whitespace-pre-wrap text-sm leading-7">{turn.content}</div>
                {turn.role === "character" && turn.uncertainty ? <div className="mt-4 border-t border-border/60 pt-3 text-xs leading-5 text-muted-foreground"><span className="mr-1 font-medium text-foreground/75">{uiI18n.t("uncertainty", {ns: "novelCharacterWorkspace"})}</span>{turn.uncertainty}</div> : null}
                {turn.role === "character" && turn.evidence.length > 0 ? <div className="mt-3 border-t border-border/60 pt-3 text-xs leading-5 text-muted-foreground"><span className="mr-2 font-medium text-foreground/75">{uiI18n.t("evidence", {ns: "novelCharacterWorkspace"})}</span>{turn.evidence.map((evidence, index) => <span key={`${evidence.sourceRef ?? evidence.label}-${index}`}>{index > 0 ? " · " : ""}{evidence.chapterOrder ? uiI18n.t("presentation.evidenceChapter",{ns:"novelCharacterWorkspace",chapter:evidence.chapterOrder}) : ""}{evidence.label}</span>)}</div> : null}
              </article>
            )) : <div className="flex h-full items-center justify-center text-sm text-muted-foreground"><UiText namespace="novelCharacterWorkspace" messageKey="shareWhatYouWantToDiscussWithCharactername" values={{characterName: (props.characterName)}} /></div>}
          </div>
          {influence ? (
            <DialogueInfluenceNotice
              influence={influence}
              isActivating={props.isActivating}
              isDismissing={props.isDismissing}
              isWithdrawing={props.isWithdrawing ?? false}
              onActivate={() => props.onActivate(props.session!.id, influence)}
              onDismiss={() => props.onDismiss(props.session!.id, influence)}
              onWithdraw={props.onWithdraw ? () => props.onWithdraw!(influence.id) : undefined}
            />
          ) : null}
          <form className="border-t border-border/60 bg-background pt-4" onSubmit={submitMessage}>
            <label className="sr-only" htmlFor="character-dialogue-message">{uiI18n.t("yourMessageToTheCharacter", {ns: "novelCharacterWorkspace"})}</label>
            <textarea
              id="character-dialogue-message"
              value={props.message}
              maxLength={800}
              rows={3}
              onChange={(event) => props.onMessageChange(event.target.value)}
              placeholder={uiI18n.t("whatWouldYouLikeToSayToCharactername", {ns: "novelCharacterWorkspace", characterName: uiTextValue((props.characterName), "template")})}
              className="w-full resize-none rounded-lg border border-border/70 bg-muted/[0.24] px-4 py-3 text-sm leading-6 outline-none transition focus:border-primary/50 focus:bg-background focus:ring-2 focus:ring-primary/15"
              disabled={props.isSending}
            />
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="text-xs text-muted-foreground">{props.message.length}/800</span>
              <AiButton type="submit" size="sm" disabled={!props.message.trim() || props.isSending}>
                <Send className="mr-1.5 h-3.5 w-3.5" />{props.isSending ? uiI18n.t("waitingForAReply", {ns: "novelCharacterWorkspace"}) : uiI18n.t("send", {ns: "novelCharacterWorkspace"})}
              </AiButton>
            </div>
          </form>
        </>
      ) : null}
      {props.error ? <div className="border-t border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">{props.error instanceof Error ? props.error.message : uiI18n.t("thisConversationIsTemporarilyUnavailableTryAgainLater", {ns: "novelCharacterWorkspace"})}</div> : null}
    </section>
  );
}

function DialogueInfluenceNotice(props: {
  influence: CharacterDialogueInfluence;
  isActivating: boolean;
  isDismissing: boolean;
  isWithdrawing: boolean;
  onActivate: () => void;
  onDismiss: () => void;
  onWithdraw?: () => void;
}) {
  useUiTranslation("novelCharacterWorkspace");
  const canDecide = props.influence.status === "draft";
  const canWithdraw = props.influence.status === "active" && Boolean(props.onWithdraw);
  return (
    <aside className="border-t border-primary/20 bg-primary/[0.045] px-1 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-sm font-semibold">{uiI18n.t("writingDirectionFromThisConversation", {ns: "novelCharacterWorkspace"})}</div>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{props.influence.summary}</p>
        </div>
        <Badge variant="outline">{influenceStatusLabel(props.influence.status)}</Badge>
      </div>
      {canDecide ? <div className="mt-3 flex flex-wrap gap-2"><AiButton size="sm" onClick={props.onActivate} disabled={props.isActivating}>{props.isActivating ? uiI18n.t("applyingToFutureWriting", {ns: "novelCharacterWorkspace"}) : uiI18n.t("useInFutureWriting", {ns: "novelCharacterWorkspace"})}</AiButton><Button size="sm" variant="ghost" onClick={props.onDismiss} disabled={props.isDismissing}>{props.isDismissing ? uiI18n.t("processing", {ns: "novelCharacterWorkspace"}) : uiI18n.t("leaveOutThisTime", {ns: "novelCharacterWorkspace"})}</Button></div> : null}
      {!canDecide && canWithdraw ? <Button className="mt-3" size="sm" variant="ghost" onClick={props.onWithdraw} disabled={props.isWithdrawing}>{props.isWithdrawing ? uiI18n.t("processing", {ns: "novelCharacterWorkspace"}) : uiI18n.t("leaveOutThisTime", {ns: "novelCharacterWorkspace"})}</Button> : null}
    </aside>
  );
}

function influenceStatusLabel(status: CharacterDialogueInfluenceStatus) {
  const labels: Record<CharacterDialogueInfluenceStatus, string> = {
    draft: uiI18n.t("presentation.influenceDraft", {ns: "novelCharacterWorkspace"}),
    active: uiI18n.t("presentation.influenceActive", {ns: "novelCharacterWorkspace"}),
    applied: uiI18n.t("presentation.influenceApplied", {ns: "novelCharacterWorkspace"}),
    expired: uiI18n.t("presentation.influenceExpired", {ns: "novelCharacterWorkspace"}),
    superseded: uiI18n.t("presentation.influenceSuperseded", {ns: "novelCharacterWorkspace"}),
    dismissed: uiI18n.t("presentation.influenceDismissed", {ns: "novelCharacterWorkspace"}),
  };
  return labels[status];
}
