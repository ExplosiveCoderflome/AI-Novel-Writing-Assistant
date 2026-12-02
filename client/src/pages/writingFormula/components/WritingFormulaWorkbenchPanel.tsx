import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type { StyleBinding } from "@ai-novel/shared/types/styleEngine";
import { BookOpenText, FlaskConical, Link2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import SelectControl from "@/components/common/SelectControl";

interface BindingFormState {
  targetType: StyleBinding["targetType"];
  novelId: string;
  chapterId: string;
  taskTargetId: string;
  priority: number;
  weight: number;
}

interface TestWriteFormState {
  mode: "generate" | "rewrite";
  topic: string;
  sourceText: string;
  targetLength: number;
}

interface WritingFormulaWorkbenchPanelProps {
  selectedProfileId: string;
  bindingForm: BindingFormState;
  bindings: StyleBinding[];
  novelOptions: Array<{ id: string; title: string }>;
  chapterOptions: Array<{ id: string; order: number; title: string }>;
  createBindingPending: boolean;
  onBindingFormChange: (patch: Partial<BindingFormState>) => void;
  onCreateBinding: () => void;
  onDeleteBinding: (bindingId: string) => void;
  testWriteForm: TestWriteFormState;
  testWriteOutput: string;
  testWritePending: boolean;
  onTestWriteFormChange: (patch: Partial<TestWriteFormState>) => void;
  onRunTestWrite: () => void;
}

export default function WritingFormulaWorkbenchPanel(props: WritingFormulaWorkbenchPanelProps) {
  useUiTranslation("writingFormula");
  const {
    selectedProfileId,
    bindingForm,
    bindings,
    novelOptions,
    chapterOptions,
    createBindingPending,
    onBindingFormChange,
    onCreateBinding,
    onDeleteBinding,
    testWriteForm,
    testWriteOutput,
    testWritePending,
    onTestWriteFormChange,
    onRunTestWrite,
  } = props;

  const bindingTargetLabel: Record<StyleBinding["targetType"], string> = {
    novel: uiI18n.t("presentation.wholeNovel", {ns: "writingFormula"}),
    chapter: uiI18n.t("presentation.chapter", {ns: "writingFormula"}),
    task: uiI18n.t("presentation.thisTask", {ns: "writingFormula"}),
  };

  return (
    <Card className="border-slate-200/80 bg-white shadow-none">
      <CardHeader className="border-b border-slate-100 pb-5">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-2xl bg-slate-950 text-white">
            <FlaskConical className="size-5" />
          </div>
          <div>
            <CardTitle>{uiI18n.t("testThisStyleInYourStory", {ns: "writingFormula"})}</CardTitle>
            <div className="mt-1 text-sm text-slate-500">{uiI18n.t("tryTheStyleThenChooseWhereToApplyIt", {ns: "writingFormula"})}</div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-6 pt-6">
        <div className="flex gap-3 rounded-2xl border border-sky-100 bg-sky-50/70 px-4 py-3 text-sm leading-7 text-slate-700">
          <Sparkles className="mt-1 size-4 shrink-0 text-sky-700" />
          <span>{uiI18n.t("linkTheStyleToATargetOrWriteA", {ns: "writingFormula"})}</span>
        </div>

        <div className="space-y-5 rounded-3xl border border-slate-200 bg-[linear-gradient(135deg,rgba(248,250,252,0.96),rgba(255,255,255,0.96))] p-4 md:p-5">
          <div className="flex gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white text-slate-800 shadow-sm ring-1 ring-slate-200"><Link2 className="size-4" /></div>
            <div className="space-y-1">
              <div className="text-base font-semibold text-slate-950">{uiI18n.t("linkToATarget", {ns: "writingFormula"})}</div>
            <div className="text-sm leading-6 text-slate-500">{uiI18n.t("linkedStylesGuideGenerationForTheChosenNovelChapter", {ns: "writingFormula"})}</div>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-2">
              <div className="text-sm font-medium text-slate-900">{uiI18n.t("bindingLevel", {ns: "writingFormula"})}</div>
              <SelectControl
                className="w-full rounded-md border p-2 text-sm"
                value={bindingForm.targetType}
                onChange={(event) => onBindingFormChange({ targetType: event.target.value as StyleBinding["targetType"] })}
              >
                <option value="novel">{uiI18n.t("wholeNovel", {ns: "writingFormula"})}</option>
                <option value="chapter">{uiI18n.t("chapter", {ns: "writingFormula"})}</option>
                <option value="task">{uiI18n.t("thisTask", {ns: "writingFormula"})}</option>
              </SelectControl>
            </label>

            <label className="space-y-2">
              <div className="text-sm font-medium text-slate-900">{uiI18n.t("novel", {ns: "writingFormula"})}</div>
              <SelectControl
                className="w-full rounded-md border p-2 text-sm"
                value={bindingForm.novelId}
                onChange={(event) => onBindingFormChange({ novelId: event.target.value, chapterId: "" })}
              >
                {novelOptions.map((novel) => <option key={novel.id} value={novel.id}>{novel.title}</option>)}
              </SelectControl>
            </label>

            {bindingForm.targetType === "chapter" ? (
              <label className="space-y-2">
                <div className="text-sm font-medium text-slate-900">{uiI18n.t("selectChapter", {ns: "writingFormula"})}</div>
                <SelectControl
                  className="w-full rounded-md border p-2 text-sm"
                  value={bindingForm.chapterId}
                  onChange={(event) => onBindingFormChange({ chapterId: event.target.value })}
                >
                  <option value="">{uiI18n.t("selectChapter", {ns: "writingFormula"})}</option>
                  {chapterOptions.map((chapter) => (
                    <option key={chapter.id} value={chapter.id}>
                      {chapter.order}. {chapter.title}
                    </option>
                  ))}
                </SelectControl>
              </label>
            ) : null}

            {bindingForm.targetType === "task" ? (
              <label className="space-y-2">
                <div className="text-sm font-medium text-slate-900">{uiI18n.t("taskId", {ns: "writingFormula"})}</div>
                <input
                  className="w-full rounded-md border p-2 text-sm"
                  placeholder={uiI18n.t("eGChapterDraft", {ns: "writingFormula"})}
                  value={bindingForm.taskTargetId}
                  onChange={(event) => onBindingFormChange({ taskTargetId: event.target.value })}
                />
              </label>
            ) : null}

            <label className="space-y-2">
              <div className="text-sm font-medium text-slate-900">{uiI18n.t("priority", {ns: "writingFormula"})}</div>
              <input
                className="w-full rounded-md border p-2 text-sm"
                type="number"
                min={0}
                max={99}
                value={bindingForm.priority}
                onChange={(event) => onBindingFormChange({ priority: Number(event.target.value) || 1 })}
              />
            </label>

            <label className="space-y-2">
              <div className="text-sm font-medium text-slate-900">{uiI18n.t("weight", {ns: "writingFormula"})}</div>
              <input
                className="w-full rounded-md border p-2 text-sm"
                type="number"
                min={0.3}
                max={1}
                step={0.1}
                value={bindingForm.weight}
                onChange={(event) => onBindingFormChange({ weight: Number(event.target.value) || 1 })}
              />
            </label>
          </div>

          <Button onClick={onCreateBinding} disabled={createBindingPending || !selectedProfileId}>
            <Link2 className="size-4" />
            {uiI18n.t("createBinding", {ns: "writingFormula"})}</Button>

          <div className="space-y-2">
            {bindings.length > 0 ? (
              bindings.map((binding) => (
                <div key={binding.id} className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900">{bindingTargetLabel[binding.targetType]}</div>
                    <div className="mt-1 truncate text-xs text-slate-500"><UiText namespace="writingFormula" messageKey="targetPriorityInfluence" values={{targetId: (binding.targetId), priority: (binding.priority), weight: (binding.weight)}} /></div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => onDeleteBinding(binding.id)}>{uiI18n.t("delete", {ns: "writingFormula"})}</Button>
                </div>
              ))
            ) : (
              <div className="rounded-xl border border-dashed px-3 py-3 text-sm leading-6 text-slate-500">{uiI18n.t("linkThisStyleToANovelOrChapterTo", {ns: "writingFormula"})}</div>
            )}
          </div>
        </div>

        <div className="space-y-5 rounded-3xl border border-slate-200 p-4 md:p-5">
          <div className="flex gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-800 ring-1 ring-amber-100"><BookOpenText className="size-4" /></div>
            <div className="space-y-1">
              <div className="text-base font-semibold text-slate-950">{uiI18n.t("writeASampleFirst", {ns: "writingFormula"})}</div>
            <div className="text-sm leading-6 text-slate-500">{uiI18n.t("generateOrRewriteAPassageToSeeHowThe", {ns: "writingFormula"})}</div>
            </div>
          </div>

          <label className="space-y-2">
            <div className="text-sm font-medium text-slate-900">{uiI18n.t("sampleMode", {ns: "writingFormula"})}</div>
            <SelectControl
              className="w-full rounded-md border p-2 text-sm"
              value={testWriteForm.mode}
              onChange={(event) => onTestWriteFormChange({ mode: event.target.value as "generate" | "rewrite" })}
            >
              <option value="generate">{uiI18n.t("generateProse", {ns: "writingFormula"})}</option>
              <option value="rewrite">{uiI18n.t("rewriteText", {ns: "writingFormula"})}</option>
            </SelectControl>
          </label>

          {testWriteForm.mode === "generate" ? (
            <label className="space-y-2">
              <div className="text-sm font-medium text-slate-900">{uiI18n.t("sampleTopic", {ns: "writingFormula"})}</div>
              <input
                className="w-full rounded-md border p-2 text-sm"
                placeholder={uiI18n.t("eGTheProtagonistSFirstPublicComeback", {ns: "writingFormula"})}
                value={testWriteForm.topic}
                onChange={(event) => onTestWriteFormChange({ topic: event.target.value })}
              />
            </label>
          ) : (
            <label className="space-y-2">
              <div className="text-sm font-medium text-slate-900">{uiI18n.t("textToRewrite", {ns: "writingFormula"})}</div>
              <textarea
                className="min-h-[140px] w-full rounded-md border p-2 text-sm"
                placeholder={uiI18n.t("pasteProseToRewriteInThisStyle", {ns: "writingFormula"})}
                value={testWriteForm.sourceText}
                onChange={(event) => onTestWriteFormChange({ sourceText: event.target.value })}
              />
            </label>
          )}

          <Button onClick={onRunTestWrite} disabled={testWritePending || !selectedProfileId}>
            <FlaskConical className="size-4" />
            {testWritePending ? uiI18n.t("writingASample", {ns: "writingFormula"}) : uiI18n.t("writeASample", {ns: "writingFormula"})}
          </Button>

          {testWriteOutput ? (
            <pre className="max-h-[320px] overflow-auto whitespace-pre-wrap rounded-2xl border border-slate-800 bg-slate-950 p-4 text-sm leading-7 text-slate-100">
              {testWriteOutput}
            </pre>
          ) : (
            <div className="rounded-xl border border-dashed px-3 py-3 text-sm leading-6 text-slate-500">{uiI18n.t("theSampleAppearsHereReviewItsMomentumDialogueAnd", {ns: "writingFormula"})}</div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
