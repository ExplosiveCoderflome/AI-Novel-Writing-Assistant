import {i18n as uiI18n} from "@/i18n";
import { getOutlineNodeTitle, localizeOutlineText } from "../presentation/index";
import type {OutlineDocument} from "@ai-novel/shared/types/outline";
import { getOutlineNodes } from "../outlineNodes";

/** Translate protocol fields and stable references, never infer story intent. */
export function presentOutlineOpenBookError(message:string,document:OutlineDocument) {
  const nodes=getOutlineNodes(document),titles=Object.fromEntries(nodes.map(node=>[node.nodeId,getOutlineNodeTitle(node)]));
  const referenced=nodes.map(node=>({node,index:message.indexOf(node.nodeId)})).filter(item=>item.index>=0).sort((a,b)=>a.index-b.index);
  const owner=referenced[0]?.node;
  return {message:localizeOutlineText(message,titles).replace("OUTLINE_OPEN_INVALID:",uiI18n.t("currentTheOutlineStructureNeedsAttention", {ns: "outlines"})),nodeId:owner?.nodeId,nodeTitle:owner ? getOutlineNodeTitle(owner) : undefined};
}
