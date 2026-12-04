import {i18n} from "@/i18n";
const roleKeys:Record<string,string>={
  "system": "flowSystemInstructions",
  "human": "flowTaskInput",
  "user": "flowTaskInput",
  "ai": "flowModelMessage",
  "assistant": "flowModelMessage"
};
export function presentPromptRole(role:string):string {const key=Object.hasOwn(roleKeys,role)?roleKeys[role]:undefined;return key?i18n.t(key,{ns:"promptWorkbench",defaultValue:role}):role;}
export const kindLabels={
 get author(){return i18n.t("flowAuthorAction",{ns:"promptWorkbench"});},
 get ai(){return i18n.t("flowAiPrompt",{ns:"promptWorkbench"});},
 get system(){return i18n.t("flowSystemStep",{ns:"promptWorkbench"});},
 get destination(){return i18n.t("flowContinueWriting",{ns:"promptWorkbench"});}
};
