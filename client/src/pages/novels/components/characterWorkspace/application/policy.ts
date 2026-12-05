import { presentLabel, presentationFallback } from "../../../../../i18n/presentation/labels.ts";
import type {UiMessage} from "@ai-novel/shared/types/api";
import type { Character } from "@ai-novel/shared/types/novel";
import type { CharacterResourceLedgerItem } from "@ai-novel/shared/types/characterResource";
import { isProtagonistCharacter } from "../domain/identity.ts";



export function getSecretStatus(selectedCharacter?: Character, presentation?:CharacterPolicyMessages): string {
  if (!selectedCharacter) {
    return policyText("暂无", "secret.none", "secretStatus", presentation);
  }
  if (selectedCharacter.secret?.trim()) {
    return policyText("存在明确秘密", "secret.explicit", "secretStatus", presentation);
  }
  const runtimeSignal = `${selectedCharacter.currentState ?? ""} ${selectedCharacter.currentGoal ?? ""}`;
  return /秘密|隐瞒|卧底|伪装/.test(runtimeSignal) ? policyText("已隐藏关键信息", "secret.hidden", "secretStatus", presentation) : policyText("暂无显性秘密", "secret.noneVisible", "secretStatus", presentation);
}

export function getEmotionSignal(selectedCharacter?: Character, presentation?:CharacterPolicyMessages): string {
  const runtimeSignal = `${selectedCharacter?.currentState ?? ""} ${selectedCharacter?.currentGoal ?? ""}`;
  if (/愤|怒|焦虑|崩溃|绝望/.test(runtimeSignal)) {
    return policyText("高压", "emotion.highPressure", "emotionSignal", presentation);
  }
  if (/平静|稳|冷静|从容/.test(runtimeSignal)) {
    return policyText("平稳", "emotion.calm", "emotionSignal", presentation);
  }
  return policyText("待观察", "emotion.observe", "emotionSignal", presentation);
}

export function getResourceDisplayMode(character?: Character): {
  label: string;
  labelUiMessage?: UiMessage;
  helper: string;
  helperUiMessage?: UiMessage;
  limit: number;
  shouldShowResource: (item: CharacterResourceLedgerItem) => boolean;
} {
  const roleText = `${character?.role ?? ""} ${character?.castRole ?? ""}`;
  if (isProtagonistCharacter(character)) {
    return {
      label: "主角完整资源",
      labelUiMessage:{key:"novelCharacterWorkspace:presentation.resourceMode.protagonist.label"},
      helperUiMessage:{key:"novelCharacterWorkspace:presentation.resourceMode.protagonist.helper"},
      helper: "主角会完整展示道具、线索、身份凭证、底牌和消耗状态，后续章节会优先参考这些行动边界。",
      limit: 10,
      shouldShowResource: () => true,
    };
  }
  if (/临时|路人|客串|一次性/.test(roleText)) {
    return {
      label: "临时角色资源",
      labelUiMessage:{key:"novelCharacterWorkspace:presentation.resourceMode.temporary.label"},
      helperUiMessage:{key:"novelCharacterWorkspace:presentation.resourceMode.temporary.helper"},
      helper: "临时角色只展示会跨章复用、牵动冲突、绑定伏笔或被主角带走的资源。",
      limit: 5,
      shouldShowResource: (item) => (
        item.narrativeFunction === "promise"
        || item.narrativeFunction === "hidden_card"
        || item.expectedUseEndChapterOrder != null
        || item.status === "transferred"
      ),
    };
  }
  return {
    label: "长期角色关键资源",
      labelUiMessage:{key:"novelCharacterWorkspace:presentation.resourceMode.recurring.label"},
      helperUiMessage:{key:"novelCharacterWorkspace:presentation.resourceMode.recurring.helper"},
    helper: "长期角色优先展示会改变行动选择、关系筹码、读者知情或伏笔兑现的资源。",
    limit: 6,
    shouldShowResource: (item) => item.status !== "stale",
  };
}

export function getResourceStatusLabel(status: CharacterResourceLedgerItem["status"]): string {
  const labels: Record<CharacterResourceLedgerItem["status"], string> = {
    available: "可用",
    hidden: "隐藏",
    borrowed: "借用",
    transferred: "转交",
    lost: "丢失",
    consumed: "已消耗",
    damaged: "受损",
    destroyed: "毁坏",
    stale: "淡出",
  };
  return presentLabel(labels, status, presentationFallback("status"));
}

export function getResourceFunctionLabel(value: CharacterResourceLedgerItem["narrativeFunction"]): string {
  const labels: Record<CharacterResourceLedgerItem["narrativeFunction"], string> = {
    tool: "工具",
    clue: "线索",
    weapon: "武器",
    proof: "证据",
    key: "钥匙",
    cost: "代价",
    promise: "伏笔",
    hidden_card: "底牌",
    constraint: "限制",
  };
  return presentLabel(labels, value, presentationFallback("purpose"));
}

export interface CharacterPolicyMessages {secretStatus?:UiMessage;emotionSignal?:UiMessage;}
function policyText(raw:string,key:string,field:keyof CharacterPolicyMessages,presentation?:CharacterPolicyMessages):string {
  if(presentation)presentation[field]={key:"novelCharacterWorkspace:presentation."+key};
  return raw;
}
