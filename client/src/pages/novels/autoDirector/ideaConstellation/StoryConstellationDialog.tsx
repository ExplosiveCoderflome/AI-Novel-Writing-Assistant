import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, presentUiFeedback, type UiFeedback } from "@/i18n";
import { useEffect, useRef, useState } from "react";
import type {
  DirectorIdeaConstellationOption, DirectorIdeaConstellationSelection,
} from "@ai-novel/shared/types/novelDirector";
import { ArrowRight, Bookmark, Check, ChevronDown, Loader2, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppDialogContent, Dialog } from "@/components/ui/dialog";
import {
  selectRotatingFoundationOptions, toggleIdeaConstellationSelection, toIdeaConstellationSelection,
  type FoundationConstellationOption,
} from "./ideaConstellationState";
import {ideaConstellationCategoryLabels as IDEA_CONSTELLATION_CATEGORY_LABELS} from "@/lib/directorPresentation";
import StoryStarChart from "./StoryStarChart";
import "./storyAtlas.css";

interface StoryConstellationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  options: DirectorIdeaConstellationOption[];
  genreOptions: FoundationConstellationOption[];
  storyModeOptions: FoundationConstellationOption[];
  selectedGenreId: string;
  selectedStoryModeId: string;
  isUpdatingFoundation: boolean;
  isGenerating: boolean;
  isComposing: boolean;
  onGenerate: () => void;
  onSelectGenre: (genreId: string) => Promise<boolean>;
  onSelectStoryMode: (storyModeId: string) => Promise<boolean>;
  onCompose: (selected: DirectorIdeaConstellationSelection[]) => Promise<string>;
  onUseIdea: (idea: string) => void;
}

function DirectionField({ label, choices, value, disabled, onChange }: {
  label: string; choices: FoundationConstellationOption[]; value: string; disabled: boolean;
  onChange: (id: string) => Promise<boolean>;
}) {
  useUiTranslation("novelSetup");
  const choice = choices.find((item) => item.id === value);
  return (
    <label className="atlas-direction">
      <span>{label}</span>
      <span className="atlas-select">
        <select value={value} disabled={disabled || !choices.length} title={choice?.hint}
          onChange={(event) => void onChange(event.target.value)}>
          <option value="">{uiI18n.t("openingLetAiChoose", {ns: "novelSetup"})}</option>
          {choices.map((item) => <option key={item.id} value={item.id} title={item.hint}>{item.label}</option>)}
        </select>
        <ChevronDown size={15} aria-hidden="true" />
      </span>
    </label>
  );
}

