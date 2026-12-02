import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import type {
  Character,
  CharacterCastRole,
  SupplementalCharacterCandidate,
  SupplementalCharacterGenerationMode,
  SupplementalCharacterGenerationResult,
} from "@ai-novel/shared/types/novel";
import AiButton from "@/components/common/AiButton";
import SelectControl from "@/components/common/SelectControl";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  getCastRoleLabel,
  getCharacterGenderLabel,
  getSupplementalRelationLabel,
  SUPPLEMENTAL_MODE_LABELS,
} from "./presentation/labels";
import type { SupplementalCharacterDialogActions } from "./characterPanel.types";
import { characterFeedback, feedbackFromResponse, presentCharacterFeedback, type CharacterFeedback } from "./presentation/feedback";

interface SupplementalCharacterDialogProps extends SupplementalCharacterDialogActions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  characters: Character[];
  selectedCharacterId: string;
  isGeneratingSupplementalCharacters: boolean;
  isApplyingSupplementalCharacter: boolean;
}

export default function SupplementalCharacterDialog(props: SupplementalCharacterDialogProps) {
  const { t } = useUiTranslation("novelCharacterPanel");
  const {
    open,
    onOpenChange,
    characters,
    selectedCharacterId,
    onGenerateSupplementalCharacters,
    isGeneratingSupplementalCharacters,
    onApplySupplementalCharacter,
    isApplyingSupplementalCharacter,
  } = props;
  const [supplementalMode, setSupplementalMode] = useState<SupplementalCharacterGenerationMode>("auto");
  const [supplementalAnchorIds, setSupplementalAnchorIds] = useState<string[]>([]);
  const [supplementalTargetRole, setSupplementalTargetRole] = useState<CharacterCastRole | "auto">("auto");
  const [supplementalCount, setSupplementalCount] = useState("");
  const count = supplementalCount.trim() ? Number(supplementalCount) : undefined;
  const invalidCount = count !== undefined && (!Number.isSafeInteger(count) || count < 1);
  const [supplementalPrompt, setSupplementalPrompt] = useState("");
  const [supplementalUseWorldContext, setSupplementalUseWorldContext] = useState(true);
  const [supplementalStatusMessage, setSupplementalStatusMessage] = useState<CharacterFeedback>("");
  const supplementalStatusText = presentCharacterFeedback(supplementalStatusMessage);
  const [supplementalResult, setSupplementalResult] = useState<SupplementalCharacterGenerationResult | null>(null);

  const handleOpenChange = (nextOpen: boolean) => {
    onOpenChange(nextOpen);
    if (nextOpen && selectedCharacterId && supplementalAnchorIds.length === 0) {
      setSupplementalAnchorIds([selectedCharacterId]);
    }
  };

  const toggleSupplementalAnchor = (characterId: string) => {
    setSupplementalAnchorIds((prev) =>
      prev.includes(characterId)
        ? prev.filter((item) => item !== characterId)
        : [...prev, characterId],
    );
  };

  const handleGenerateSupplementalCharacters = async () => {
    if (invalidCount) return;
    if (supplementalMode === "linked" && characters.length === 0) {
      setSupplementalStatusMessage(characterFeedback("novelCharacterPanel", "linkedNeedsCharacter", "当前还没有已建角色，不能基于关系补充角色。可以先建一个核心角色，或改用独立补位。"));
      return;
    }

    try {
      const response = await onGenerateSupplementalCharacters({
        mode: supplementalMode,
        anchorCharacterIds: supplementalMode === "independent" ? [] : supplementalAnchorIds,
        targetCastRole: supplementalTargetRole,
        count,
        userPrompt: supplementalPrompt.trim() || undefined,
        useWorldContext: supplementalUseWorldContext,
        worldFocusHints: supplementalUseWorldContext
          ? { forceCompliance: true }
          : undefined,
      });
      setSupplementalResult(response.data ?? null);
      setSupplementalStatusMessage(feedbackFromResponse(response, characterFeedback("novelCharacterPanel", "supplementalGenerated", "补充角色候选已生成。")));
    } catch (error) {
      setSupplementalStatusMessage(error instanceof Error ? error : characterFeedback("novelCharacterPanel", "supplementalGenerateFailed", "补充角色生成失败。"));
    }
  };

  const handleApplySupplementalCharacter = async (candidate: SupplementalCharacterCandidate) => {
    try {
      const response = await onApplySupplementalCharacter(candidate);
      const createdName = response.data?.character?.name ?? candidate.name;
      const relationCount = response.data?.relationCount ?? 0;
      setSupplementalResult((prev) => prev
        ? {
          ...prev,
          candidates: prev.candidates.filter((item) => item.name !== candidate.name),
        }
        : prev);
      setSupplementalStatusMessage(
        feedbackFromResponse(response, relationCount > 0
          ? characterFeedback("novelCharacterPanel", "supplementalAppliedWithRelations", "{{name}} 已加入当前小说，并同步 {{count}} 条关系。", {name: createdName, count: relationCount})
          : characterFeedback("novelCharacterPanel", "supplementalApplied", "{{name}} 已加入当前小说。", {name: createdName})),
      );
    } catch (error) {
      setSupplementalStatusMessage(error instanceof Error ? error : characterFeedback("novelCharacterPanel", "supplementalApplyFailed", "应用补充角色失败。"));
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[90vh] w-[calc(100vw-2rem)] max-w-5xl flex-col overflow-hidden p-0">
        <DialogHeader className="shrink-0 px-6 pb-0 pt-6">
          <DialogTitle>{uiI18n.t("addSupportingCharacters", {ns: "novelCharacterPanel"})}</DialogTitle>
          <DialogDescription>{uiI18n.t("addAnOpponentAllySourceOfPressureOrKey", {ns: "novelCharacterPanel"})}</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto px-6 pb-6 pt-4 xl:grid-cols-[minmax(320px,0.9fr)_minmax(0,1.1fr)] xl:overflow-hidden">
          <div className="space-y-4 rounded-xl border border-border/70 bg-muted/10 p-4 xl:min-h-0 xl:overflow-y-auto">
            <div className="space-y-1">
              <div className="font-medium">{uiI18n.t("howToAddCharacters", {ns: "novelCharacterPanel"})}</div>
              <div className="text-xs text-muted-foreground">{uiI18n.t("letAiDecideByDefaultOrSpecifyACharacter", {ns: "novelCharacterPanel"})}</div>
            </div>
            <SelectControl
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={supplementalMode}
              onChange={(event) => setSupplementalMode(event.target.value as SupplementalCharacterGenerationMode)}
            >
              <option value="auto">{uiI18n.t("letAiDecideWhatTheCastNeeds", {ns: "novelCharacterPanel"})}</option>
              <option value="linked">{uiI18n.t("developCharactersLinkedToTheExistingCast", {ns: "novelCharacterPanel"})}</option>
              <option value="independent">{uiI18n.t("generateRelativelyIndependentCharacters", {ns: "novelCharacterPanel"})}</option>
            </SelectControl>

            {characters.length > 0 && supplementalMode !== "independent" ? (
              <div className="space-y-2">
                <div className="font-medium">{uiI18n.t("referenceCharacters", {ns: "novelCharacterPanel"})}</div>
                <div className="text-xs text-muted-foreground">{uiI18n.t("optionalLeaveThisEmptyForAiToChooseWho", {ns: "novelCharacterPanel"})}</div>
                <div className="max-h-40 space-y-2 overflow-auto rounded-xl border bg-background/70 p-3">
                  {characters.map((character) => (
                    <label key={character.id} className="flex items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={supplementalAnchorIds.includes(character.id)}
                        onChange={() => toggleSupplementalAnchor(character.id)}
                      />
                      <span>
                        {character.name}
                        <span className="ml-1 text-xs text-muted-foreground">({character.role})</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-2">
                <div className="font-medium">{uiI18n.t("desiredCharacterFunction", {ns: "novelCharacterPanel"})}</div>
                <SelectControl
                  className="w-full rounded-md border bg-background p-2 text-sm"
                  value={supplementalTargetRole}
                  onChange={(event) => setSupplementalTargetRole(event.target.value as CharacterCastRole | "auto")}
                >
                  <option value="auto">{uiI18n.t("letAiDecide", {ns: "novelCharacterPanel"})}</option>
                  <option value="protagonist">{uiI18n.t("protagonistBadge", {ns: "novelCharacterPanel"})}</option>
                  <option value="antagonist">{uiI18n.t("mainAntagonist", {ns: "novelCharacterPanel"})}</option>
                  <option value="ally">{uiI18n.t("ally", {ns: "novelCharacterPanel"})}</option>
                  <option value="foil">{uiI18n.t("foil", {ns: "novelCharacterPanel"})}</option>
                  <option value="mentor">{uiI18n.t("mentor", {ns: "novelCharacterPanel"})}</option>
                  <option value="love_interest">{uiI18n.t("loveInterest", {ns: "novelCharacterPanel"})}</option>
                  <option value="pressure_source">{uiI18n.t("sourceOfPressure", {ns: "novelCharacterPanel"})}</option>
                  <option value="catalyst">{uiI18n.t("catalyst", {ns: "novelCharacterPanel"})}</option>
                </SelectControl>
              </div>
              <div className="space-y-2">
                <label className="font-medium" htmlFor="supplemental-character-count">{t("presentation.candidateCountLabel")}</label>
                <Input id="supplemental-character-count" type="number" min={1} step={1} placeholder={t("presentation.candidateCountPlaceholder")} value={supplementalCount}
                  aria-invalid={invalidCount} aria-describedby={invalidCount ? "supplemental-count-error" : undefined}
                  onChange={event => setSupplementalCount(event.target.value)}/>
                {invalidCount ? <p id="supplemental-count-error" className="text-xs text-destructive">{t("presentation.candidateCountInvalid")}</p> : null}
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-medium">{uiI18n.t("additionalGuidance", {ns: "novelCharacterPanel"})}</div>
              <textarea
                className="min-h-[140px] w-full rounded-xl border bg-background p-3 text-sm"
                placeholder={uiI18n.t("forExampleSomeoneWhoKeepsPressuringTheProtagonistWithout", {ns: "novelCharacterPanel"})}
                value={supplementalPrompt}
                onChange={(event) => setSupplementalPrompt(event.target.value)}
              />
            </div>

            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                checked={supplementalUseWorldContext}
                onChange={(event) => setSupplementalUseWorldContext(event.target.checked)}
              />
              {uiI18n.t("useThisNovelSWorld", {ns: "novelCharacterPanel"})}</label>

            <div className="flex flex-wrap gap-2">
              <AiButton
                onClick={handleGenerateSupplementalCharacters}
                disabled={isGeneratingSupplementalCharacters || invalidCount || (supplementalMode === "linked" && characters.length === 0)}
              >
                {isGeneratingSupplementalCharacters ? uiI18n.t("generatingStatus_51d362", {ns: "novelCharacterPanel"}) : uiI18n.t("generateSupportingCharacterCandidates", {ns: "novelCharacterPanel"})}
              </AiButton>
              <Badge variant="outline">{uiI18n.t("linkedCharactersPrioritizeGapsAroundTheExistingCast", {ns: "novelCharacterPanel"})}</Badge>
            </div>

            {supplementalStatusText ? (
              <div className="rounded-xl border border-border/70 bg-background/80 p-3 text-xs text-muted-foreground">
                {supplementalStatusText}
              </div>
            ) : null}
          </div>

          <div className="space-y-3 rounded-xl border border-border/70 bg-background p-4 xl:min-h-0 xl:overflow-y-auto">
            <div className="flex flex-wrap items-center gap-2">
              <div className="font-medium">{uiI18n.t("candidateResults", {ns: "novelCharacterPanel"})}</div>
              {supplementalResult ? <Badge variant="outline"><UiText namespace="novelCharacterPanel" messageKey="candidateCount" values={{length: (supplementalResult.candidates.length)}} /></Badge> : null}
              {supplementalResult?.mode ? <Badge variant="outline"><UiText namespace="novelCharacterPanel" messageKey="generationModeValue1" values={{value1: (SUPPLEMENTAL_MODE_LABELS[supplementalResult.mode])}} /></Badge> : null}
            </div>
            {supplementalResult?.planningSummary ? (
              <div className="rounded-xl border border-amber-200/60 bg-amber-50/50 p-3 text-xs text-muted-foreground"><UiText namespace="novelCharacterPanel" messageKey="aiAssessmentPlanningsummary" values={{planningSummary: (supplementalResult.planningSummary)}} /></div>
            ) : null}

            {isGeneratingSupplementalCharacters ? (
              <div className="flex min-h-[320px] items-center justify-center rounded-xl border border-dashed text-sm text-muted-foreground">{uiI18n.t("analyzingTheCastAndPreparingSupportingCharacterCandidates", {ns: "novelCharacterPanel"})}</div>
            ) : supplementalResult?.candidates.length ? (
              <div className="space-y-3">
                {supplementalResult.candidates.map((candidate) => (
                  <SupplementalCandidateCard
                    key={candidate.name}
                    candidate={candidate}
                    isApplyingSupplementalCharacter={isApplyingSupplementalCharacter}
                    onApply={() => void handleApplySupplementalCharacter(candidate)}
                  />
                ))}
              </div>
            ) : (
              <div className="flex min-h-[320px] items-center justify-center rounded-xl border border-dashed px-6 text-center text-sm text-muted-foreground">{uiI18n.t("describeTheCharacterTypeYouNeedOrLetAi", {ns: "novelCharacterPanel"})}</div>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SupplementalCandidateCard(props: {
  candidate: SupplementalCharacterCandidate;
  isApplyingSupplementalCharacter: boolean;
  onApply: () => void;
}) {
  useUiTranslation("novelCharacterPanel");
  const { candidate, isApplyingSupplementalCharacter, onApply } = props;

  return (
    <div className="rounded-xl border border-border/70 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <div className="font-medium">{candidate.name}</div>
            <Badge variant="outline">{candidate.role}</Badge>
            <Badge variant="secondary">{getCastRoleLabel(candidate.castRole)}</Badge>
            <Badge variant="outline"><UiText namespace="novelCharacterPanel" messageKey="genderValue1" values={{value1: (getCharacterGenderLabel(candidate.gender))}} /></Badge>
          </div>
          <div className="text-sm text-muted-foreground">{candidate.summary}</div>
        </div>
        <Button size="sm" onClick={onApply} disabled={isApplyingSupplementalCharacter}>
          {isApplyingSupplementalCharacter ? uiI18n.t("creatingCharacter", {ns: "novelCharacterPanel"}) : uiI18n.t("createThisCharacter", {ns: "novelCharacterPanel"})}
        </Button>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
          <div><UiText namespace="novelCharacterPanel" messageKey="storyFunctionStoryfunction" values={{storyFunction: (candidate.storyFunction)}} /></div>
          <div><UiText namespace="novelCharacterPanel" messageKey="relationshipWithTheProtagonistValue1" values={{value1: (candidate.relationToProtagonist || uiI18n.t("notSpecifiedByAi", {ns: "novelCharacterPanel"}))}} /></div>
          <div><UiText namespace="novelCharacterPanel" messageKey="externalGoalValue1" values={{value1: (candidate.outerGoal || uiI18n.t("toBeCompleted", {ns: "novelCharacterPanel"}))}} /></div>
          <div><UiText namespace="novelCharacterPanel" messageKey="currentGoalValue1" values={{value1: (candidate.currentGoal || uiI18n.t("toBeCompleted", {ns: "novelCharacterPanel"}))}} /></div>
        </div>
        <div className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
          <div><UiText namespace="novelCharacterPanel" messageKey="firstImpressionValue1" values={{value1: (candidate.firstImpression || uiI18n.t("toBeCompleted", {ns: "novelCharacterPanel"}))}} /></div>
          <div><UiText namespace="novelCharacterPanel" messageKey="coreFearValue1" values={{value1: (candidate.fear || uiI18n.t("toBeCompleted", {ns: "novelCharacterPanel"}))}} /></div>
          <div><UiText namespace="novelCharacterPanel" messageKey="misbeliefValue1" values={{value1: (candidate.misbelief || uiI18n.t("toBeCompleted", {ns: "novelCharacterPanel"}))}} /></div>
          <div><UiText namespace="novelCharacterPanel" messageKey="whyThisCharacterIsNeededValue1" values={{value1: (candidate.whyNow || uiI18n.t("noFurtherExplanationFromAi", {ns: "novelCharacterPanel"}))}} /></div>
        </div>
      </div>

      {candidate.relations.length > 0 ? (
        <div className="mt-3 space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{uiI18n.t("suggestedRelationshipsToAdd", {ns: "novelCharacterPanel"})}</div>
          <div className="grid gap-2 sm:grid-cols-2">
            {candidate.relations.map((relation, index) => (
              <div key={`${candidate.name}-${relation.sourceName}-${relation.targetName}-${index}`} className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
                <div className="font-medium text-foreground">{getSupplementalRelationLabel(candidate, relation)}</div>
                <div><UiText namespace="novelCharacterPanel" messageKey="surfaceRelationshipSurfacerelation" values={{surfaceRelation: (relation.surfaceRelation)}} /></div>
                {relation.hiddenTension ? <div><UiText namespace="novelCharacterPanel" messageKey="hiddenTensionHiddentension" values={{hiddenTension: (relation.hiddenTension)}} /></div> : null}
                {relation.conflictSource ? <div><UiText namespace="novelCharacterPanel" messageKey="sourceOfConflictConflictsource" values={{conflictSource: (relation.conflictSource)}} /></div> : null}
                {relation.nextTurnPoint ? <div><UiText namespace="novelCharacterPanel" messageKey="nextTurningPointNextturnpoint" values={{nextTurnPoint: (relation.nextTurnPoint)}} /></div> : null}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-3 rounded-xl border border-dashed p-3 text-xs text-muted-foreground">{uiI18n.t("thisCharacterIsRelativelyIndependentSoNoRelationshipIs", {ns: "novelCharacterPanel"})}</div>
      )}
    </div>
  );
}
