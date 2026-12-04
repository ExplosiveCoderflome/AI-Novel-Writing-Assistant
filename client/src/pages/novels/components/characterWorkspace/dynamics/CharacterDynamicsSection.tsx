import UiText from "@/components/i18n/LocalizedText";
import { createUiMessageError, i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Character } from "@ai-novel/shared/types/novel";
import AiButton from "@/components/common/AiButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  confirmCharacterCandidate,
  getCharacterCandidates,
  getCharacterDynamicsOverview,
  mergeCharacterCandidate,
  rebuildCharacterDynamics,
  updateCharacterDynamicState,
} from "@/api/novelCharacterDynamics";
import { queryKeys } from "@/api/queryKeys";

type DynamicsView = "overview" | "candidates" | "relations" | "duties";

interface CharacterDynamicsSectionProps {
  novelId: string;
  selectedCharacter?: Character;
  selectedCharacterId: string;
  onSelectedCharacterChange: (id: string) => void;
}

function riskTone(risk: "none" | "info" | "warn" | "high"): string {
  switch (risk) {
    case "high":
      return "border-rose-300/70 bg-rose-50 text-rose-700";
    case "warn":
      return "border-amber-300/70 bg-amber-50 text-amber-700";
    case "info":
      return "border-sky-300/70 bg-sky-50 text-sky-700";
    default:
      return "border-border/70 bg-background text-muted-foreground";
  }
}

