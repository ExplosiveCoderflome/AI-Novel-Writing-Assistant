import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue, formatNumber } from "@/i18n";
import type { SimpleCreationShelfProjection } from "@ai-novel/shared/types/novel";
import { useState, type ReactNode } from "react";
import { BookMarked, Boxes, ChevronDown, Globe2, Sparkles, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";

interface SimpleCreationMaterialsPanelProps {
  materials: SimpleCreationShelfProjection["materials"];
}

function ResourceCard(props: {
  icon: typeof Sparkles;
  title: string;
  meta: string;
  children: ReactNode;
}) {
  useUiTranslation("simpleCreation");
  const Icon = props.icon;
  return (
    <article className="rounded-2xl border border-border/70 bg-background p-4">
      <div className="flex items-start justify-between gap-3">
        <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Icon className="h-4 w-4" />
        </span>
        <Badge variant="secondary">{props.meta}</Badge>
      </div>
      <h3 className="mt-3 text-sm font-semibold text-foreground">{props.title}</h3>
      <div className="mt-2 text-sm leading-6 text-muted-foreground">{props.children}</div>
    </article>
  );
}

export default function SimpleCreationMaterialsPanel({
  materials,
}: SimpleCreationMaterialsPanelProps) {
  const { t } = useUiTranslation("simpleCreation");
  const sellingPoint = materials.story.coreSellingPoint
    || materials.description
    || uiI18n.t("presentation.aiIsPreparingTheNovelDirection", {ns: "simpleCreation"});
  const readingPromise = materials.story.readingPromise
    || materials.story.protagonistFantasy;
  const [showAllCharacters, setShowAllCharacters] = useState(false);
  const displayedCharacters = showAllCharacters ? materials.characters : materials.characters.slice(0, 6);
  const displayedVolumes = materials.volumes.slice(0, 5);

  return (
    <details
      className="group overflow-hidden rounded-2xl border border-border bg-muted/[0.12]"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-foreground text-background">
            <Boxes className="h-4 w-4" />
          </span>
          <div>
            <div className="font-medium text-foreground">{uiI18n.t("aiPreparedCreativeResources", {ns: "simpleCreation"})}</div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">{uiI18n.t("reviewTheStoryPromisesWorldCharactersAndVolumePlans", {ns: "simpleCreation"})}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <div className="hidden flex-wrap gap-2 text-xs sm:flex">
            <Badge variant="outline"><UiText namespace="simpleCreation" messageKey="characters" values={{characterCount: (materials.characterCount)}} /></Badge>
            <Badge variant="outline"><UiText namespace="simpleCreation" messageKey="volumePlans" values={{volumeCount: (materials.volumeCount)}} /></Badge>
          </div>
          <ChevronDown className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
        </div>
      </summary>

      <div className="grid gap-3 border-t border-border/60 p-4 md:grid-cols-2 xl:grid-cols-4">
        <ResourceCard icon={Sparkles} title={uiI18n.t("novelDirection", {ns: "simpleCreation"})} meta={uiI18n.t("presentation.storyPromise", {ns: "simpleCreation"})}>
          <p className="text-foreground">{sellingPoint}</p>
          {readingPromise ? <p className="mt-2">{readingPromise}</p> : null}
          {materials.story.first30ChapterPromise ? (
            <p className="mt-2"><UiText namespace="simpleCreation" messageKey="earlyPayoff" values={{first30ChapterPromise: (materials.story.first30ChapterPromise)}} /></p>
          ) : null}
        </ResourceCard>

        <ResourceCard
          icon={Globe2}
          title={uiI18n.t("storyWorld", {ns: "simpleCreation"})}
          meta={materials.world ? uiI18n.t("presentation.ready", {ns: "simpleCreation"}) : uiI18n.t("presentation.preparing", {ns: "simpleCreation"})}
        >
          {materials.world ? (
            <>
              <p className="font-medium text-foreground">{materials.world.name}</p>
              <p className="mt-1">{materials.world.summary || uiI18n.t("coreWorldRulesGuideChapterProduction", {ns: "simpleCreation"})}</p>
            </>
          ) : (
            <p>{uiI18n.t("aSummaryAppearsHereWhenTheWorldRulesAre", {ns: "simpleCreation"})}</p>
          )}
        </ResourceCard>

<ResourceCard icon={Users} title={uiI18n.t("characterCast", {ns: "simpleCreation"})} meta={uiI18n.t("presentation.characterCount", {ns: "simpleCreation", count: materials.characterCount, quantity: formatNumber(materials.characterCount)})}>
          {materials.characters.length > 0 ? (
            <div className="space-y-2">
              {displayedCharacters.map((character) => (
                <div key={character.id}>
                  <span className="font-medium text-foreground">{character.name}</span>
                  <span> · {character.storyFunction || character.role}</span>
                  {character.currentGoal ? <div className="text-xs leading-5"><UiText namespace="simpleCreation" messageKey="currentGoal" values={{currentGoal: (character.currentGoal)}} /></div> : null}
                </div>
              ))}
              {materials.characters.length > 6 ? (
                <button type="button" aria-expanded={showAllCharacters} className="text-sm font-medium text-primary hover:underline" onClick={() => setShowAllCharacters(value => !value)}>
                  {showAllCharacters
                    ? t("presentation.collapseCharacterList")
                    : t("presentation.showAllCharacters", { quantity: formatNumber(materials.characters.length) })}
                </button>
              ) : null}
            </div>
          ) : (
            <p>{uiI18n.t("theCastAppearsHereWhenReady", {ns: "simpleCreation"})}</p>
          )}
        </ResourceCard>

<ResourceCard icon={BookMarked} title={uiI18n.t("volumeRoadmap", {ns: "simpleCreation"})} meta={uiI18n.t("presentation.volumeCount", {ns: "simpleCreation", count: materials.volumeCount, quantity: formatNumber(materials.volumeCount)})}>
          {materials.volumes.length > 0 ? (
            <div className="space-y-2">
              {displayedVolumes.map((volume) => (
                <div key={volume.id}>
                  <span className="font-medium text-foreground"><UiText namespace="simpleCreation" messageKey="volume" values={{order: (volume.order), title: (volume.title)}} /></span>
                  <div className="text-xs leading-5"><UiText namespace="simpleCreation" messageKey="chapters" values={{chapterCount: (volume.chapterCount), value2: (volume.mainPromise ? ` · ${volume.mainPromise}` : "")}} /></div>
                </div>
              ))}
              {materials.volumeCount > displayedVolumes.length ? <div className="text-xs">{uiI18n.t("theRemainingVolumesAreIncludedInNovelProduction", {ns: "simpleCreation"})}</div> : null}
            </div>
          ) : (
            <p>{uiI18n.t("volumeStrategiesAndChapterRoadmapsAppearHereWhenReady", {ns: "simpleCreation"})}</p>
          )}
        </ResourceCard>
      </div>
    </details>
  );
}
