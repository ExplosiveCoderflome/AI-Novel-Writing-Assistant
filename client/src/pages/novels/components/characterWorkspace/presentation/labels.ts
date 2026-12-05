import type {CharacterCastRole,CharacterGender} from "@ai-novel/shared/types/novel";
import type {CharacterResourceLedgerItem} from "@ai-novel/shared/types/characterResource";
import {i18n} from "@/i18n";
import {getCastRoleLabel,getCharacterGenderLabel} from "../domain/identity";
import {getResourceFunctionLabel,getResourceStatusLabel} from "../policy.ts";

function enumLabel(group:string,value:string|null|undefined,fallback:string):string {
  const key="presentation."+group+"."+(value??"unknown");
  return i18n.exists(key,{ns:"novelCharacterWorkspace"})?i18n.t(key,{ns:"novelCharacterWorkspace",defaultValue:fallback}):fallback;
}

export function resourceStatusLabel(value:CharacterResourceLedgerItem["status"]):string {
  return enumLabel("resourceStatus",value,getResourceStatusLabel(value));
}

export function resourceFunctionLabel(value:CharacterResourceLedgerItem["narrativeFunction"]):string {
  return enumLabel("resourceFunction",value,getResourceFunctionLabel(value));
}

export function castRoleLabel(value?:CharacterCastRole|null):string {
  return enumLabel("castRole",value,getCastRoleLabel(value));
}

export function genderLabel(value?:CharacterGender|null):string {
  return enumLabel("gender",value,getCharacterGenderLabel(value));
}
