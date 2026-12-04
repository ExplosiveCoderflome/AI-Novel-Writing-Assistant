import type {UiMessage} from "@ai-novel/shared/types/api";
import type {DirectorDisplayTextField,DirectorUiMessages} from "@ai-novel/shared/types/directorRuntime";
import {getDirectorUiMessage} from "@ai-novel/shared/directorUi";
import type {DirectorCopyKey} from "@ai-novel/shared/directorUi";

/** Retain legacy text and attach metadata only for the branch that supplied it. */
export function attachDirectorMessage<T extends string|null|undefined>(raw:T,field:DirectorDisplayTextField,message:UiMessage|undefined,messages?:DirectorUiMessages):T {
  if(messages&&raw&&message)messages[field]=message;
  return raw;
}

export function directorCopy<T extends string>(raw:T,key:DirectorCopyKey,field:DirectorDisplayTextField,messages?:DirectorUiMessages):T {
  return attachDirectorMessage(raw,field,getDirectorUiMessage(key),messages);
}
