import type {PromptCatalogItem} from "@/api/promptWorkbench";
import {localizeMessage} from "../../../i18n/index.ts";

export function promptCatalogTitle(prompt:PromptCatalogItem):string {
  return localizeMessage(prompt.shortDescriptionUiMessage,prompt.shortDescription)
    || localizeMessage(prompt.descriptionUiMessage,prompt.description)
    || prompt.id;
}
export function promptCatalogDescription(prompt:PromptCatalogItem):string {
  return localizeMessage(prompt.descriptionUiMessage,prompt.description);
}
