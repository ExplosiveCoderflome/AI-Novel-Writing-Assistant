import {i18n} from "@/i18n";
import type {DirectorWorldMaterials} from "@ai-novel/shared/types/director/workspace";
import {projectSavedWorldVisualization as rawProjection} from "../worldProjection";
export function projectSavedWorldVisualization(world:DirectorWorldMaterials|null){
 const payload=rawProjection(world);
 if(!payload||!world?.structure)return payload;
 return {...payload,powerTree:world.structure.rules.axioms.map(rule=>({level:rule.name,get description(){
  return [rule.summary,rule.cost?i18n.t("assetsCostb7794a",{ns:"directorNext",value:rule.cost}):"",rule.boundary?i18n.t("assetsBoundary",{ns:"directorNext",value:rule.boundary}):""].filter(Boolean).join(i18n.t("proseSentenceSeparator",{ns:"directorNext"}));
 }}))};
}
