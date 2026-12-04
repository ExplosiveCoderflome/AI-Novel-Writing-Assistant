import type {UiMessage} from "../types/api.js";
import {copy} from "./catalog.js";

export type DirectorCopyKey=keyof typeof copy;

export function getDirectorUiMessage(key:DirectorCopyKey):UiMessage {
  return {key:`directorMetadata:${key}`};
}

export function findDirectorUiMessage(key:string):UiMessage|undefined {
  return Object.hasOwn(copy,key)?{key:`directorMetadata:${key}`}:undefined;
}

function resources(locale:0|1):Record<string,string>{
  return Object.fromEntries(Object.entries(copy).map(([key,pair])=>[key,pair[locale]]));
}

export const directorMetadataResources={"zh-CN":resources(0),en:resources(1)};
