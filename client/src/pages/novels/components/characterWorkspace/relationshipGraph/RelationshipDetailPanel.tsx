import { formatNumber, i18n as uiI18n, localizeMessage, useTranslation as useUiTranslation } from "@/i18n";
import type { ReactNode } from "react";
import { AlertTriangle, ArrowRight, ExternalLink, GitBranch, Sparkles, UsersRound, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { castRoleLabel } from "../presentation/labels.ts";
import { isProtagonistCharacter } from "../domain/identity";
import type {
  RelationshipGraphEdge,
  RelationshipGraphNode,
} from "../characterRelationshipGraphModel";
import { CharacterSketchAvatar } from "./CharacterSketchAvatar";

export interface RelationshipDetailPanelProps {
  selectedNode: RelationshipGraphNode | null;
  selectedEdge: RelationshipGraphEdge | null;
  allEdges: RelationshipGraphEdge[];
  onFocusNode: (id: string) => void;
  onFocusEdge: (id: string) => void;
  onOpenCharacter?: (id: string) => void;
  onClose?: () => void;
}

function edgeToneColor(edge: RelationshipGraphEdge): string {
  if (edge.isHighTension) return "#f97316";
  if (edge.isDynamic) return "#0284c7";
  return "#64748b";
}

export function RelationshipDetailPanel({
  selectedNode,
  selectedEdge,
  allEdges,
  onFocusNode,
  onFocusEdge,
  onOpenCharacter,
  onClose,
}: RelationshipDetailPanelProps) {
  useUiTranslation("novelCharacterWorkspace");

  return (
    <aside
      data-testid="relationship-detail-panel"
      className="max-h-[44dvh] min-h-0 overflow-y-auto bg-background p-4 xl:h-full xl:max-h-none"
    >
      {selectedEdge ? (
        <EdgeDetail edge={selectedEdge} onFocusNode={onFocusNode} onClose={onClose} />
      ) : selectedNode ? (
        <NodeDetail
          node={selectedNode}
          allEdges={allEdges}
          onFocusNode={onFocusNode}
          onFocusEdge={onFocusEdge}
          onOpenCharacter={onOpenCharacter}
          onClose={onClose}
        />
      ) : (
        <div className="flex h-full min-h-[240px] items-center justify-center rounded-2xl bg-muted/20 p-6 text-center text-sm text-muted-foreground">
          {uiI18n.t("selectACharacterOrConnectionForDetails", { ns: "novelCharacterWorkspace" })}
        </div>
      )}
    </aside>
  );
}

function CloseDetailButton({ onClose }: { onClose?: () => void }) {
  if (!onClose) return null;
  const label = uiI18n.t("graphCollapseDetails", { ns: "novelCharacterWorkspace" });
  return (
    <button
      type="button"
      onClick={onClose}
      title={label}
      aria-label={label}
      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-background/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <X className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

function detailAvatarTone(character: RelationshipGraphNode["character"]): string {
  if (isProtagonistCharacter(character)) return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (character.castRole === "antagonist" || character.castRole === "pressure_source") return "bg-orange-500/15 text-orange-700 dark:text-orange-300";
  if (character.castRole === "ally" || character.castRole === "mentor") return "bg-sky-500/15 text-sky-700 dark:text-sky-300";
  if (character.castRole === "love_interest") return "bg-rose-500/15 text-rose-700 dark:text-rose-300";
  return "bg-background/80 text-foreground/80";
}

function NodeDetail({
  node,
  allEdges,
  onFocusNode,
  onFocusEdge,
  onOpenCharacter,
  onClose,
}: {
  node: RelationshipGraphNode;
  allEdges: RelationshipGraphEdge[];
  onFocusNode: (id: string) => void;
  onFocusEdge: (id: string) => void;
  onOpenCharacter?: (id: string) => void;
  onClose?: () => void;
}) {
  useUiTranslation("novelCharacterWorkspace");
  const { character } = node;
  const isProtagonist = isProtagonistCharacter(character);
  const directEdges = allEdges.filter((edge) => edge.source === node.id || edge.target === node.id);

  return (
    <div className="space-y-4">
      <div className={cn(
        "space-y-2.5 rounded-2xl p-4",
        isProtagonist ? "bg-emerald-500/10" : "bg-muted/30",
      )}>
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2.5">
            <div className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl",
              detailAvatarTone(character),
            )}>
              <CharacterSketchAvatar seed={character.id || character.name} gender={character.gender} className="h-8 w-8" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <div className="break-words text-base font-semibold text-foreground">{character.name}</div>
                <span className="inline-flex items-center rounded-full bg-background/80 px-2.5 py-0.5 text-[11px] font-medium text-foreground/85">
                  {castRoleLabel(character.castRole)}
                </span>
                {isProtagonist ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    <Sparkles className="h-3 w-3" />
                    {uiI18n.t("narrativeCore", { ns: "novelCharacterWorkspace" })}
                  </span>
                ) : null}
              </div>
              {character.role ? (
                <div className="text-xs leading-5 text-muted-foreground">{character.role}</div>
              ) : null}
            </div>
          </div>
          <CloseDetailButton onClose={onClose} />
        </div>
        {onOpenCharacter ? (
          <div>
            <button
              type="button"
              onClick={() => onOpenCharacter(character.id)}
              className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>{uiI18n.t("graphViewFullProfile", { ns: "novelCharacterWorkspace" })}</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        ) : null}
        <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
          <MiniStat icon={<UsersRound className="h-3.5 w-3.5" />} label={uiI18n.t("relationshipCount", { ns: "novelCharacterWorkspace" })} value={formatNumber(node.relationCount)} />
          <MiniStat icon={<GitBranch className="h-3.5 w-3.5" />} label={uiI18n.t("dynamicStages", { ns: "novelCharacterWorkspace" })} value={formatNumber(node.dynamicCount)} />
        </div>
      </div>

      {!character.castRole ? (
        <p className="rounded-xl bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-800 dark:text-amber-200">
          {uiI18n.t("graphUnclassifiedRoleTip", { ns: "novelCharacterWorkspace" })}
        </p>
      ) : null}

      <div className="space-y-3">
        <DetailBlock title={uiI18n.t("currentGoal", { ns: "novelCharacterWorkspace" })} value={character.currentGoal} />
        <DetailBlock title={uiI18n.t("currentStatus", { ns: "novelCharacterWorkspace" })} value={character.currentState} />
        <DetailBlock title={uiI18n.t("storyFunctionLabel", { ns: "novelCharacterWorkspace" })} value={character.storyFunction} />
        <DetailBlock title={uiI18n.t("relationshipWithTheProtagonist", { ns: "novelCharacterWorkspace" })} value={character.relationToProtagonist} />
      </div>

      <div className="space-y-2 border-t border-border/35 pt-3">
        <div className="text-xs font-medium text-muted-foreground">
          {uiI18n.t("graphDirectRelations", { ns: "novelCharacterWorkspace", count: directEdges.length })}
        </div>
        {directEdges.length ? (
          <div className="space-y-1.5">
            {directEdges.map((edge) => {
              const isSource = edge.source === node.id;
              const peerId = isSource ? edge.target : edge.source;
              const peerName = isSource
                ? localizeMessage(edge.uiMessages?.targetName, edge.targetName)
                : localizeMessage(edge.uiMessages?.sourceName, edge.sourceName);
              const relationLabel = localizeMessage(edge.uiMessages?.label, edge.label);
              return (
                <div key={edge.id} className="flex items-center justify-between gap-2 rounded-xl bg-muted/25 px-3 py-2 text-xs transition-colors hover:bg-muted/45">
                  <button
                    type="button"
                    onClick={() => onFocusNode(peerId)}
                    className="min-w-0 truncate text-left font-medium text-foreground hover:text-primary"
                  >
                    {peerName}
                  </button>
                  <button
                    type="button"
                    onClick={() => onFocusEdge(edge.id)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-background/80 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: edgeToneColor(edge) }} />
                    <span className="max-w-[110px] truncate">{relationLabel}</span>
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">{uiI18n.t("graphNoDirectRelations", { ns: "novelCharacterWorkspace" })}</p>
            <p className="rounded-xl bg-muted/30 px-3 py-2 text-xs leading-5 text-muted-foreground">
              {uiI18n.t("graphNoDirectRelationsTip", { ns: "novelCharacterWorkspace" })}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function EdgeDetail({
  edge,
  onFocusNode,
  onClose,
}: {
  edge: RelationshipGraphEdge;
  onFocusNode: (id: string) => void;
  onClose?: () => void;
}) {
  useUiTranslation("novelCharacterWorkspace");
  const relation = edge.staticRelation;
  const sortedStages = [...edge.dynamicStages].sort((a, b) => (a.chapterOrder ?? 0) - (b.chapterOrder ?? 0));
  const currentStage = sortedStages.find((stage) => stage.isCurrent) ?? sortedStages.at(-1) ?? null;
  const sourceLabel = localizeMessage(edge.uiMessages?.sourceName, edge.sourceName) || uiI18n.t("presentation.unknownCharacter", { ns: "novelCharacterWorkspace" });
  const targetLabel = localizeMessage(edge.uiMessages?.targetName, edge.targetName) || uiI18n.t("presentation.unknownCharacter", { ns: "novelCharacterWorkspace" });

  return (
    <div className="space-y-4">
      <div className="space-y-2.5 rounded-2xl bg-muted/30 p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground">
            <button type="button" onClick={() => onFocusNode(edge.source)} className="rounded-md hover:text-primary hover:underline">
              {sourceLabel}
            </button>
            <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <button type="button" onClick={() => onFocusNode(edge.target)} className="rounded-md hover:text-primary hover:underline">
              {targetLabel}
            </button>
          </div>
          <CloseDetailButton onClose={onClose} />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-background/85 px-2.5 py-0.5 text-xs font-medium text-foreground">
            <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: edgeToneColor(edge) }} />
            {localizeMessage(edge.uiMessages?.label, edge.label)}
          </span>
          {edge.isDynamic ? (
            <span className="inline-flex items-center rounded-full bg-sky-500/12 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
              {uiI18n.t("dynamicStages", { ns: "novelCharacterWorkspace" })}
            </span>
          ) : null}
          {edge.isHighTension ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-medium text-orange-700 dark:text-orange-300">
              <AlertTriangle className="h-3 w-3" />
              {uiI18n.t("highTension", { ns: "novelCharacterWorkspace" })}
            </span>
          ) : null}
        </div>
      </div>

      <div className="space-y-3">
        <DetailBlock title={uiI18n.t("surfaceRelationship", { ns: "novelCharacterWorkspace" })} value={relation?.surfaceRelation} />
        <DetailBlock title={uiI18n.t("hiddenTension", { ns: "novelCharacterWorkspace" })} value={relation?.hiddenTension} />
        <DetailBlock title={uiI18n.t("sourceOfConflict", { ns: "novelCharacterWorkspace" })} value={relation?.conflictSource} />
        <DetailBlock title={uiI18n.t("unequalKnowledgeOfSecrets", { ns: "novelCharacterWorkspace" })} value={relation?.secretAsymmetry} />
        <DetailBlock title={uiI18n.t("nextTurningPoint", { ns: "novelCharacterWorkspace" })} value={currentStage?.nextTurnPoint ?? relation?.nextTurnPoint} />
      </div>

      {sortedStages.length > 0 ? (
        <div className="space-y-2.5 border-t border-border/35 pt-3">
          <div className="text-xs font-medium text-muted-foreground">
            {uiI18n.t("graphStageTimeline", { ns: "novelCharacterWorkspace", count: sortedStages.length })}
          </div>
          <ol className="relative space-y-2.5 pl-4 before:absolute before:bottom-2 before:left-1.5 before:top-2 before:w-px before:bg-border/70">
            {sortedStages.map((stage, index) => (
              <li key={stage.id ?? `${stage.stageLabel}-${index}`} className="relative rounded-xl bg-muted/25 p-3">
                <span className={cn(
                  "absolute -left-[13px] top-3.5 h-2 w-2 rounded-full",
                  stage.isCurrent ? "bg-sky-500 ring-2 ring-sky-500/25" : "bg-muted-foreground/45",
                )} />
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-xs font-semibold text-foreground">{stage.stageLabel}</span>
                  <div className="flex items-center gap-1.5">
                    {stage.chapterOrder ? (
                      <span className="rounded-full bg-background/80 px-2 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                        {uiI18n.t("graphChapterTag", { ns: "novelCharacterWorkspace", order: stage.chapterOrder })}
                      </span>
                    ) : null}
                    {stage.isCurrent ? (
                      <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                        {uiI18n.t("graphCurrentStageBadge", { ns: "novelCharacterWorkspace" })}
                      </span>
                    ) : null}
                  </div>
                </div>
                {stage.stageSummary ? (
                  <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-muted-foreground">{stage.stageSummary}</p>
                ) : null}
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

function DetailBlock({ title, value }: { title: string; value?: string | null }) {
  if (!value?.trim()) return null;
  return (
    <div className="rounded-xl bg-muted/25 px-3.5 py-2.5">
      <div className="text-[11px] font-medium text-muted-foreground">{title}</div>
      <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-foreground/90">{value}</p>
    </div>
  );
}

function MiniStat({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="rounded-xl bg-background/75 px-3 py-2">
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <div className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">{value}</div>
    </div>
  );
}
