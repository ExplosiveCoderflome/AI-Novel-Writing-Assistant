import type {UiMessage} from "../types/api.js";
import {descriptions,descriptionFallbacks,shortDescriptions,shortFallbacks,shortTaskCategories,type DisplayPair} from "./catalog.js";
import {slotDisplay} from "./slots.js";
import {referenceInputs,referenceContexts,referenceHints,explicitReferenceHints} from "./references.js";

const has = (record: object, key: string): boolean => Object.hasOwn(record,key);
export function promptUiKey(identity: string): string {
  return identity.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").replace(/[^A-Za-z0-9_]/g,"_");
}
function shortEntry(promptId: string, taskType?: string): {key:string;pair:DisplayPair} {
  if(has(shortDescriptions,promptId))return {key:"short."+promptUiKey(promptId),pair:shortDescriptions[promptId]};
  const category=taskType&&has(shortTaskCategories,taskType)?shortTaskCategories[taskType]:"general";
  return {key:"shortFallback."+category,pair:shortFallbacks[category]};
}
function descriptionEntry(promptId: string, taskType?: string): {key:string;pair:DisplayPair} {
  if(has(descriptions,promptId))return {key:"description."+promptUiKey(promptId),pair:descriptions[promptId]};
  const category=taskType&&has(descriptionFallbacks,taskType)?taskType as keyof typeof descriptionFallbacks:"general";
  return {key:"descriptionFallback."+category,pair:descriptionFallbacks[category]};
}
export function getPromptCatalogShortDescription(promptId: string,taskType?:string): string {return shortEntry(promptId,taskType).pair[0];}
export function getPromptCatalogDescription(promptId: string,taskType?:string): string {return descriptionEntry(promptId,taskType).pair[0];}
export function getPromptCatalogPresentation(promptId: string,taskType?:string): {shortDescriptionUiMessage:UiMessage;descriptionUiMessage:UiMessage} {
  return {shortDescriptionUiMessage:{key:"promptMetadata:"+shortEntry(promptId,taskType).key},descriptionUiMessage:{key:"promptMetadata:"+descriptionEntry(promptId,taskType).key}};
}
interface LiveLabelInput {promptId:string;promptVersion?:string|null;taskType?:string;semanticRetryAttempts?:number}
export function formatPromptLiveLabel(input: LiveLabelInput): string {
  const version=input.promptVersion?`@${input.promptVersion}`:"";
  const retry=input.semanticRetryAttempts?` · 校验重试 ${input.semanticRetryAttempts}`:"";
  return `${getPromptCatalogShortDescription(input.promptId,input.taskType)} · ${input.promptId}${version}${retry}`;
}
export function getPromptLiveLabelUiMessage(input:LiveLabelInput): UiMessage {
  return {key:"promptMetadata:"+shortEntry(input.promptId,input.taskType).key+(input.semanticRetryAttempts?"_liveRetry":"_live"),params:{id:input.promptId,version:input.promptVersion?`@${input.promptVersion}`:"",attempts:input.semanticRetryAttempts??0}};
}
export interface PromptSlotPresentation {
  labelUiMessage?:UiMessage;descriptionUiMessage?:UiMessage;placeholderHintUiMessage?:UiMessage;patternHintUiMessage?:UiMessage;changelogUiMessage?:UiMessage;
}
export interface PromptReferencePresentation {
  labelUiMessage?: UiMessage;
  descriptionUiMessage?: UiMessage;
}
export function getPromptInputReferencePresentation(key:string):PromptReferencePresentation {
  return has(referenceInputs,key)?{labelUiMessage:{key:"promptMetadata:reference.input."+promptUiKey(key)}}:{};
}
export function getPromptContextReferencePresentation(input:{promptId:string;group:string;required?:boolean;usesPolicyDefaults?:boolean}):PromptReferencePresentation {
  const identity=input.promptId+"|"+input.group;
  const hint=input.usesPolicyDefaults?(input.required?"required":"preferred"):(has(explicitReferenceHints,identity)?explicitReferenceHints[identity]:undefined);
  return {
    ...(has(referenceContexts,input.group)?{labelUiMessage:{key:"promptMetadata:reference.context."+promptUiKey(input.group)}}:{}),
    ...(hint?{descriptionUiMessage:{key:"promptMetadata:reference.hint."+hint}}:{}),
  };
}
export function getPromptSlotPresentation(promptId:string,key:string):PromptSlotPresentation {
  const identity=promptId+"|"+key;
  if(!has(slotDisplay,identity))return {};
  const entry=slotDisplay[identity],base="promptMetadata:slot."+promptUiKey(identity)+".";
  return Object.fromEntries(["label","description","placeholderHint","patternHint","changelog"].filter(field=>has(entry,field)).map(field=>[field+"UiMessage",{key:base+field}]));
}
export function getPromptSlotOptionUiMessage(promptId:string,key:string,value:string):UiMessage|undefined {
  const identity=promptId+"|"+key,options=has(slotDisplay,identity)?slotDisplay[identity].options:undefined;
  return options&&has(options,value)?{key:"promptMetadata:slot."+promptUiKey(identity)+".options."+promptUiKey(value)}:undefined;
}
export function getPromptCatalogSearchText(promptId:string,taskType?:string):string {return shortEntry(promptId,taskType).pair[1]+" "+descriptionEntry(promptId,taskType).pair[1];}
export function getPromptSlotSearchText(promptId:string,key:string):string {
  const identity=promptId+"|"+key;
  if(!has(slotDisplay,identity))return "";
  const entry=slotDisplay[identity];
  return [entry.label,entry.description,entry.placeholderHint,entry.patternHint,entry.changelog,...Object.values(entry.options??{})].flatMap(pair=>pair?[pair[1]]:[]).join(" ");
}

