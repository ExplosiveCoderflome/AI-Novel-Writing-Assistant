import {outlineFieldLabels} from "../presentation/index";
import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { BeatList } from "./volumeRhythm/BeatList";
import { useState } from "react";
import type { OutlineInitialProposalPayload } from "@/api/outlines";

export function InitialDraftReading({ payload }: { payload: OutlineInitialProposalPayload }) {
  useUiTranslation("outlines");
  const [location, setLocation] = useState("");
  const { storyFields, chapters, volumes, characters } = payload;
  const locations = [...volumes, ...chapters];
  function showLocation(ref: string) {
    setLocation(ref);
    const element = window.document.getElementById("draft-location-" + ref);
    element?.closest("details")?.setAttribute("open", "");
    element?.focus();
  }
  return <div className="outline-draft-reading">
    <h2>{storyFields.title}</h2><p className="outline-reading-counts"><UiText namespace="outlines" messageKey="currentVolumesChaptersCharacters" values={{length: (volumes.length), length2: (chapters.length), length3: (characters.length)}} /></p>
    <section className="outline-passage"><h3>{uiI18n.t("currentStoryIdea", {ns: "outlines"})}</h3><p>{storyFields.premise || storyFields.synopsis}</p></section>
    {storyFields.synopsis && storyFields.synopsis !== storyFields.premise && <section className="outline-passage"><h3>{uiI18n.t("currentStorySummary", {ns: "outlines"})}</h3><p>{storyFields.synopsis}</p></section>}
    {!!volumes.length && <section className="outline-passage"><h3>{uiI18n.t("currentVolumesAndChapters", {ns: "outlines"})}</h3>{volumes.map(volume => {
      const inVolume = chapters.filter(ch => ch.volumeRef === volume.clientRef);
      return <div className="outline-volume" key={volume.clientRef} id={"draft-location-" + volume.clientRef} tabIndex={-1}>
        <h4>{volume.title}</h4><p>{volume.summary}</p>
        {volume.beats && <BeatList beats={volume.beats} chapters={inVolume}/>}
        <details><summary><UiText namespace="outlines" messageKey="currentViewChapters" values={{length: (inVolume.length)}} /></summary>{inVolume.map(ch => <div className="outline-chapter" tabIndex={-1}
          id={"draft-location-" + ch.clientRef} data-selected={location === ch.clientRef} key={ch.clientRef}><h4>{ch.title}</h4><p>{ch.summary}</p></div>)}</details>
      </div>;
    })}</section>}
    {!!characters.length && <section className="outline-passage"><h3>{uiI18n.t("currentCharactersAndAppearances", {ns: "outlines"})}</h3>{characters.map(person =>
      <div className="outline-volume" key={person.clientRef}><h4>{person.title}</h4>{person.role && <small>{person.role}</small>}<p>{person.summary}</p>
        {!!person.appearanceRefs?.length && <div>{(uiI18n.t("currentAppearsIn", {ns: "outlines"}) + " ")}{person.appearanceRefs.map(ref => <button key={ref} className="outline-reading-link" onClick={() => showLocation(ref)}>{locations.find(item => item.clientRef === ref)?.title ?? uiI18n.t("currentAppearanceLocationNotFound", {ns: "outlines"})}</button>)}</div>}
      </div>)}</section>}
    {!!(payload.payoffs.length || payload.facts.length || storyFields.endingDirection || storyFields.theme || storyFields.tone) &&
      <details className="outline-volume"><summary>{uiI18n.t("currentEndingSetupsAndStoryFacts", {ns: "outlines"})}</summary>
        {[["endingDirection",storyFields.endingDirection],["theme",storyFields.theme],["tone",storyFields.tone]].map(([label,value]) => value && <p key={label}><b>{outlineFieldLabels[label]}</b>　{value}</p>)}
        {[...payload.payoffs, ...payload.facts].map(item => <section key={item.clientRef}><h4>{item.title}</h4><p>{item.content || item.summary}</p>
          {item.setupDescription && <p>{item.setupDescription}</p>}{item.payoffDescription && <p>{item.payoffDescription}</p>}</section>)}
      </details>}
  </div>;
}
