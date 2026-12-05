import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bot, Loader2, Sparkles } from "lucide-react";
import { rewriteCharacterVisualAnchor, updateCharacterVisualAnchor, type ComicCharacter } from "@/api/comic";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import {getVisualAnchorText,getFaceShapeOverride} from "../domain/appearance";

const FACE_PRESETS: Array<{ key: string; label: string; snippet: string }> = [
  { key: "round", get label(){return uiI18n.t("presentation.roundFace", {ns: "comicCharacters"});}, snippet: "脸型圆润饱满，下巴线条柔和不尖锐，round soft face, gentle rounded jawline" },
  { key: "square", get label(){return uiI18n.t("presentation.squareFace", {ns: "comicCharacters"});}, snippet: "脸型方正，下颌角清晰，square face shape, defined jawline angle" },
  { key: "oval", get label(){return uiI18n.t("presentation.ovalFace", {ns: "comicCharacters"});}, snippet: "脸型为标准鹅蛋脸，oval face shape, balanced proportions" },
  { key: "long", get label(){return uiI18n.t("presentation.longFace", {ns: "comicCharacters"});}, snippet: "脸型偏长，long face shape, vertically elongated" },
  { key: "young", get label(){return uiI18n.t("presentation.youthfulFace", {ns: "comicCharacters"});}, snippet: "面部线条柔和带婴儿肥，年龄感偏小，youthful baby face, soft cheeks" },
  { key: "mature", get label(){return uiI18n.t("presentation.matureFace", {ns: "comicCharacters"});}, snippet: "面部骨骼明显，气质成熟，mature defined bone structure, adult features" },
  { key: "sharp", get label(){return uiI18n.t("presentation.angularFeatures", {ns: "comicCharacters"});}, snippet: "颧骨与下颌线条分明，sharp cheekbones, well-defined jawline" },
  { key: "wide_eyes", get label(){return uiI18n.t("presentation.wideSetEyes", {ns: "comicCharacters"});}, snippet: "双眼间距偏宽，wide-set eyes" },
  { key: "narrow_eyes", get label(){return uiI18n.t("presentation.upturnedNarrowEyes", {ns: "comicCharacters"});}, snippet: "眼型为细长丹凤眼，narrow phoenix eyes, upturned outer corners" },
];

interface RewriteSuggestion {
  appearance: string;
  faceShapeOverride?: string;
  rationale: string;
}

