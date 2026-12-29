import {assetFieldLabel} from "./presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import {VolumeSummaryText} from "./reading/VolumeSummaryEmphasis";
import type { Selection, WorkspaceBook } from "./model";
import type { StudioTabKey } from "./studio/studioLocalCache";
import {BookOverviewDetail,WorldDetail,StoryDetail,CharacterDetail,CastOverview,PlanningOverview} from "./assets";
import {CharacterAppearances} from "./characters/CharacterAppearances";
import {SavedFields} from "./assets/sections";
import {WorkspaceSurface} from "./WorkspaceSurface";

export function AssetDetail({ book, selected, onCharacter, onTalkToCharacter, onEditCharacter, onSelect, onSelectStudioTab, onHandoffToBookEdit, preview=false }: {
  book: WorkspaceBook; selected: Selection; onCharacter: (id: string) => void; onTalkToCharacter?: (id: string) => void; onEditCharacter?: (id: string) => void;
  onSelect?: (selection:Selection)=>void; onSelectStudioTab?: (tab: StudioTabKey) => void; onHandoffToBookEdit?: (prompt: string) => void; preview?:boolean;
}) {
  useUiTranslation("directorNext");
  const { materials } = book;
  const character = selected.kind === "character" ? materials.characters.find(row => row.id === selected.id) : null;
  const volume = selected.kind === "volume" ? materials.volumes.find(row => row.id === selected.id) : null;
  return <WorkspaceSurface mode="fluid" className="pb-10">
    <h2 className="mb-3 break-words text-2xl font-bold">{character?.name ?? volume?.title ?? (selected.kind === "book_overview" ? uiI18n.t("bookOverview.title", {ns: "directorNext"}) : selected.kind === "world" ? materials.world?.name ?? uiI18n.t("storyWorldSetting", {ns: "directorNext"}) : selected.kind === "characters" ? uiI18n.t("characterCast", {ns: "directorNext"}) : selected.kind === "volumes" ? uiI18n.t("volumeChapterPlan", {ns: "directorNext"}) : uiI18n.t("storyPlan", {ns: "directorNext"}))}</h2>
    {selected.kind === "book_overview" ? <BookOverviewDetail book={book} preview={preview} onSelect={onSelect} onSelectStudioTab={onSelectStudioTab} onHandoffToBookEdit={preview ? undefined : onHandoffToBookEdit}/> : null}
    {selected.kind === "story" ? <StoryDetail materials={materials}/> : null}
    {selected.kind === "world" ? <WorldDetail world={materials.world} onSelect={onSelect}/> : null}
    {selected.kind === "characters" ? <CastOverview book={book} onSelect={onSelect}/> : null}
    {selected.kind === "volumes" ? <PlanningOverview book={book} onSelect={onSelect}/> : null}
    {character ? <CharacterDetail character={character} onCharacter={onCharacter} onTalkToCharacter={preview ? undefined : onTalkToCharacter} onEditCharacter={preview ? undefined : onEditCharacter}
      onResources={onSelect ? id=>onSelect({kind:"character_resources",id}) : undefined} canAdjust={!preview}/> : null}
    {character && onSelect ? <CharacterAppearances novelId={book.novel.id} characterId={character.id} boundary="latest" preview={preview} planning={book.planning} notices={book.characterForwardPlanNotices} onSelect={onSelect}/> : null}
    {volume ? <SavedFields labelFor={assetFieldLabel} lead fields={[["discussionVolumeSummary",volume.summary,<VolumeSummaryText id={volume.id} text={volume.summary}/>],["volumeHighlights",volume.mainPromise],["plannedChapterCount",String(volume.chapterCount)]]}/> : null}
  </WorkspaceSurface>;
}
