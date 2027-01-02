import { useId, useState } from "react";
import { Check, Sparkles, Undo2, X } from "lucide-react";
import type {
  AuthorPreferenceCandidate,
  ConfirmedAuthorPreferenceRule,
} from "@ai-novel/shared/types/novel/authorPersonalization";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import type { ConfirmPreferenceScopeSelection } from "@/lib/authorPreferences/editObservationQueue";

const SELECTABLE_SCOPES = ["once", "scene", "character", "book", "author_long_term"] as const;
const FIELD_CLASS = "h-7 rounded-md border border-input bg-background px-2 text-xs text-foreground";

export interface PreferenceScopeTargets {
  characters: ReadonlyArray<{ id: string; name: string }>;
  sceneTags: ReadonlyArray<string>;
}

export interface AuthorPreferenceCandidateBannerProps {
  candidates: ReadonlyArray<AuthorPreferenceCandidate>;
  recentlyConfirmed?: ReadonlyArray<ConfirmedAuthorPreferenceRule>;
  targets?: PreferenceScopeTargets;
  isConfirming?: boolean;
  isRevoking?: boolean;
  onConfirm: (candidate: AuthorPreferenceCandidate, selection: ConfirmPreferenceScopeSelection) => void;
  onDismiss: (candidate: AuthorPreferenceCandidate) => void;
  onRevoke?: (ruleId: string) => void;
  onDismissConfirmed?: (ruleId: string) => void;
}

