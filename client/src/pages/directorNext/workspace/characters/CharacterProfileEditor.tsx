import {characterProfileLabels, characterProfileResourceLabel} from "./presentation";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, createUiMessageError } from "@/i18n";
import { useState, useEffect, useImperativeHandle, type Ref } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  applyDirectorCharacterProfileImpact, directorCharacterProfileKey, getDirectorCharacterProfile,
  previewDirectorCharacterProfileImpact,
} from "@/api/directorCharacterProfile";
import { characterForwardPreviewKey } from "@/api/characterForwardAdjustment";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  characterProfileFields, characterProfileSaveSchema, type CharacterProfileWorkspace,
} from "@ai-novel/shared/types/director/characterProfile";
import { type CharacterProfileImpactApplyResult, type CharacterProfileImpactPreview, type CharacterProfileImpactSuggestion } from "@ai-novel/shared/types/director/characterProfileImpact";
import { customIssueUiMessage } from "@ai-novel/shared/types/validation/index";
import { CharacterRenameDialog } from "./renaming";
import { ReviewDiscussion } from "../editing/discussion/ReviewDiscussion";
import { applyReviewSuggestions } from "../editing/discussion/draft";

interface Props {
  novelId: string;
  character: {id: string; name: string};
  onSaved: (result?: CharacterProfileImpactApplyResult) => void;
  ref: Ref<CharacterProfileEditorHandle>;
}

export interface CharacterProfileEditorHandle {
  requestExit: (exit: () => void) => void;
}

export function CharacterProfileEditor(props: Props) {
  useUiTranslation("characterRename");
  useUiTranslation("directorNext");
  const {novelId, character} = props;
  const query = useQuery({
    queryKey: directorCharacterProfileKey(novelId, character.id),
    queryFn: () => getDirectorCharacterProfile(novelId, character.id), retry: false, refetchInterval: 10000, refetchOnMount: "always",
  });
  if (query.data && query.isFetchedAfterMount) return <ProfileDraft {...props} workspace={query.data}/>;
  return <div className="min-w-0 flex-1 space-y-3 px-5 py-4">
    {query.isError ? <>
      <p role="alert" className="text-sm text-destructive">{query.error.message}</p>
      <Button variant="outline" onClick={() => void query.refetch()} disabled={query.isFetching}>{uiI18n.t("finalReviewReload", {ns: "directorNext"})}</Button>
    </> : <p role="status" className="text-sm text-muted-foreground">{uiI18n.t("profileLoadingCharacterProfile", {ns: "directorNext"})}</p>}
  </div>;
}

