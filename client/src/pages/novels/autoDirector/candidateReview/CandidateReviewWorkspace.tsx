import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { List, RefreshCw, Sparkles } from "lucide-react";
import type { DirectorCandidate } from "@ai-novel/shared/types/novelDirector";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { Button } from "@/components/ui/button";
import { CandidateDiscussion } from "./CandidateDiscussion";
import { NextCandidateRound, type NextCandidateRoundProps } from "./NextCandidateRound";
import type { CandidateSelection } from "./useCandidateSelection";
import "./candidateReviewWorkspace.css";

interface Props {
  taskId: string;
  selection: CandidateSelection;
  disabled: boolean;
  nextRound: NextCandidateRoundProps;
  onApplied: (batchId: string, candidate: DirectorCandidate) => void;
  children: ReactNode;
}

export function CandidateReviewWorkspace({ taskId, selection, disabled, nextRound, onApplied, children }: Props) {
  useUiTranslation("novelSetup");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [pane, setPane] = useState<"candidates" | "assistant">("candidates");
  const [preparingRound, setPreparingRound] = useState(false);
  const roundHeading = useRef<HTMLHeadingElement>(null);
  const reading = useRef<HTMLDivElement>(null);
  const selector = useRef<HTMLSelectElement>(null);
  const restoreSelectorFocus = useRef(false);
  const assistantId = useId();
  const readingId = useId();
  const { active, options, pendingAnchor } = selection;
  const canDiscuss = Boolean(active && taskId);
  const showNextRound = preparingRound || !canDiscuss;

  useLayoutEffect(() => {
    if (showNextRound && pane === "assistant") roundHeading.current?.focus({ preventScroll: true });
    if (restoreSelectorFocus.current) {
      selector.current?.focus({ preventScroll: true });
      restoreSelectorFocus.current = false;
    }
    if (!pendingAnchor.current) return;
    const reader = reading.current;
    const article = document.getElementById(pendingAnchor.current);
    if (article && reader && reader.clientHeight && reader.contains(article)) {
      reader.scrollTop += article.getBoundingClientRect().top - reader.getBoundingClientRect().top;
      pendingAnchor.current = "";
    }
  }, [active?.key, pane, showNextRound, pendingAnchor]);

  return <div className="candidate-workspace" data-next-round={showNextRound || undefined}>
    <div className="candidate-pane-switch" role="group" aria-label={uiI18n.t("openingNovelOpeningWorkspaceViews", {ns: "novelSetup"})}>
      <Button type="button" size="sm" variant={pane === "candidates" ? "secondary" : "ghost"} aria-controls={readingId}
        aria-pressed={pane === "candidates"} onClick={() => setPane("candidates")}><List />{uiI18n.t("directionCandidates", {ns: "novelSetup"})}</Button>
      <Button type="button" size="sm" variant={pane === "assistant" ? "secondary" : "ghost"} aria-controls={assistantId}
        aria-pressed={pane === "assistant"} onClick={() => setPane("assistant")}><Sparkles />{uiI18n.t("openingNovelOpeningAssistant", {ns: "novelSetup"})}</Button>
    </div>
    <WorkspaceColumns layoutId="opening-candidates" className="candidate-workspace-columns" data-pane={pane} minCenter={420}
      right={{ label: uiI18n.t("openingResizeTheNovelOpeningAssistant",{ns:"novelSetup"}), initial: "clamp(18rem, 29%, 25rem)", min: 280 }}>
      <div id={readingId} ref={reading} className="candidate-reading">
        {children}
        <div className="px-3 pb-4 sm:px-4 lg:pl-0">
          <Button type="button" variant="secondary" aria-controls={assistantId} disabled={disabled} onClick={() => {
            setPreparingRound(true);
            setPane("assistant");
            roundHeading.current?.focus({ preventScroll: true });
          }}><RefreshCw size={16} />{uiI18n.t("openingTryAnotherBatch", {ns: "novelSetup"})}</Button>
        </div>
      </div>
      <aside id={assistantId} className="candidate-inspector" aria-label={uiI18n.t("openingNovelOpeningAssistant", {ns: "novelSetup"})}>
        {active && canDiscuss && <div hidden={showNextRound} className={showNextRound ? undefined : "flex min-h-0 flex-1 flex-col"}>
          <CandidateDiscussion key={active.key} taskId={taskId} batchId={active.batch.id} candidate={active.candidate}
            disabled={disabled} onApplied={onApplied} draft={drafts[active.key] ?? ""}
            onDraftChange={text => setDrafts(previous => ({ ...previous, [active.key]: text }))}
            context={<label className="text-xs text-muted-foreground">
              {uiI18n.t("openingDiscussThisCandidate", {ns: "novelSetup"})}<select ref={selector} className="candidate-context-select" value={active.key}
                onChange={event => {
                  restoreSelectorFocus.current = document.activeElement === event.currentTarget;
                  selection.select(event.target.value);
                }}>
                {options.map(option => <option key={option.key} value={option.key}>
                  {uiI18n.t("openingCandidate",{ns:"novelSetup",value1:option.candidate.workingTitle,value2:option.batch.roundLabel,value3:option.number})}
                </option>)}
              </select>
            </label>} />
        </div>}
        {showNextRound && <NextCandidateRound {...nextRound} disabled={disabled} headingRef={roundHeading}
          onBack={canDiscuss ? () => {
            restoreSelectorFocus.current = true;
            setPreparingRound(false);
          } : undefined} />}
      </aside>
    </WorkspaceColumns>
  </div>;
}
