import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import {readWorldAnswerIntegration, type WorldDeepeningQuestion} from "@ai-novel/shared/types/world";
import { Button } from "@/components/ui/button";

interface WorldDeepeningTabProps {
  questions: WorldDeepeningQuestion[];
  answerDrafts: Record<string, string>;
  setAnswerDrafts: Dispatch<SetStateAction<Record<string, string>>>;
  llmQuickOptions: Record<string, string[]>;
  generatePending: boolean;
  submitPending: boolean;
  onGenerate: () => void;
  onSubmit: () => void;
}

export function collectWorldAnswerDrafts(questions: WorldDeepeningQuestion[], drafts: Record<string, string>) {
  return Object.fromEntries(questions.map(question => [question.id, drafts[question.id] ?? question.answer ?? ""])
    .filter(([id, answer]) => {
      const question = questions.find(row => row.id === id)!;
      return answer.trim() && (question.status !== "integrated" || answer.trim() !== question.answer?.trim() || !readWorldAnswerIntegration(question.integratedSummary));
    }));
}

export default function WorldDeepeningTab(props: WorldDeepeningTabProps) {
  useUiTranslation("worlds");
  const {
    questions,
    answerDrafts,
    setAnswerDrafts,
    llmQuickOptions,
    generatePending,
    submitPending,
    onGenerate,
    onSubmit,
  } = props;
  const [activeQuestionId, setActiveQuestionId] = useState<string | null>(null);
  const activeQuestion = useMemo(() => {
    if (questions.length === 0) {
      return null;
    }
    return questions.find((question) => question.id === activeQuestionId) ?? questions[0];
  }, [activeQuestionId, questions]);
  const activeQuickOptions = activeQuestion
    ? (activeQuestion.quickOptions ?? llmQuickOptions[activeQuestion.id] ?? [])
      .map((option) => option.trim())
      .filter(Boolean)
      .slice(0, 4)
    : [];
  const answeredCount = Object.keys(collectWorldAnswerDrafts(questions, answerDrafts)).length;
  const activeIntegration = readWorldAnswerIntegration(activeQuestion?.integratedSummary);

  return (
    <section className="space-y-6">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">{uiI18n.t("fillKeyWorldDetails", {ns: "worlds"})}</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">{uiI18n.t("aiFindsTheGapsThatMatterMostToThe", {ns: "worlds"})}</p>
        </div>

        <div className="flex flex-col gap-4 rounded-3xl bg-primary/[0.055] p-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="font-medium">{uiI18n.t("findTheNextKeyQuestions", {ns: "worlds"})}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("focusOnAFewHighImpactQuestionsAtA", {ns: "worlds"})}</div>
          </div>
          <Button className="shrink-0 rounded-full" onClick={onGenerate} disabled={generatePending}>
            {generatePending ? uiI18n.t("generatingStatus_51d362", {ns: "worlds"}) : uiI18n.t("generateQuestions", {ns: "worlds"})}
          </Button>
        </div>

        {questions.length > 0 ? (
          <div className="grid gap-4 lg:grid-cols-[250px_minmax(0,1fr)]">
            <div className="space-y-2 rounded-3xl bg-muted/20 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="px-2 text-sm font-medium">{uiI18n.t("questionsToAnswer", {ns: "worlds"})}</div>
                <div className="text-xs text-muted-foreground">{answeredCount}/{questions.length}</div>
              </div>
              {questions.map((question, index) => {
                const answered = Boolean(answerDrafts[question.id]?.trim() || question.answer?.trim());
                const integrated = question.status === "integrated" && readWorldAnswerIntegration(question.integratedSummary)
                  && (answerDrafts[question.id] === undefined || answerDrafts[question.id].trim() === question.answer?.trim());
                const selected = activeQuestion?.id === question.id;
                return (
                  <button
                    key={question.id}
                    type="button"
                    className={[
                      "w-full rounded-2xl px-3 py-2.5 text-left text-sm transition-colors",
                      selected ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:bg-background/60",
                    ].join(" ")}
                    onClick={() => setActiveQuestionId(question.id)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground"><UiText namespace="worlds" messageKey="question" values={{value1: (index + 1)}} /></span>
                      <span className={answered ? "text-xs text-primary" : "text-xs text-muted-foreground"}>
                        {integrated ? uiI18n.t("integrated", {ns: "worlds"}) : answered ? uiI18n.t("readyToIntegrate", {ns: "worlds"}) : uiI18n.t("unanswered", {ns: "worlds"})}
                      </span>
                    </div>
                    <div className="mt-1 line-clamp-2 text-xs leading-5 text-muted-foreground">
                      {question.question}
                    </div>
                  </button>
                );
              })}
            </div>

            {activeQuestion ? (
              <div className="space-y-4 rounded-3xl bg-muted/20 p-5">
                <div>
                  <div className="text-sm font-medium text-foreground">{activeQuestion.question}</div>
                  <div className="mt-1 text-xs text-muted-foreground">{uiI18n.t("thisAnswerHelpsCompleteTheWorldHandbook", {ns: "worlds"})}</div>
                </div>
                {activeIntegration ? <div role="status" className="rounded-2xl bg-primary/5 p-3 text-sm leading-6">
                  <div className="font-medium">{uiI18n.t("handbookIntegrationResult", {ns: "worlds"})}</div>
                  <p>{activeIntegration.summary}</p>
                </div> : activeQuestion.answer ? <p className="text-sm text-muted-foreground">{uiI18n.t("yourAnswerIsSavedSubmitItToIntegrateIt", {ns: "worlds"})}</p> : null}
                {activeQuickOptions.length > 0 ? (
                  <div className="space-y-2">
                    <div className="text-xs text-muted-foreground">{uiI18n.t("suggestedAnswers", {ns: "worlds"})}</div>
                    <div className="flex flex-wrap gap-2">
                      {activeQuickOptions.map((option) => (
                        <Button
                          key={`${activeQuestion.id}-${option}`}
                          size="sm"
                          variant={answerDrafts[activeQuestion.id] === option ? "default" : "outline"}
                          className="h-auto rounded-2xl whitespace-normal text-left"
                          onClick={() =>
                            setAnswerDrafts((prev) => ({ ...prev, [activeQuestion.id]: option }))
                          }
                        >
                          {option}
                        </Button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-muted/20 p-3 text-xs text-muted-foreground">{uiI18n.t("writeYourSettingDirectlyOrDescribeADirectionIn", {ns: "worlds"})}</div>
                )}
                <textarea
                  className="min-h-[120px] w-full rounded-2xl border border-border/45 bg-background/80 p-3 text-sm leading-6"
                  value={answerDrafts[activeQuestion.id] ?? activeQuestion.answer ?? ""}
                  onChange={(event) =>
                    setAnswerDrafts((prev) => ({ ...prev, [activeQuestion.id]: event.target.value }))
                  }
                  placeholder={uiI18n.t("addThisSettingDetail", {ns: "worlds"})}
                />
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex min-h-48 flex-col items-center justify-center rounded-3xl bg-muted/20 px-6 text-center">
            <div className="font-medium">{uiI18n.t("findTheWorldSKeyGaps", {ns: "worlds"})}</div>
            <div className="mt-1 text-sm text-muted-foreground">{uiI18n.t("generateQuestionsThenChooseSuggestedAnswersOrAddYour", {ns: "worlds"})}</div>
          </div>
        )}
        <div className="flex justify-end">
          <Button
            className="rounded-full"
            onClick={onSubmit}
            disabled={submitPending || answeredCount === 0 || questions.length === 0}
          >
            {submitPending ? uiI18n.t("integrating", {ns: "worlds"}) : uiI18n.t("submitAndIntegrateAnswers", {ns: "worlds"})}
          </Button>
        </div>
    </section>
  );
}