function PreferenceCandidateItem({
  candidate,
  targets,
  isConfirming,
  onConfirm,
  onDismiss,
}: {
  candidate: AuthorPreferenceCandidate;
  targets?: PreferenceScopeTargets;
  isConfirming: boolean;
  onConfirm: AuthorPreferenceCandidateBannerProps["onConfirm"];
  onDismiss: AuthorPreferenceCandidateBannerProps["onDismiss"];
}) {
  const { t } = useTranslation(["chapterEditor", "directorNext"]);
  const sceneListId = useId();
  const [scope, setScope] = useState<ConfirmPreferenceScopeSelection["scope"]>(candidate.recommendedScope);
  const [sceneTag, setSceneTag] = useState("");
  const [characterId, setCharacterId] = useState("");
  const characters = targets?.characters ?? [];
  const missingTarget = (scope === "scene" && !sceneTag.trim()) || (scope === "character" && !characterId);

  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
            <span className="font-medium text-foreground">
              {t("preferenceProposal.heading")}
            </span>
            <span className="rounded bg-background/80 px-1.5 py-0.5 text-[11px] text-muted-foreground">
              {t(`readerStudio.preferences.dimensions.${candidate.dimension}`, { ns: "directorNext" })}
            </span>
            <span className="font-medium text-foreground">{candidate.title}</span>
          </div>
          <p className="leading-5 text-muted-foreground">{candidate.ruleStatement}</p>
          {candidate.possibleExceptionHint ? (
            <p className="text-[11px] leading-4 text-muted-foreground">
              {t("preferenceProposal.exceptionHint", { hint: candidate.possibleExceptionHint })}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            className="h-7 gap-1 px-2.5 text-xs"
            disabled={isConfirming || missingTarget}
            onClick={() => onConfirm(candidate, {
              scope,
              ...(scope === "scene" ? { sceneTag: sceneTag.trim() } : {}),
              ...(scope === "character" ? { characterId } : {}),
            })}
          >
            <Check aria-hidden="true" className="size-3.5" />
            <span>{t("preferenceProposal.confirmAction")}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground"
            disabled={isConfirming}
            onClick={() => onDismiss(candidate)}
          >
            {t("preferenceProposal.ignoreAction")}
          </Button>
        </div>
      </div>

      {candidate.supportingExamples.length > 0 ? (
        <ul aria-label={t("preferenceProposal.examplesLabel")} className="max-h-28 space-y-1 overflow-y-auto">
          {candidate.supportingExamples.map((example, index) => (
            <li key={index} className="grid gap-x-3 text-[11px] leading-4 sm:grid-cols-[4rem_minmax(0,1fr)_minmax(0,1fr)]">
              <span className="text-muted-foreground">
                {t("preferenceProposal.exampleChapter", { order: example.chapterOrder })}
              </span>
              <span className="text-muted-foreground">
                {t("preferenceProposal.beforeExample", { text: example.beforeText })}
              </span>
              <span className="text-foreground">
                {t("preferenceProposal.afterExample", { text: example.afterText })}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
        <label className="flex items-center gap-1.5">
          <span>{t("preferenceProposal.scopeLabel")}</span>
          <select
            value={scope}
            onChange={(event) => setScope(event.target.value as ConfirmPreferenceScopeSelection["scope"])}
            className={FIELD_CLASS}
          >
            {SELECTABLE_SCOPES.map((option) => (
              <option key={option} value={option}>
                {t(`preferenceProposal.scopes.${option}`)}
              </option>
            ))}
          </select>
        </label>
        {scope === "scene" ? (
          <>
            <input
              type="text"
              value={sceneTag}
              list={sceneListId}
              aria-label={t("preferenceProposal.sceneTagLabel")}
              placeholder={t("preferenceProposal.sceneTagPlaceholder")}
              onChange={(event) => setSceneTag(event.target.value)}
              className={`${FIELD_CLASS} min-w-52`}
            />
            <datalist id={sceneListId}>
              {(targets?.sceneTags ?? []).map((tag) => <option key={tag} value={tag} />)}
            </datalist>
            <span className="text-[11px]">{t("preferenceProposal.sceneTagHint")}</span>
          </>
        ) : null}
        {scope === "character" ? (
          <>
            <select
              value={characterId}
              aria-label={t("preferenceProposal.characterLabel")}
              onChange={(event) => setCharacterId(event.target.value)}
              className={FIELD_CLASS}
            >
              <option value="">{t("preferenceProposal.characterPlaceholder")}</option>
              {characters.map((character) => (
                <option key={character.id} value={character.id}>{character.name}</option>
              ))}
            </select>
            {characters.length === 0 ? (
              <span className="text-[11px]">{t("preferenceProposal.characterEmpty")}</span>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

export function AuthorPreferenceCandidateBanner({
  candidates,
  recentlyConfirmed = [],
  targets,
  isConfirming = false,
  isRevoking = false,
  onConfirm,
  onDismiss,
  onRevoke,
  onDismissConfirmed,
}: AuthorPreferenceCandidateBannerProps) {
  const { t } = useTranslation(["chapterEditor", "directorNext"]);

  if (candidates.length === 0 && recentlyConfirmed.length === 0) {
    return null;
  }

  return (
    <div
      role="status"
      data-testid="author-preference-candidate-banner"
      className="shrink-0 space-y-2 border-b border-primary/20 bg-muted/35 px-4 py-2.5 text-xs"
    >
      {candidates.map((candidate) => (
        <PreferenceCandidateItem
          key={`${candidate.dimension}:${candidate.title}:${candidate.ruleStatement}`}
          candidate={candidate}
          targets={targets}
          isConfirming={isConfirming}
          onConfirm={onConfirm}
          onDismiss={onDismiss}
        />
      ))}

      {recentlyConfirmed.map((rule) => (
        <div
          key={rule.id}
          className="flex flex-wrap items-center justify-between gap-2 text-muted-foreground"
        >
          <p className="min-w-0 flex-1 leading-5">
            {rule.scope === "scene"
              ? t("preferenceProposal.enabledSceneSummary", { title: rule.title, target: rule.sceneTag ?? "" })
              : rule.scope === "character"
                ? t("preferenceProposal.enabledCharacterSummary", {
                  title: rule.title,
                  target: targets?.characters.find((item) => item.id === rule.characterId)?.name ?? "",
                })
                : rule.scope === "author_long_term"
                  ? t("preferenceProposal.enabledPersonalSummary", { title: rule.title })
                  : t("preferenceProposal.enabledSummary", { title: rule.title })}
          </p>
          <div className="flex shrink-0 items-center gap-1">
            {onRevoke ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="h-7 gap-1 px-2 text-xs text-foreground"
                disabled={isRevoking}
                onClick={() => onRevoke(rule.id)}
              >
                <Undo2 aria-hidden="true" className="size-3.5" />
                <span>{t("preferenceProposal.revokeAction")}</span>
              </Button>
            ) : null}
            {onDismissConfirmed ? (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-7 w-7 text-muted-foreground"
                aria-label={t("preferenceProposal.closeNotice")}
                onClick={() => onDismissConfirmed(rule.id)}
              >
                <X aria-hidden="true" className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  );
}