export function VisualAnchorEditor({ character }: { character: ComicCharacter }) {
  useUiTranslation("comicCharacters");
  const queryClient = useQueryClient();
  const initial = getVisualAnchorText(character);
  const initialOverride = getFaceShapeOverride(character);
  const [text, setText] = useState(initial);
  const [override, setOverride] = useState(initialOverride);
  const [editing, setEditing] = useState(false);
  const [showAIBox, setShowAIBox] = useState(false);
  const [aiInstruction, setAiInstruction] = useState("");
  const [suggestion, setSuggestion] = useState<RewriteSuggestion | null>(null);

  // 切角色时重置（key 已用 character.id 重新挂载 CharacterDetail，但单独保险）
  // 注：CharacterDetail 用 key={character.id}，本组件会随之重建

  const saveMut = useMutation({
    mutationFn: () =>
      updateCharacterVisualAnchor(character.id, {
        appearance: text.trim(),
        faceShapeOverride: override.trim(),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["comic", "project"] });
      toast.success(uiI18n.t("presentation.appearanceAnchorSavedAppliesToFutureImageGenerations", {ns: "comicCharacters"}));
      setEditing(false);
    },
    onError: (e) => toast.error(String(e)),
  });

  const rewriteMut = useMutation({
    mutationFn: () =>
      rewriteCharacterVisualAnchor(character.id, {
        userInstruction: aiInstruction.trim() || undefined,
      }),
    onSuccess: (result) => {
      setSuggestion(result);
    },
    onError: (e) => toast.error(String(e)),
  });

  const adoptSuggestion = () => {
    if (!suggestion) return;
    setText(suggestion.appearance);
    if (suggestion.faceShapeOverride !== undefined) setOverride(suggestion.faceShapeOverride);
    setSuggestion(null);
    setShowAIBox(false);
    toast.success(uiI18n.t("presentation.aiSuggestionAdoptedReviewItAndSave", {ns: "comicCharacters"}));
  };

  const setPresetAsOverride = (snippet: string) => {
    setOverride(snippet);
    setEditing(true);
  };

  const appendPresetToOverride = (snippet: string) => {
    setOverride((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return snippet;
      if (trimmed.includes(snippet.split("，")[0])) return trimmed;
      return `${trimmed}；${snippet}`;
    });
    setEditing(true);
  };

  const dirty = text.trim() !== initial.trim() || override.trim() !== initialOverride.trim();

  return (
    <div className="border-b px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{uiI18n.t("appearanceAnchor", {ns: "comicCharacters"})}</p>
        {!editing && (
          <button
            type="button"
            className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
            onClick={() => setEditing(true)}
          >{uiI18n.t("edit", {ns: "comicCharacters"})}</button>
        )}
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">{uiI18n.t("turnaroundsExpressionSheetsAssetsAndPanelsUseThisAppearance", {ns: "comicCharacters"})}</p>

      {editing ? (
        <>
          {/* AI 协助优化 */}
          <div className="mt-3 rounded-md border border-violet-300/50 bg-violet-50/40 px-2.5 py-2 dark:border-violet-700/50 dark:bg-violet-900/10">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                <Bot className="h-3 w-3" />
                {uiI18n.t("refineWithAi", {ns: "comicCharacters"})}</p>
              <button
                type="button"
                className="text-[10px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                onClick={() => { setShowAIBox((v) => !v); setSuggestion(null); }}
              >
                {showAIBox ? uiI18n.t("collapse", {ns: "comicCharacters"}) : uiI18n.t("expand", {ns: "comicCharacters"})}
              </button>
            </div>
            {showAIBox && (
              <>
                <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">{uiI18n.t("aiResolvesConflictingAppearanceDetailsAndRefinesTheDescription", {ns: "comicCharacters"})}</p>
                <input
                  type="text"
                  className="mt-1.5 w-full rounded border bg-background px-2 py-1 text-xs"
                  placeholder={uiI18n.t("optionalDescribeTheChangesSuchAsARounderFace", {ns: "comicCharacters"})}
                  value={aiInstruction}
                  onChange={(e) => setAiInstruction(e.target.value)}
                  disabled={rewriteMut.isPending}
                />
                <div className="mt-1.5 flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={rewriteMut.isPending || !text.trim()}
                    onClick={() => rewriteMut.mutate()}
                  >
                    {rewriteMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {rewriteMut.isPending ? uiI18n.t("generating", {ns: "comicCharacters"}) : uiI18n.t("refineWithAi2", {ns: "comicCharacters"})}
                  </Button>
                </div>
                {suggestion && (
                  <div className="mt-2 space-y-2 rounded border bg-background p-2 text-xs">
                    <p className="text-[10px] font-semibold text-muted-foreground">{uiI18n.t("aiSuggestionNotYetAdopted", {ns: "comicCharacters"})}</p>
                    <div>
                      <p className="text-[10px] text-muted-foreground">{uiI18n.t("reasonForChanges", {ns: "comicCharacters"})}</p>
                      <p className="mt-0.5 leading-relaxed">{suggestion.rationale}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-muted-foreground">{uiI18n.t("suggestedAppearance", {ns: "comicCharacters"})}</p>
                      <p className="mt-0.5 whitespace-pre-wrap rounded bg-muted/50 p-1.5 leading-relaxed">{suggestion.appearance}</p>
                    </div>
                    {suggestion.faceShapeOverride && (
                      <div>
                        <p className="text-[10px] text-amber-700 dark:text-amber-300">{uiI18n.t("suggestedFaceShapeOverride", {ns: "comicCharacters"})}</p>
                        <p className="mt-0.5 whitespace-pre-wrap rounded bg-amber-50/60 p-1.5 leading-relaxed dark:bg-amber-900/20">{suggestion.faceShapeOverride}</p>
                      </div>
                    )}
                    <div className="flex gap-2 pt-1">
                      <Button type="button" size="sm" onClick={adoptSuggestion}>{uiI18n.t("adopt", {ns: "comicCharacters"})}</Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => setSuggestion(null)}>{uiI18n.t("discard", {ns: "comicCharacters"})}</Button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <p className="mt-3 mb-1 text-[10px] font-semibold text-muted-foreground">{uiI18n.t("mainAppearanceDescription", {ns: "comicCharacters"})}</p>
          <textarea
            className="w-full resize-y rounded-md border bg-background px-2.5 py-1.5 text-xs leading-relaxed"
            style={{ minHeight: 100 }}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={uiI18n.t("describeFacialFeaturesSkinToneHairstyleAgeBuildAnd", {ns: "comicCharacters"})}
          />

          <div className="mt-3 rounded-md border border-amber-300/50 bg-amber-50/40 px-2.5 py-2 dark:border-amber-700/50 dark:bg-amber-900/10">
            <div className="flex items-center justify-between">
              <p className="text-[10px] font-semibold text-amber-700 dark:text-amber-300">{uiI18n.t("faceShapeOverride", {ns: "comicCharacters"})}</p>
              {override && (
                <button
                  type="button"
                  className="text-[10px] text-muted-foreground hover:text-destructive"
                  onClick={() => setOverride("")}
                >{uiI18n.t("clear", {ns: "comicCharacters"})}</button>
              )}
            </div>
            <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">{uiI18n.t("enterYourPreferredFaceShapeHereToGiveIt", {ns: "comicCharacters"})}</p>
            <textarea
              className="mt-1.5 w-full resize-y rounded border bg-background px-2 py-1 text-xs leading-relaxed"
              style={{ minHeight: 48 }}
              value={override}
              onChange={(e) => setOverride(e.target.value)}
              placeholder={uiI18n.t("leaveBlankToDisableForExampleAFullRounded", {ns: "comicCharacters"})}
            />
            <div className="mt-1.5">
              <p className="mb-1 text-[10px] text-muted-foreground">{uiI18n.t("faceShapePresetsSelectToSetOrAddTo", {ns: "comicCharacters"})}</p>
              <div className="flex flex-wrap gap-1">
                {FACE_PRESETS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    title={p.snippet}
                    className="rounded border bg-background px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => (override.trim() ? appendPresetToOverride(p.snippet) : setPresetAsOverride(p.snippet))}
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-3 flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={!dirty || !text.trim() || saveMut.isPending}
              onClick={() => saveMut.mutate()}
            >
              {saveMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {uiI18n.t("save", {ns: "comicCharacters"})}</Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saveMut.isPending}
              onClick={() => { setText(initial); setOverride(initialOverride); setEditing(false); }}
            >{uiI18n.t("cancel", {ns: "comicCharacters"})}</Button>
          </div>
        </>
      ) : (
        <>
          <p className="mt-2 whitespace-pre-wrap rounded-md bg-muted/50 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
            {initial || uiI18n.t("thisCharacterHasNoAppearanceAnchorYet", {ns: "comicCharacters"})}
          </p>
          {initialOverride && (
            <div className="mt-1.5 rounded-md border border-amber-300/50 bg-amber-50/40 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-700/50 dark:bg-amber-900/10 dark:text-amber-300">
              <span className="font-semibold">{uiI18n.t("faceShapeOverride2", {ns: "comicCharacters"})}</span>{initialOverride}
            </div>
          )}
        </>
      )}
    </div>
  );
}