function resources(locale:0|1):Record<string,string> {
  // Flat leaf messages keep dynamic descriptor keys string-valued for i18next's types.
  const tree:Record<string,string>={};
  const put=(key:string,text:string)=>{if(has(tree,key))throw Error("Prompt display key collision: "+key);tree[key]=text;};
  const shorts=[...Object.keys(shortDescriptions).map(id=>shortEntry(id)),...Object.keys(shortFallbacks).map(category=>({key:"shortFallback."+category,pair:shortFallbacks[category as keyof typeof shortFallbacks]}))];
  for(const {key,pair}of shorts){put(key,pair[locale]);put(key+"_live",pair[locale]+" · {{id}}{{version}}");put(key+"_liveRetry",pair[locale]+(locale===0?" · {{id}}{{version}} · 校验重试 {{attempts, number}}":" · {{id}}{{version}} · Validation retries: {{attempts, number}}"));}
  for(const [id,pair]of Object.entries(descriptions))put("description."+promptUiKey(id),pair[locale]);
  for(const [category,pair]of Object.entries(descriptionFallbacks))put("descriptionFallback."+category,pair[locale]);
  for(const [identity,entry]of Object.entries(slotDisplay)){
    for(const field of ["label","description","placeholderHint","patternHint","changelog"] as const)if(entry[field])put("slot."+promptUiKey(identity)+"."+field,entry[field][locale]);
    for(const [value,pair]of Object.entries(entry.options??{}))put("slot."+promptUiKey(identity)+".options."+promptUiKey(value),pair[locale]);
  }
  put("official.current.label",locale===0?"官方当前版":"Current official version");put("official.current.description",locale===0?"使用官方维护的默认设置。":"Use the current official default settings.");
  for(const [kind,entries]of Object.entries({input:referenceInputs,context:referenceContexts,hint:referenceHints})){
    for(const [key,pair]of Object.entries(entries))put("reference."+kind+"."+promptUiKey(key),pair[locale]);
  }
  return tree;
}
/** Display-only resources. Server search indexes both languages without selecting a locale. */
export const promptMetadataResources={"zh-CN":resources(0),en:resources(1)};
