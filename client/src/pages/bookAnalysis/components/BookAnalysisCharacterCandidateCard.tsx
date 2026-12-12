import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import type {
  BookAnalysisCharacter,
  BookAnalysisCharacterDimension,
  BookAnalysisCharacterGenerationDepth,
} from "@ai-novel/shared/types/bookAnalysisCharacter";
import { Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

function formatImportanceLabel(importance?: string | null): string {
  const normalized = importance?.trim().toLowerCase();
  if (normalized === "high") return uiI18n.t("characterImportanceHigh", { ns: "bookAnalysis" });
  if (normalized === "medium") return uiI18n.t("characterImportanceMedium", { ns: "bookAnalysis" });
  if (normalized === "low") return uiI18n.t("characterImportanceLow", { ns: "bookAnalysis" });
  return importance?.trim() ?? "";
}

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
            {character.importance ? (
              <span
                className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${
                  character.importance.toLowerCase() === "high"
                    ? "bg-primary/10 text-primary"
                    : "bg-muted/70 text-muted-foreground"
                }`}
              >
                {formatImportanceLabel(character.importance)}
              </span>
            ) : null}
          </div>
          <div className="text-muted-foreground">{character.role}</div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            onClick={() => void onGenerate(character.id, { generationDepth, selectedDimensions })}
            disabled={disabled || generating || selectedDimensions.length === 0}
          >
            {generating ? uiI18n.t("generatingEllipsis", {ns: "bookAnalysis"}) : failed ? uiI18n.t("retryGeneration", {ns: "bookAnalysis"}) : uiI18n.t("generateProfile", {ns: "bookAnalysis"})}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 w-8 p-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            aria-label={uiI18n.t("delete", { ns: "bookAnalysis" })}
            title={uiI18n.t("delete", { ns: "bookAnalysis" })}
            onClick={() => void onDelete(character.id)}
            disabled={disabled || generating}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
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