export default function StoryConstellationDialog({
  open, onOpenChange, options, genreOptions, storyModeOptions, selectedGenreId, selectedStoryModeId,
  isUpdatingFoundation, isGenerating, isComposing, onGenerate, onSelectGenre, onSelectStoryMode, onCompose, onUseIdea,
}: StoryConstellationDialogProps) {
  useUiTranslation("novelSetup");
  const [selected, setSelected] = useState<DirectorIdeaConstellationSelection[]>([]);
  const [inspectedId, setInspectedId] = useState("");
  const [foundationPage, setFoundationPage] = useState(0);
  const [menu, setMenu] = useState<"directions" | "saved" | null>(null);
  const [compositionConflict, setCompositionConflict] = useState<UiFeedback>("");
  const titleRef = useRef<HTMLHeadingElement>(null);
  const preferencesRef = useRef<HTMLButtonElement>(null);
  const savedRef = useRef<HTMLButtonElement>(null);
  const busy = isGenerating || isComposing || isUpdatingFoundation;
  const visible = options.find((item) => item.id === inspectedId)
    ?? options.find((item) => item.relevance === "high") ?? options[0];
  const savedInCategory = selected.find((item) => item.category === visible?.category);
  const isSaved = Boolean(visible && savedInCategory?.id === visible.id);

  useEffect(() => {
    setSelected([]);
    setInspectedId("");
    setMenu(null);
  }, [options]);

  useEffect(() => { setCompositionConflict(""); }, [selected, selectedGenreId, selectedStoryModeId]);

  function closeDialog(next: boolean) {
    if (isComposing && !next) return;
    setMenu(null);
    onOpenChange(next);
  }

  async function compose() {
    if (!visible || busy) return;
    setCompositionConflict("");
    const inspirations = selected.length ? selected : [toIdeaConstellationSelection(visible)];
    try {
      const idea = (await onCompose(inspirations)).trim();
      if (idea) {
        onUseIdea(idea);
        setMenu(null);
        onOpenChange(false);
      }
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 422) {
        setCompositionConflict(error);
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={closeDialog}>
      <AppDialogContent title={uiI18n.t("storyConstellation", {ns: "novelSetup"})} description={uiI18n.t("openingOpenAStarToExploreItsInspiration", {ns: "novelSetup"})}
        className="story-atlas" headerClassName="sr-only" bodyClassName="atlas-body"
        onOpenAutoFocus={(event) => { event.preventDefault(); titleRef.current?.focus(); }}
        onEscapeKeyDown={(event) => {
          if (menu) {
            event.preventDefault();
            (menu === "directions" ? preferencesRef : savedRef).current?.focus();
            setMenu(null);
          }
        }}>
        <div className="sky-workspace">
          <header className="sky-top">
            <div><h2 ref={titleRef} tabIndex={-1}>{uiI18n.t("storyConstellation", {ns: "novelSetup"})}</h2><p>{uiI18n.t("openingEachStarHoldsAnIdeaOpenOne", {ns: "novelSetup"})}</p></div>
            <div className="sky-tools">
              <div className="sky-menu-wrap" onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) setMenu((value) => value === "directions" ? null : value);
              }}>
                <button className="sky-tool" type="button" ref={preferencesRef} aria-expanded={menu === "directions"}
                  onClick={() => setMenu(menu === "directions" ? null : "directions")}>
                  <SlidersHorizontal size={15} />{uiI18n.t("openingWritingPreferences", {ns: "novelSetup"})}</button>
                {menu === "directions" && <div className="sky-menu sky-directions">
                  <DirectionField label={uiI18n.t("openingStoryGenre", {ns: "novelSetup"})} choices={selectRotatingFoundationOptions(genreOptions, foundationPage, selectedGenreId, 8)}
                    value={selectedGenreId} disabled={busy} onChange={onSelectGenre} />
                  <DirectionField label={uiI18n.t("openingStoryProgression", {ns: "novelSetup"})} choices={selectRotatingFoundationOptions(storyModeOptions, foundationPage, selectedStoryModeId, 8)}
                    value={selectedStoryModeId} disabled={busy} onChange={onSelectStoryMode} />
                </div>}
              </div>
              <button className="sky-tool" type="button" disabled={busy} onClick={() => { setFoundationPage((page) => page + 1); onGenerate(); }}>
                {isGenerating ? <Loader2 size={15} className="motion-safe:animate-spin" /> : <RotateCcw size={15} />}{uiI18n.t("tryAnotherSet", {ns: "novelSetup"})}</button>
            </div>
          </header>

          {!isGenerating && visible ? (
            <StoryStarChart options={options} inspectedId={visible.id} selected={selected} disabled={isComposing}
              onInspect={(id) => { setInspectedId(id); setMenu(null); if (!selected.length) setCompositionConflict(""); }} />
          ) : (
            <div className="sky-message" role="status">
              {isGenerating && <Loader2 className="motion-safe:animate-spin" size={22} />}
              <h3>{isGenerating ? uiI18n.t("openingFindingInspiration", {ns: "novelSetup"}) : uiI18n.t("openingNoInspirationHereYet", {ns: "novelSetup"})}</h3>
              <p>{isGenerating ? uiI18n.t("openingAiWillUseYourIdeasAndWriting", {ns: "novelSetup"}) : uiI18n.t("openingTryAgainWithTheseWritingPreferences", {ns: "novelSetup"})}</p>
              {!isGenerating && <button className="sky-tool" onClick={onGenerate}>{uiI18n.t("regenerate", {ns: "novelSetup"})}</button>}
            </div>
          )}

          {!isGenerating && visible && (
            <section className="sky-inspector" aria-label={uiI18n.t("openingInspirationBeingExplored", {ns: "novelSetup"})}>
              <div className="sky-inspiration" aria-live="polite" aria-atomic="true">
                <span className="sky-category">{IDEA_CONSTELLATION_CATEGORY_LABELS[visible.category]}</span>
                <h3>{visible.label}</h3><p>{visible.hint}</p>
                {compositionConflict && <p className="sky-conflict" role="alert">{presentUiFeedback(compositionConflict)}</p>}
              </div>
              <button className="sky-bookmark" type="button" disabled={busy} aria-pressed={isSaved}
                onClick={() => setSelected((previous) => toggleIdeaConstellationSelection(previous, visible))}>
                {isSaved ? <Check size={16} /> : <Bookmark size={16} />}
                {isSaved ? uiI18n.t("openingUnsaveStar", {ns: "novelSetup"}) : savedInCategory ? uiI18n.t("openingReplaceSelected", {ns: "novelSetup", value1: uiTextValue((IDEA_CONSTELLATION_CATEGORY_LABELS[visible.category]), "template")}) : uiI18n.t("openingSaveThisStar", {ns: "novelSetup"})}
              </button>
            </section>
          )}
          <footer className="sky-bottom">
            <div className="sky-menu-wrap" onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setMenu((value) => value === "saved" ? null : value);
            }}>
              <button className="sky-tool sky-saved" ref={savedRef} type="button" disabled={!selected.length}
                aria-expanded={menu === "saved"} onClick={() => setMenu(menu === "saved" ? null : "saved")}>
                <Bookmark size={15} />{uiI18n.t("openingStarsSaved",{ns:"novelSetup",value1:selected.length})}{selected.length > 0 && <ChevronDown size={14} />}
              </button>
              {menu === "saved" && selected.length > 0 && <ul className="sky-menu sky-saved-list" aria-label={uiI18n.t("openingSavedInspirations", {ns: "novelSetup"})}>
                {selected.map((item) => <li key={item.id}>
                  <button type="button" onClick={() => { setInspectedId(item.id); setMenu(null); savedRef.current?.focus(); }}>{item.label}</button>
                  <button type="button" aria-label={uiI18n.t("remove", {ns: "novelSetup", label: uiTextValue((item.label), "template")})} disabled={busy}
                    onClick={() => { setSelected((items) => items.filter((choice) => choice.id !== item.id)); if (selected.length === 1) setMenu(null); }}>
                    <X size={15} />
                  </button>
                </li>)}
              </ul>}
            </div>
            <div className="sky-actions">
              <button type="button" className="sky-tool sky-return" onClick={() => closeDialog(false)} disabled={isComposing}>{uiI18n.t("openingBack", {ns: "novelSetup"})}</button>
              <Button size="sm" type="button" onClick={() => void compose()} disabled={busy || !visible} className="sky-primary">
                {isComposing ? uiI18n.t("openingComposing", {ns: "novelSetup"}) : selected.length ? uiI18n.t("openingStartWithSelectedStars",{ns:"novelSetup",value1:selected.length}) : uiI18n.t("openingStartWithThisStar", {ns: "novelSetup"})}
                {isComposing ? <Loader2 size={15} className="motion-safe:animate-spin" /> : <ArrowRight size={15} />}
              </Button>
            </div>
          </footer>
        </div>
      </AppDialogContent>
    </Dialog>
  );
}
