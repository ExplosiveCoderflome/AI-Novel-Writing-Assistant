import {atlasPromptTitle,atlasPromptTopicTitle} from "../presentation";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMemo, useState, type ReactNode } from "react";
import { usePromptCatalog } from "../../hooks/usePromptCatalog";
import { PromptText, type OpenCatalog } from "../PromptText";
import { ReaderFrame, type ReadingControls } from "../ReaderFrame";
import { indexAtlasPrompts, type AtlasPrompt } from "./atlasIndex";

export function RegisteredAssetReader({ id, title, topicTitle, onOpenCatalog, children, ...controls }: ReadingControls & {
  id: string; title: string; topicTitle: string; onOpenCatalog: OpenCatalog; children?: ReactNode;
}) {
  useUiTranslation("promptWorkbench");
  const catalog = usePromptCatalog("");
  const prompt = useMemo(() => indexAtlasPrompts(catalog.prompts).find(item => item.id === id), [id, catalog.prompts]);
  if (prompt) return <AssetReader key={id} prompt={prompt} onOpenCatalog={onOpenCatalog} {...controls}>{children}</AssetReader>;
  return <ReaderFrame identity={id} title={title} breadcrumb={topicTitle} kind={uiI18n.t("flowPrompt",{ns:"promptWorkbench"})} {...controls}>
    {children}
    {catalog.query.isPending ? <p className="reader-status" role="status">{uiI18n.t("flowLoadingPromptVersions", {ns: "promptWorkbench"})}</p> :
      <div className="reader-status" role="alert"><p>{catalog.query.isError ? uiI18n.t("flowThePromptCatalogCouldNotBeLoaded", {ns: "promptWorkbench"}) : uiI18n.t("flowThisPromptWasNotFoundInTheCatalog", {ns: "promptWorkbench"})}</p>
        <button type="button" className="reader-copy" onClick={() => void catalog.refetch()}>{uiI18n.t("flowReloadCatalog", {ns: "promptWorkbench"})}</button>
      </div>}
  </ReaderFrame>;
}

export function AssetReader({ prompt, onOpenCatalog, children, ...controls }: ReadingControls & { prompt: AtlasPrompt; onOpenCatalog: OpenCatalog; children?: ReactNode }) {
  useUiTranslation("promptWorkbench");
  const [versionKey, setVersionKey] = useState(prompt.versions[0].key);
  const version = prompt.versions.find(v => v.key === versionKey) ?? prompt.versions[0];
  return <ReaderFrame identity={prompt.id} title={atlasPromptTitle(prompt)} breadcrumb={atlasPromptTopicTitle(prompt)} kind={uiI18n.t("flowPrompt",{ns:"promptWorkbench"})} {...controls}>
    {children}
    <div className="atlas-asset-reference"><code>{prompt.id}</code>
      {prompt.versions.length > 1 && <label className="atlas-version">{uiI18n.t("flowReadingVersion", {ns: "promptWorkbench"})}<select value={version.key} onChange={e => setVersionKey(e.target.value)}>{prompt.versions.map(v =>
        <option key={v.key} value={v.key}>{v.version}</option>)}</select>
      </label>}
    </div>
    <PromptText key={version.key} templateKey={version.key} onOpenCatalog={onOpenCatalog} />
  </ReaderFrame>;
}
