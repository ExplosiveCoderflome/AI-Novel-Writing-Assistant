import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Sparkles } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { getCharacterTimeline } from "@/api/novel";
import { getCharacterDynamicsOverview } from "@/api/novelCharacterDynamics";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { visibleCharacterHistory } from "./model";
import type { WorkspaceBook, WorkspaceCharacter } from "./model";
import { previewCharacterHistory } from "./previewBook";
import {CharacterAppearances} from "./characters/CharacterAppearances";
import { characterForwardPreviewKey, getCharacterForwardPreview } from "@/api/characterForwardAdjustment";
import type { CharacterForwardPreview } from "@ai-novel/shared/types/characterForwardAdjustment";
import type { CharacterProfileImpactApplyResult, CharacterProfileImpactSuggestion } from "@ai-novel/shared/types/director/characterProfileImpact";
import { CharacterProfileEditor, type CharacterProfileEditorHandle } from "./characters/CharacterProfileEditor";

export function CharacterDrawer({ book, character, readingOrder, preview, onClose, onChapter, onPlan, onResources, onAdjust, editingProfile, onProfileEditingChange, onOpenProseReview }: {
  book: WorkspaceBook; character: WorkspaceCharacter; readingOrder: number | null; preview: boolean;
  onClose: () => void; onChapter: (id: string) => void; onPlan: (id: string) => void;
  onResources?: (id:string) => void;
  onAdjust?: (preview: CharacterForwardPreview) => void;
  editingProfile: boolean;
  onProfileEditingChange: (editing: boolean) => void;
  onOpenProseReview?: (suggestions: CharacterProfileImpactSuggestion[]) => void;
}) {
  useUiTranslation("directorNext");
  const [latest, setLatest] = useState(false);
  const profileEditor = useRef<CharacterProfileEditorHandle>(null);
  const profileButton = useRef<HTMLButtonElement>(null);
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (editingProfile) backButton.current?.focus();
  }, [editingProfile]);
  const historyQuery = useQuery({
    queryKey: ["director-workspace", "character-history", book.novel.id, character.id],
    queryFn: () => getCharacterTimeline(book.novel.id, character.id), enabled: !preview, retry: false, refetchInterval: 10000,
  });
  // The existing overview contains mutable latest fields even when chapterOrder is supplied.
  // Request/display it only after the reader explicitly chooses latest state.
  const latestQuery = useQuery({
    queryKey: queryKeys.novels.characterDynamicsOverview(book.novel.id),
    queryFn: () => getCharacterDynamicsOverview(book.novel.id), enabled: !preview && latest, retry: false, refetchInterval: 10000,
  });
  const history = visibleCharacterHistory(preview ? previewCharacterHistory[character.id] ?? [] : historyQuery.data?.data ?? [], latest ? "latest" : readingOrder);
  const latestCharacter = latestQuery.data?.data?.characters.find(row => row.characterId === character.id);
  const currentGoal = preview ? character.currentGoal : latestCharacter?.currentGoal;
  const currentState = preview ? (character.id === "lin" ? "接纳沈知入城，开始调查旧城印记。" : null) : latestCharacter?.currentState;
  const adjustmentQuery = useQuery({
    queryKey: characterForwardPreviewKey(book.novel.id, character.id),
    queryFn: () => getCharacterForwardPreview(book.novel.id, character.id),
    enabled: !preview && !!onAdjust, retry: false, refetchInterval: 10000,
  });
  const adjustment = adjustmentQuery.data;
  function requestExit(exit: () => void) {
    if (editingProfile && profileEditor.current) profileEditor.current.requestExit(exit);
    else exit();
  }
  function returnToProfile() {
    onProfileEditingChange(false);
    requestAnimationFrame(() => profileButton.current?.focus());
  }
  function handleProfileSaved(result?: CharacterProfileImpactApplyResult) {
    returnToProfile();
    if (result?.proseSuggestions.length) {
      onOpenProseReview?.(result.proseSuggestions);
    }
  }
  function leaveDrawer(navigate?: () => void) {
    requestExit(() => {
      if (editingProfile) onProfileEditingChange(false);
      navigate?.();
      onClose();
    });
  }
  return <Dialog open onOpenChange={open => { if (!open) leaveDrawer(); }}>
    <AppDialogContent
      title={editingProfile ? uiI18n.t("profileEditCharacterProfile", {ns: "directorNext", name: uiTextValue((character.name), "template")}) : character.name}
      description={editingProfile ? uiI18n.t("profileCompareTheSuggestionsAndChooseWhichToAccept", {ns: "directorNext"}) : uiI18n.t("viewCharacterChangesSources", {ns: "directorNext"})}
      className={cn("left-auto right-0 top-0 h-dvh max-h-dvh w-full max-w-none translate-x-0 translate-y-0 rounded-none motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-out",
        editingProfile ? "md:w-[min(64rem,calc(100vw_-_2rem))] xl:w-[min(80rem,calc(100vw_-_2rem))]" : "sm:w-[420px]")}
      bodyClassName="flex flex-col overflow-hidden p-0">
      {editingProfile && <div className="shrink-0 border-b border-border/60 px-4 py-2">
        <Button ref={backButton} size="sm" variant="ghost" onClick={() => requestExit(returnToProfile)}>
          <ArrowLeft className="size-4" aria-hidden="true"/>{uiI18n.t("profileBackToCharacterProfile", {ns: "directorNext"})}</Button>
      </div>}
      <div className="flex min-h-0 min-w-0 flex-1">
      {editingProfile && <CharacterProfileEditor ref={profileEditor} novelId={book.novel.id} character={character} onSaved={handleProfileSaved}/>}
      <section aria-label={uiI18n.t("profileCharacterProfile", {ns: "directorNext"})} className={cn("min-w-0 overflow-y-auto overscroll-contain px-6 py-4",
        editingProfile ? "hidden w-80 shrink-0 border-l border-border/60 xl:block" : "flex-1")}>
      {editingProfile && <h3 className="mb-4 text-sm font-semibold">{uiI18n.t("profileCharacterProfile", {ns: "directorNext"})}</h3>}
      {!preview && !editingProfile && <div className="mb-4 border-b border-border/60 pb-4">
        <Button ref={profileButton} size="sm" onClick={() => onProfileEditingChange(true)}><Sparkles aria-hidden="true" className="size-4"/>{uiI18n.t("profileEditCharacterProfileWithAi", {ns: "directorNext"})}</Button>
      </div>}
      <div className="flex gap-2" role="group" aria-label={uiI18n.t("characterRecordScope", {ns: "directorNext"})}>
        <Button size="sm" variant={!latest ? "default" : "ghost"} onClick={() => setLatest(false)}>{uiI18n.t("upToThisChapter", {ns: "directorNext"})}</Button>
        <Button size="sm" variant={latest ? "default" : "ghost"} onClick={() => setLatest(true)}>{uiI18n.t("latestState", {ns: "directorNext"})}</Button>
      </div>
      <p className="mt-3 text-xs leading-6 text-muted-foreground">{latest ? uiI18n.t("includesAllSavedRecords", {ns: "directorNext"}) : readingOrder === null ? uiI18n.t("selectReadingChapterFirst", {ns: "directorNext"}) : uiI18n.t("changesUpToChapter", {ns: "directorNext", readingOrder: uiTextValue((readingOrder), "template")})}</p>
      {!editingProfile && onResources ? <Button size="sm" variant="ghost" className="mt-3" onClick={()=>onResources(character.id)}>{uiI18n.t("viewInventoryResources", {ns: "directorNext"})}</Button> : null}
      {!editingProfile && !preview && onAdjust ? <div className="mt-3 space-y-2">
        <Button size="sm" variant="outline" disabled={!adjustment || !!adjustment.blockedReason || adjustmentQuery.isError}
          onClick={() => { if (adjustment) onAdjust(adjustment); }}>{uiI18n.t("profileAdjustForFutureChapters", {ns: "directorNext"})}</Button>
        {adjustmentQuery.isError ? <p role="alert" className="text-xs text-destructive">
          {adjustmentQuery.error.message}<Button size="sm" variant="ghost" onClick={() => void adjustmentQuery.refetch()}>{uiI18n.t("profileRetry", {ns: "directorNext"})}</Button>
        </p> : adjustment?.blockedReason ? <p className="text-xs text-muted-foreground">{adjustment.blockedReason}</p> : null}
      </div> : null}
      {latest ? <section className="mt-6 space-y-3 rounded-md bg-muted/40 p-4">
        <h3 className="text-sm font-medium">{uiI18n.t("latestSavedState", {ns: "directorNext"})}</h3>
        {!preview && latestQuery.isError ? <p role="alert" className="text-sm text-destructive">{uiI18n.t("latestStateLoadFailed", {ns: "directorNext"})}<Button size="sm" variant="ghost" onClick={() => void latestQuery.refetch()}>{uiI18n.t("reloadUsage", {ns: "directorNext"})}</Button></p>
          : latestQuery.isLoading && !preview ? <p className="text-sm text-muted-foreground">{uiI18n.t("loadingLatestState", {ns: "directorNext"})}</p>
            : <><p className="whitespace-pre-wrap text-sm leading-7">{currentState || uiI18n.t("noStateDescription", {ns: "directorNext"})}</p><p className="whitespace-pre-wrap text-sm leading-7"><span className="text-muted-foreground">{uiI18n.t("actionGoalLabel", {ns: "directorNext"})}</span>{currentGoal || uiI18n.t("noActionGoal", {ns: "directorNext"})}</p><p className="text-xs text-muted-foreground">{uiI18n.t("noPerChapterSnapshots", {ns: "directorNext"})}</p></>}
      </section> : null}
      <CharacterAppearances novelId={book.novel.id} characterId={character.id} preview={preview} boundary={latest ? "latest" : readingOrder} planning={book.planning} notices={book.characterForwardPlanNotices}
        onSelect={target => leaveDrawer(() => (target.kind === "chapter" ? onChapter : onPlan)(target.id))}/>
      <section className="mt-7"><h3 className="text-sm font-semibold">{uiI18n.t("otherChangeRecords", {ns: "directorNext"})}</h3>
        {!preview && historyQuery.isError ? <p role="alert" className="mt-4 text-sm text-destructive">{uiI18n.t("changeRecordsLoadFailed", {ns: "directorNext"})}<Button size="sm" variant="ghost" onClick={() => void historyQuery.refetch()}>{uiI18n.t("reloadUsage", {ns: "directorNext"})}</Button></p>
          : !preview && historyQuery.isLoading ? <p className="mt-4 text-sm text-muted-foreground">{uiI18n.t("loadingChangeRecords", {ns: "directorNext"})}</p>
            : history.length === 0 ? <p className="mt-4 text-sm leading-7 text-muted-foreground">{readingOrder === null && !latest ? uiI18n.t("noReadingChapterSelected", {ns: "directorNext"}) : uiI18n.t("noSourcedChangesInScope", {ns: "directorNext"})}</p>
              : <ol className="mt-3 divide-y divide-border/50">{history.map(event => {
                const source = book.chapters.find(chapter => event.chapterId ? chapter.id === event.chapterId : chapter.order === event.chapterOrder);
                return <li key={event.id} className="space-y-2 py-4"><h4 className="text-sm font-medium">{event.title}</h4><p className="whitespace-pre-wrap text-sm leading-7 text-foreground/80">{event.content}</p>
                  {source ? <Button size="sm" variant="ghost" className="-ml-3 text-xs text-primary" onClick={() => leaveDrawer(() => onChapter(source.id))}><UiText namespace="directorNext" messageKey="sourceChapterTitle" values={{order: (source.order), title: (source.title)}} /></Button>
                    : <p className="text-xs text-muted-foreground">{typeof event.chapterOrder === "number" ? uiI18n.t("sourceChapterNotInToc", {ns: "directorNext", chapterOrder: uiTextValue((event.chapterOrder), "template")}) : uiI18n.t("chapterSourceUnmarked", {ns: "directorNext"})}</p>}
                </li>;
              })}</ol>}
      </section>
      <details className="mt-6 border-t border-border/50 pt-5"><summary className="cursor-pointer text-sm font-medium">{uiI18n.t("characterProfileBookData", {ns: "directorNext"})}</summary><dl className="mt-4 space-y-4 text-sm leading-7">
        <div><dt className="text-muted-foreground">{uiI18n.t("roleLabel", {ns: "directorNext"})}</dt><dd>{character.role}</dd></div><div><dt className="text-muted-foreground">{uiI18n.t("personalityLabel", {ns: "directorNext"})}</dt><dd>{character.personality || uiI18n.t("notYetFilled", {ns: "directorNext"})}</dd></div><div><dt className="text-muted-foreground">{uiI18n.t("storyFunctionLabel", {ns: "directorNext"})}</dt><dd>{character.storyFunction || uiI18n.t("notYetFilled", {ns: "directorNext"})}</dd></div>
      </dl></details>
      </section>
      </div>
    </AppDialogContent>
  </Dialog>;
}