function ProfileDraft({novelId, character, onSaved, ref, workspace}: Props & {workspace: CharacterProfileWorkspace}) {
  useUiTranslation("characterRename");
  useUiTranslation("directorNext");
  const queries = useQueryClient();
  const [base, setBase] = useState(workspace.fields);
  const [rename, setRename] = useState<{name: string} | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>(base);
  const [message, setMessage] = useState("");
  const [impactPreview, setImpactPreview] = useState<CharacterProfileImpactPreview | null>(null);
  const [selectedSuggestionIds, setSelectedSuggestionIds] = useState<Set<string>>(new Set());
  const [discardAction, setDiscardAction] = useState<(() => void) | null>(null);
  const [narrowPane, setNarrowPane] = useState<"assistant" | "fields">("assistant");
  const edits = characterProfileFields.filter(field => draft[field].trim() !== base[field].trim());
  const hasUnsaved = edits.length > 0 || !!message.trim();
  const lockedNameEdit = edits.includes("name");
  async function refreshAfterRename() {
    const next = await getDirectorCharacterProfile(novelId, character.id);
    setDraft(previous => ({...next.fields, ...Object.fromEntries(characterProfileFields.filter(field => field !== "name" && previous[field] !== base[field]).map(field => [field, previous[field]]))}));
    setBase(next.fields);
    setImpactPreview(null);
    setSelectedSuggestionIds(new Set());
    queries.setQueryData(directorCharacterProfileKey(novelId, character.id), next);
    await Promise.all([["directorBookWorkspace", novelId], characterForwardPreviewKey(novelId, character.id),
      queryKeys.novels.characters(novelId), queryKeys.novels.characterDynamicsOverview(novelId),
      queryKeys.novels.characterRelations(novelId), queryKeys.novels.characterResources(novelId),
      ["director-workspace", "character-history", novelId, character.id], ["director-character-appearances", novelId],
    ].map(queryKey => queries.invalidateQueries({queryKey})));
  }
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => {event.preventDefault(); event.returnValue = "";};
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);
  const buildSaveInput = () => {
    const parsed = characterProfileSaveSchema.safeParse({
      changes: edits.map(field => ({field, before: base[field], after: draft[field]})),
    });
    if (!parsed.success) throw createUiMessageError(customIssueUiMessage(parsed.error.issues[0]));
    return parsed.data;
  };
  const impact = useMutation({
    mutationFn: () => previewDirectorCharacterProfileImpact(novelId, character.id, buildSaveInput()),
    onSuccess: preview => {
      setImpactPreview(preview);
      setSelectedSuggestionIds(new Set(preview.suggestions
        .filter(suggestion => suggestion.applyMode === "replace" || suggestion.resourceType === "prose")
        .map(suggestion => suggestion.candidateId)));
    },
  });
  const save = useMutation({
    mutationFn: () => {
      if (!impactPreview) throw createUiMessageError({key:"directorNext:profileCheckTheImpactOfTheProfileChangesFirst",fallback:"请先检查角色资料的影响范围。"});
      return applyDirectorCharacterProfileImpact(novelId, character.id, {
        ...buildSaveInput(),
        expectedCharacterUpdatedAt: impactPreview.character.updatedAt,
        suggestions: impactPreview.suggestions.filter(suggestion => selectedSuggestionIds.has(suggestion.candidateId)),
      });
    },
    onSuccess: async result => {
      await Promise.all([
        ["directorBookWorkspace", novelId], characterForwardPreviewKey(novelId, character.id),
        queryKeys.novels.characters(novelId), queryKeys.novels.characterDynamicsOverview(novelId),
        queryKeys.novels.characterRelations(novelId), queryKeys.novels.characterResources(novelId),
      ].map(queryKey => queries.invalidateQueries({queryKey})));
      onSaved(result);
    },
  });
  useImperativeHandle(ref, () => ({
    requestExit(exit) {
      if (save.isPending || impact.isPending || rename) return;
      if (hasUnsaved) setDiscardAction(() => exit);
      else exit();
    },
  }), [hasUnsaved, impact.isPending, save.isPending, rename]);
  const disabled = save.isPending || impact.isPending || !!discardAction || !!workspace.editBlockedReason;
  const impactCandidateSummary = impactPreview ? Object.entries(impactPreview.candidates.reduce<Record<string, number>>((counts, candidate) => {
    counts[candidate.resourceType] = (counts[candidate.resourceType] ?? 0) + 1;
    return counts;
  }, {})).map(([resourceType, count]) => uiI18n.t("profileMatches", {ns:"directorNext", type:characterProfileResourceLabel(resourceType),count})).join(uiI18n.t("profileListSeparator", {ns:"directorNext"})) : "";
  const setField = (field: string, value: string) => {
    setImpactPreview(null);
    setSelectedSuggestionIds(new Set());
    setDraft(previous => ({...previous, [field]: value}));
  };
  const toggleSuggestion = (suggestion: CharacterProfileImpactSuggestion) => {
    if (suggestion.applyMode === "review" && suggestion.resourceType !== "prose") return;
    setSelectedSuggestionIds(previous => {
      const next = new Set(previous);
      if (next.has(suggestion.candidateId)) next.delete(suggestion.candidateId);
      else next.add(suggestion.candidateId);
      return next;
    });
  };
  return <div className="flex min-h-0 flex-1 flex-col">
    {rename && <CharacterRenameDialog novelId={novelId} character={{id: character.id, name: base.name}} initialName={rename.name}
      onUpdated={refreshAfterRename} onClose={() => setRename(null)}/>}
    <div className="flex shrink-0 gap-1 border-b border-border/60 px-4 py-2 md:hidden" role="group" aria-label={uiI18n.t("profileCharacterEditingView", {ns: "directorNext"})}>
      <Button size="sm" variant={narrowPane === "assistant" ? "secondary" : "ghost"} aria-pressed={narrowPane === "assistant"} onClick={() => setNarrowPane("assistant")}>{uiI18n.t("profileAiSuggestions", {ns: "directorNext"})}</Button>
      <Button size="sm" variant={narrowPane === "fields" ? "secondary" : "ghost"} aria-pressed={narrowPane === "fields"} onClick={() => setNarrowPane("fields")}>
        {edits.length ? uiI18n.t("profileCharacterDetailsUnsavedFields", {ns: "directorNext", length: uiTextValue((edits.length), "template")}) : uiI18n.t("profileCharacterDetails", {ns: "directorNext"})}
      </Button>
    </div>
    {workspace.editBlockedReason && <p role="status" className="shrink-0 bg-muted/50 px-5 py-3 text-sm">{workspace.editBlockedReason}</p>}
    <div className="flex min-h-0 min-w-0 flex-1 md:grid md:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div className={cn("min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 md:block", narrowPane !== "fields" && "hidden")}>
        <div className="block space-y-1.5 text-sm font-medium">
          <label htmlFor="character-current-name">{uiI18n.t("name", {ns: "characterRename"})}</label>
          <span className="flex items-center gap-2">
            <Input id="character-current-name" value={base.name} readOnly aria-describedby="character-profile-name-help"/>
            <Button type="button" variant="outline" disabled={save.isPending || impact.isPending || !!discardAction} onClick={() => setRename({name: ""})}>{uiI18n.t("changeName", {ns: "characterRename"})}</Button>
          </span>
        </div>
        <p id="character-profile-name-help" className="text-xs leading-5 text-muted-foreground">{uiI18n.t("profileHelp", {ns: "characterRename"})}</p>
        {lockedNameEdit && <Button variant="outline" size="sm" disabled={disabled} onClick={() => setField("name", base.name)}>{uiI18n.t("profileRevertName", {ns: "directorNext"})}</Button>}
        {characterProfileFields.slice(1).map(field => <label key={field} className="block space-y-1.5 text-sm font-medium">
          <span>{characterProfileLabels[field]}</span>
          <textarea className="block w-full rounded-md border border-input bg-background px-3 py-2 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
            rows={3} maxLength={12000} value={draft[field]} disabled={disabled}
            onChange={event => setField(field, event.target.value)}/>
        </label>)}
      </div>
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 py-4 md:flex md:border-l md:border-border/60 [&>div]:flex-1", narrowPane !== "assistant" && "hidden")}>
        <ReviewDiscussion scope={{type: "character_profile"}} novelId={novelId} subject={{id: character.id, title: draft.name.trim() || base.name}}
          base={base} draft={draft} disabled={disabled} fieldLabels={characterProfileLabels}
          lockedField="name" onRenameSuggested={name => setRename({name})} message={message} onMessage={setMessage}
          onAccept={items => setDraft(previous => applyReviewSuggestions(previous, base, items))}/>
      </div>
    </div>
    {(impact.isError || save.isError) && <p role="alert" className="shrink-0 border-t border-border/60 px-5 py-2 text-sm text-destructive">{(impact.error ?? save.error)?.message}</p>}

    {impactPreview && !discardAction && <section className="max-h-72 shrink-0 space-y-3 overflow-y-auto border-t border-border/60 bg-muted/20 px-5 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{uiI18n.t("profileAffectedMaterial", {ns: "directorNext"})}</h3>
        <span className="text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="profileMatchesSuggestions" values={{length: (impactPreview.candidates.length), length2: (impactPreview.suggestions.length)}} /></span>
      </div>
      {impactCandidateSummary && <p className="text-xs leading-5 text-muted-foreground"><UiText namespace="directorNext" messageKey="profileMatchedMaterial" values={{impactCandidateSummary: (impactCandidateSummary)}} /></p>}
      {impactPreview.suggestions.length === 0 ? <p className="text-sm leading-6 text-muted-foreground">{uiI18n.t("profileNoRelatedMaterialNeedsUpdatingConfirmToSave", {ns: "directorNext"})}</p> : <div className="space-y-2">
        {impactPreview.suggestions.map(suggestion => <label key={suggestion.candidateId} className="flex gap-2 rounded-md bg-background px-3 py-2 text-sm">
          <input className="mt-1 accent-primary" type="checkbox" checked={selectedSuggestionIds.has(suggestion.candidateId)} disabled={(suggestion.applyMode === "review" && suggestion.resourceType !== "prose") || disabled} onChange={() => toggleSuggestion(suggestion)}/>
          <span className="min-w-0 space-y-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium"><span>{characterProfileResourceLabel(suggestion.resourceType)}</span><span className="text-muted-foreground">{suggestion.title}</span>{suggestion.resourceType === "prose" && suggestion.paragraphs?.length ? <span className="text-xs font-normal text-muted-foreground"><UiText namespace="directorNext" messageKey="profileLocatedParagraphs" values={{length: (suggestion.paragraphs.length)}} /></span> : null}{suggestion.applyMode === "review" ? <span className="text-xs font-normal text-muted-foreground">{uiI18n.t("profileOpenTheManuscriptToReview", {ns: "directorNext"})}</span> : null}</span>
            <span className="block text-xs leading-5 text-muted-foreground">{suggestion.reason}</span>
            {suggestion.applyMode === "replace" ? <>
              <span className="block whitespace-pre-wrap text-xs leading-5 text-muted-foreground"><span className="font-medium">{uiI18n.t("profileOriginal", {ns: "directorNext"})}</span>{suggestion.before}</span>
              {suggestion.after ? <span className="block whitespace-pre-wrap text-xs leading-5"><span className="text-muted-foreground">{uiI18n.t("profileSuggested", {ns: "directorNext"})}</span>{suggestion.after}</span> : null}
            </> : null}
          </span>
        </label>)}
      </div>}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs leading-5 text-muted-foreground">{uiI18n.t("profileOnlySelectedMaterialSuggestionsWillBeAppliedAfter", {ns: "directorNext"})}</p>
        <Button size="sm" variant="ghost" onClick={() => {setImpactPreview(null); setSelectedSuggestionIds(new Set());}} disabled={disabled}>{uiI18n.t("profileCheckAgain", {ns: "directorNext"})}</Button>
      </div>
    </section>}
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/60 px-5 py-3">
      {discardAction ? <>
        <p role="alert" className="mr-auto text-sm text-muted-foreground">{uiI18n.t("profileLeavingDiscardsUnsavedChanges", {ns: "directorNext"})}</p>
        <Button variant="ghost" onClick={() => setDiscardAction(null)}>{uiI18n.t("continueEditingButton", {ns: "directorNext"})}</Button>
        <Button variant="outline" onClick={discardAction}>{uiI18n.t("profileDiscardChanges", {ns: "directorNext"})}</Button>
      </> : <>
        {edits.length > 0 && <p role="status" className="mr-auto text-xs text-muted-foreground"><UiText namespace="directorNext" messageKey="profileUnsavedChanges" values={{length: (edits.length)}} /></p>}
        <Button onClick={() => (impactPreview ? save.mutate() : impact.mutate())} disabled={disabled || edits.length === 0 || lockedNameEdit}>
          {impact.isPending ? uiI18n.t("profileCheckingImpact", {ns: "directorNext"}) : save.isPending ? uiI18n.t("saving", {ns: "directorNext"}) : impactPreview ? uiI18n.t("profileConfirmSaveAndApplySelectedSuggestions", {ns: "directorNext"}) : uiI18n.t("profileCheckAffectedMaterial", {ns: "directorNext"})}
        </Button>
      </>}
    </div>
  </div>;
}
