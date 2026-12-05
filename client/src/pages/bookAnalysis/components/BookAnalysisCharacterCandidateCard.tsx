import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import type {
  BookAnalysisCharacter,
  BookAnalysisCharacterDimension,
  BookAnalysisCharacterGenerationDepth,
} from "@ai-novel/shared/types/bookAnalysisCharacter";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

interface BookAnalysisCharacterCandidateCardProps {
  character: BookAnalysisCharacter;
  disabled: boolean;
  isGenerating: boolean;
  generationDepth: BookAnalysisCharacterGenerationDepth;
  selectedDimensions: BookAnalysisCharacterDimension[];
  onGenerate: (
    characterId: string,
    input: {
      generationDepth: BookAnalysisCharacterGenerationDepth;
      selectedDimensions: BookAnalysisCharacterDimension[];
    },
  ) => Promise<void>;
  onDelete: (characterId: string) => Promise<void>;
}

export default function BookAnalysisCharacterCandidateCard(props: BookAnalysisCharacterCandidateCardProps) {
  useUiTranslation("bookAnalysis");
  const {
    character,
    disabled,
    isGenerating,
    generationDepth,
    selectedDimensions,
    onGenerate,
    onDelete,
  } = props;
  const generating = isGenerating || character.status === "generating";
  const failed = character.status === "failed";

  return (
    <div className="rounded-xl bg-background/75 p-4 text-sm shadow-[inset_0_0_0_1px_hsl(var(--border)/0.35)]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="font-medium">{character.name}</div>
            <Badge variant={failed ? "destructive" : "secondary"} className="border-0 font-normal">
              {generating ? uiI18n.t("statusGenerating", {ns: "bookAnalysis"}) : failed ? uiI18n.t("statusGenerationFailed", {ns: "bookAnalysis"}) : uiI18n.t("statusCandidate", {ns: "bookAnalysis"})}
            </Badge>
            {character.importance ? <span className="text-xs text-muted-foreground">{character.importance}</span> : null}
          </div>
          <div className="text-muted-foreground">{character.role}</div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => void onGenerate(character.id, { generationDepth, selectedDimensions })}
            disabled={disabled || generating || selectedDimensions.length === 0}
          >
            {generating ? uiI18n.t("generatingEllipsis", {ns: "bookAnalysis"}) : failed ? uiI18n.t("retryGeneration", {ns: "bookAnalysis"}) : uiI18n.t("generateProfile", {ns: "bookAnalysis"})}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void onDelete(character.id)}
            disabled={disabled || generating}
          >{uiI18n.t("delete", {ns: "bookAnalysis"})}</Button>
        </div>
      </div>
      {character.briefDescription ? (
        <div className="mt-2 leading-6 text-muted-foreground">{character.briefDescription}</div>
      ) : null}
      {character.occurringChapters && character.occurringChapters.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {character.occurringChapters.slice(0, 6).map((chapter) => (
            <Badge key={chapter} variant="secondary" className="border-0 bg-muted/60 text-[11px] font-normal">
              {chapter}
            </Badge>
          ))}
        </div>
      ) : null}
      {failed && character.lastGenerationError ? (
        <div className="mt-2 rounded-md border border-destructive/30 bg-destructive/5 p-2 text-xs text-destructive">
          {character.lastGenerationError}
        </div>
      ) : null}
    </div>
  );
}