export default function CharacterDynamicsSection(props: CharacterDynamicsSectionProps) {
  useUiTranslation("novelCharacterDynamicsSection");
  const { novelId, selectedCharacter, selectedCharacterId, onSelectedCharacterChange } = props;
  const queryClient = useQueryClient();
  const [activeView, setActiveView] = useState<DynamicsView>("overview");
  const [manualState, setManualState] = useState({
    currentState: "",
    currentGoal: "",
    factionLabel: "",
    stanceLabel: "",
    summary: "",
  });

  useEffect(() => {
    setManualState({
      currentState: selectedCharacter?.currentState ?? "",
      currentGoal: selectedCharacter?.currentGoal ?? "",
      factionLabel: "",
      stanceLabel: "",
      summary: "",
    });
  }, [selectedCharacter?.id, selectedCharacter?.currentGoal, selectedCharacter?.currentState]);

  const overviewQuery = useQuery({
    queryKey: queryKeys.novels.characterDynamicsOverview(novelId),
    queryFn: () => getCharacterDynamicsOverview(novelId),
    enabled: Boolean(novelId),
  });

  const candidatesQuery = useQuery({
    queryKey: queryKeys.novels.characterCandidates(novelId),
    queryFn: () => getCharacterCandidates(novelId),
    enabled: Boolean(novelId),
  });

  const overview = overviewQuery.data?.data ?? null;
  const candidates = candidatesQuery.data?.data ?? [];
  const pendingCandidates = useMemo(
    () => candidates.filter((candidate) => candidate.status === "pending"),
    [candidates],
  );
  const assignmentsByCharacterId = useMemo(
    () => new Map((overview?.assignments ?? []).map((assignment) => [assignment.characterId, assignment])),
    [overview?.assignments],
  );
  const selectedOverviewCharacter = useMemo(
    () => overview?.characters.find((item) => item.characterId === selectedCharacterId) ?? null,
    [overview?.characters, selectedCharacterId],
  );

  const invalidateDynamics = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.detail(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterRelations(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterDynamicsOverview(novelId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.novels.characterCandidates(novelId) }),
    ]);
  };

  const rebuildMutation = useMutation({
    mutationFn: () => rebuildCharacterDynamics(novelId),
    onSuccess: async () => {
      await invalidateDynamics();
    },
  });

  const confirmMutation = useMutation({
    mutationFn: (candidateId: string) => confirmCharacterCandidate(novelId, candidateId),
    onSuccess: async (response) => {
      const characterId = response.data?.characterId ?? "";
      if (characterId) {
        onSelectedCharacterChange(characterId);
      }
      await invalidateDynamics();
    },
  });

  const mergeMutation = useMutation({
    mutationFn: (candidateId: string) => mergeCharacterCandidate(novelId, candidateId, {
      characterId: selectedCharacterId,
    }),
    onSuccess: async () => {
      await invalidateDynamics();
    },
  });

  const manualStateMutation = useMutation({
    mutationFn: () => {
      if (!selectedCharacterId) {
        throw createUiMessageError({key: "novelCharacterDynamicsSection:presentation.selectCharacterFirst", fallback: "请先选择一个角色。"});
      }
      return updateCharacterDynamicState(novelId, selectedCharacterId, {
        currentState: manualState.currentState.trim() || undefined,
        currentGoal: manualState.currentGoal.trim() || undefined,
        factionLabel: manualState.factionLabel.trim() || undefined,
        stanceLabel: manualState.stanceLabel.trim() || undefined,
        summary: manualState.summary.trim() || undefined,
        decisionNote: manualState.summary.trim() || undefined,
      });
    },
    onSuccess: async () => {
      await invalidateDynamics();
    },
  });

  return (
    <Card className="border-border/70">
      <CardHeader className="gap-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="space-y-1">
            <CardTitle>{uiI18n.t("characterDynamics", {ns: "novelCharacterDynamicsSection"})}</CardTitle>
            <div className="text-sm text-muted-foreground">{uiI18n.t("trackCharacterDynamics", {ns: "novelCharacterDynamicsSection"})}</div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge variant="outline">{overview?.currentVolume?.title ?? uiI18n.t("currentVolumeNotIdentified", {ns: "novelCharacterDynamicsSection"})}</Badge>
            <Badge variant="outline"><UiText namespace="novelCharacterDynamicsSection" messageKey="candidatesAwaitingConfirmationValue1Number" values={{value1: (overview?.pendingCandidateCount ?? pendingCandidates.length)}} /></Badge>
            <AiButton
              variant="outline"
              size="sm"
              onClick={() => rebuildMutation.mutate()}
              disabled={rebuildMutation.isPending}
            >
              {rebuildMutation.isPending ? uiI18n.t("rebuilding", {ns: "novelCharacterDynamicsSection"}) : uiI18n.t("rebuildCharacterDynamics", {ns: "novelCharacterDynamicsSection"})}
            </AiButton>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {(["overview", "candidates", "relations", "duties"] as DynamicsView[]).map((view) => (
            <Button
              key={view}
              type="button"
              size="sm"
              variant={activeView === view ? "default" : "outline"}
              onClick={() => setActiveView(view)}
            >
              {{
                overview: uiI18n.t("presentation.overview", {ns: "novelCharacterDynamicsSection"}),
                candidates: uiI18n.t("presentation.candidates", {ns: "novelCharacterDynamicsSection"}),
                relations: uiI18n.t("presentation.relationships", {ns: "novelCharacterDynamicsSection"}),
                duties: uiI18n.t("presentation.duties", {ns: "novelCharacterDynamicsSection"}),
              }[view]}
            </Button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {overviewQuery.isLoading ? (
          <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("loadingCharacterDynamics", {ns: "novelCharacterDynamicsSection"})}</div>
        ) : null}

        {activeView === "overview" && overview ? (
          <div className="space-y-4">
            <div className="rounded-2xl border border-border/70 bg-muted/20 p-4 text-sm text-muted-foreground">
              {overview.summary}
            </div>
            <div className="grid gap-3 xl:grid-cols-2">
              {overview.characters.map((item) => (
                <button
                  key={item.characterId}
                  type="button"
                  onClick={() => onSelectedCharacterChange(item.characterId)}
                  className="rounded-2xl border border-border/70 p-4 text-left transition hover:border-primary/40 hover:bg-muted/20"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-medium">{item.name}</div>
                      <div className="text-xs text-muted-foreground">{item.role}</div>
                    </div>
                    <Badge className={riskTone(item.absenceRisk)} variant="outline">
                      {item.absenceRisk === "none" ? uiI18n.t("stable", {ns: "novelCharacterDynamicsSection"}) : uiI18n.t("riskAbsencerisk", {ns: "novelCharacterDynamicsSection", absenceRisk: uiI18n.t(`presentation.risk.${item.absenceRisk}`, {ns: "novelCharacterDynamicsSection", defaultValue: item.absenceRisk})})}
                    </Badge>
                  </div>
                  <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                    <div><UiText namespace="novelCharacterDynamicsSection" messageKey="volumeDutyValue1" values={{value1: (item.volumeResponsibility ?? uiI18n.t("notAssigned", {ns: "novelCharacterDynamicsSection"}))}} /></div>
                    <div><UiText namespace="novelCharacterDynamicsSection" messageKey="plannedAppearancesValue1" values={{value1: (item.plannedChapterOrders.join("、") || uiI18n.t("unspecified", {ns: "novelCharacterDynamicsSection"}))}} /></div>
                    <div><UiText namespace="novelCharacterDynamicsSection" messageKey="lastAppearanceValue1AppearancesAppearancecountNumber" values={{value1: (item.lastAppearanceChapterOrder ?? uiI18n.t("none", {ns: "novelCharacterDynamicsSection"})), appearanceCount: (item.appearanceCount)}} /></div>
                    {item.factionLabel ? <div><UiText namespace="novelCharacterDynamicsSection" messageKey="factionFactionlabelValue2" values={{factionLabel: (item.factionLabel), value2: (item.stanceLabel ? (" " + uiI18n.t("stanceStancelabel", {ns: "novelCharacterDynamicsSection", stanceLabel: uiTextValue((item.stanceLabel), "template")})) : "")}} /></div> : null}
                  </div>
                </button>
              ))}
            </div>

            {selectedCharacter ? (
              <div className="rounded-2xl border border-border/70 bg-background/80 p-4">
                <div className="mb-3 text-sm font-medium">{uiI18n.t("editThisCharacterSCurrentState", {ns: "novelCharacterDynamicsSection"})}</div>
                <div className="grid gap-3 md:grid-cols-2">
                  <Input
                    placeholder={uiI18n.t("currentStatus", {ns: "novelCharacterDynamicsSection"})}
                    value={manualState.currentState}
                    onChange={(event) => setManualState((prev) => ({ ...prev, currentState: event.target.value }))}
                  />
                  <Input
                    placeholder={uiI18n.t("currentGoal", {ns: "novelCharacterDynamicsSection"})}
                    value={manualState.currentGoal}
                    onChange={(event) => setManualState((prev) => ({ ...prev, currentGoal: event.target.value }))}
                  />
                  <Input
                    placeholder={uiI18n.t("factionOrAllegiance", {ns: "novelCharacterDynamicsSection"})}
                    value={manualState.factionLabel}
                    onChange={(event) => setManualState((prev) => ({ ...prev, factionLabel: event.target.value }))}
                  />
                  <Input
                    placeholder={uiI18n.t("stance", {ns: "novelCharacterDynamicsSection"})}
                    value={manualState.stanceLabel}
                    onChange={(event) => setManualState((prev) => ({ ...prev, stanceLabel: event.target.value }))}
                  />
                </div>
                <textarea
                  className="mt-3 min-h-[88px] w-full rounded-xl border bg-background p-3 text-sm"
                  placeholder={uiI18n.t("describeWhyThisChangedItsLaterEffectsOrWhat", {ns: "novelCharacterDynamicsSection"})}
                  value={manualState.summary}
                  onChange={(event) => setManualState((prev) => ({ ...prev, summary: event.target.value }))}
                />
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    onClick={() => manualStateMutation.mutate()}
                    disabled={manualStateMutation.isPending || !selectedCharacterId}
                  >
                    {manualStateMutation.isPending ? uiI18n.t("savingEllipsis", {ns: "novelCharacterDynamicsSection"}) : uiI18n.t("saveCurrentState", {ns: "novelCharacterDynamicsSection"})}
                  </Button>
                  {selectedOverviewCharacter?.volumeResponsibility ? (
                    <Badge variant="outline"><UiText namespace="novelCharacterDynamicsSection" messageKey="currentVolumeDutyVolumeresponsibility" values={{volumeResponsibility: (selectedOverviewCharacter.volumeResponsibility)}} /></Badge>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {activeView === "candidates" ? (
          pendingCandidates.length > 0 ? (
            <div className="grid gap-3 xl:grid-cols-2">
              {pendingCandidates.map((candidate) => (
                <div key={candidate.id} className="rounded-2xl border border-border/70 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="font-medium">{candidate.proposedName}</div>
                      <div className="text-xs text-muted-foreground">
                        {candidate.proposedRole || uiI18n.t("characterRoleNotSpecified", {ns: "novelCharacterDynamicsSection"})}{typeof candidate.sourceChapterOrder === "number" ? (" " + uiI18n.t("sourceChapterSourcechapterorderNumber", {ns: "novelCharacterDynamicsSection", sourceChapterOrder: uiTextValue((candidate.sourceChapterOrder), "template")})) : ""}
                      </div>
                    </div>
                    <Badge variant="outline">{typeof candidate.confidence === "number" ? uiI18n.t("confidenceValue1Number", {ns: "novelCharacterDynamicsSection", value1: uiTextValue((Math.round(candidate.confidence * 100)), "template")}) : uiI18n.t("awaitingConfirmation", {ns: "novelCharacterDynamicsSection"})}</Badge>
                  </div>
                  {candidate.summary ? <div className="mt-3 text-sm text-muted-foreground">{candidate.summary}</div> : null}
                  {candidate.evidence.length > 0 ? (
                    <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                      {candidate.evidence.map((evidence, index) => (
                        <div key={`${candidate.id}-${index}`}><UiText namespace="novelCharacterDynamicsSection" messageKey="evidenceLabel" values={{evidence: (evidence)}} /></div>
                      ))}
                    </div>
                  ) : null}
                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      onClick={() => confirmMutation.mutate(candidate.id)}
                      disabled={confirmMutation.isPending}
                    >
                      {confirmMutation.isPending ? uiI18n.t("confirming", {ns: "novelCharacterDynamicsSection"}) : uiI18n.t("createAsANewCharacter", {ns: "novelCharacterDynamicsSection"})}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => mergeMutation.mutate(candidate.id)}
                      disabled={mergeMutation.isPending || !selectedCharacterId}
                    >
                      {mergeMutation.isPending ? uiI18n.t("merging", {ns: "novelCharacterDynamicsSection"}) : selectedCharacterId ? uiI18n.t("mergeIntoTheSelectedCharacter", {ns: "novelCharacterDynamicsSection"}) : uiI18n.t("selectAnExistingCharacterFirst", {ns: "novelCharacterDynamicsSection"})}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("noNewCharacterCandidatesAwaitConfirmationAfterYouWrite", {ns: "novelCharacterDynamicsSection"})}</div>
          )
        ) : null}

        {activeView === "relations" ? (
          overview?.relations?.length ? (
            <div className="grid gap-3 xl:grid-cols-2">
              {overview.relations.map((relation) => (
                <div key={relation.id} className="rounded-2xl border border-border/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium">{relation.sourceCharacterName}{" -> "}{relation.targetCharacterName}</div>
                    <Badge variant="outline">{relation.stageLabel}</Badge>
                  </div>
                  <div className="mt-3 text-sm text-muted-foreground">{relation.stageSummary}</div>
                  <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                    {relation.volumeTitle ? <div><UiText namespace="novelCharacterDynamicsSection" messageKey="volumeVolumetitle" values={{volumeTitle: (relation.volumeTitle)}} /></div> : null}
                    {typeof relation.chapterOrder === "number" ? <div><UiText namespace="novelCharacterDynamicsSection" messageKey="latestDevelopmentChapterChapterorderNumber" values={{chapterOrder: (relation.chapterOrder)}} /></div> : null}
                    {relation.nextTurnPoint ? <div><UiText namespace="novelCharacterDynamicsSection" messageKey="nextStageTriggerNextturnpoint" values={{nextTurnPoint: (relation.nextTurnPoint)}} /></div> : null}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("noRelationshipStagesYetTheyWillAppearAfterYou", {ns: "novelCharacterDynamicsSection"})}</div>
          )
        ) : null}

        {activeView === "duties" ? (
          overview?.characters?.length ? (
            <div className="space-y-3">
              {overview.characters.map((item) => {
                const assignment = assignmentsByCharacterId.get(item.characterId);
                return (
                  <div key={item.characterId} className="rounded-2xl border border-border/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium">{item.name}</div>
                        <div className="text-xs text-muted-foreground">{assignment?.roleLabel || item.role}</div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {assignment?.isCore ? <Badge variant="secondary">{uiI18n.t("coreToThisVolume", {ns: "novelCharacterDynamicsSection"})}</Badge> : null}
                        <Badge className={riskTone(item.absenceRisk)} variant="outline">
                          {item.absenceRisk === "none" ? uiI18n.t("noAbsenceRisk", {ns: "novelCharacterDynamicsSection"}) : uiI18n.t("chaptersAbsentAbsencespanNumber", {ns: "novelCharacterDynamicsSection", absenceSpan: uiTextValue((item.absenceSpan), "template")})}
                        </Badge>
                      </div>
                    </div>
                    <div className="mt-3 grid gap-2 text-sm text-muted-foreground md:grid-cols-3">
                      <div><UiText namespace="novelCharacterDynamicsSection" messageKey="dutyValue1" values={{value1: (assignment?.responsibility ?? uiI18n.t("notAssigned_52496e", {ns: "novelCharacterDynamicsSection"}))}} /></div>
                      <div><UiText namespace="novelCharacterDynamicsSection" messageKey="expectedAppearanceValue1" values={{value1: (assignment?.appearanceExpectation ?? uiI18n.t("unspecified", {ns: "novelCharacterDynamicsSection"}))}} /></div>
                      <div><UiText namespace="novelCharacterDynamicsSection" messageKey="plannedChaptersValue1" values={{value1: (assignment?.plannedChapterOrders.join("、") || uiI18n.t("unspecified", {ns: "novelCharacterDynamicsSection"}))}} /></div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed p-6 text-sm text-muted-foreground">{uiI18n.t("noCharacterDutiesForThisVolumeYetRebuildCharacter", {ns: "novelCharacterDynamicsSection"})}</div>
          )
        ) : null}
      </CardContent>
    </Card>
  );
}
