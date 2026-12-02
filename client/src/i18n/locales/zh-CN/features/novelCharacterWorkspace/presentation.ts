export default {
  "policyNovel": "角色会按自己的处境、认知和关系回应；谈话不会直接改写小说正史。",
  "policyReadOnly": "角色依据角色库中的稳定设定回应；这段交流不会改写角色设定或任何小说。",
  "policyEvidence": "角色只依据当前证据范围回应；证据不足时会明确说明，交流不会改写原文。",
  "influenceDraft": "等待决定",
  "influenceActive": "等待正文承接",
  "influenceApplied": "已在正文承接",
  "influenceExpired": "已过适用章节",
  "influenceSuperseded": "已被新的谈话替换",
  "influenceDismissed": "本次不带入",
  "noStableFocus": "AI 尚未判断出稳定关注点。",
  "noClearMisunderstanding": "暂无明确误读。",
  "noStableResponse": "AI 尚未判断出稳定反应。",
  "noStableAssessment": "未形成稳定判断。",
  "noTrackedBeliefs": "暂无需要特别追踪的判断。",
  "noEvidence": "暂无可展示依据。",
  "arcStart": "起点",
  "arcMidpoint": "中段",
  "arcClimax": "高潮",
  "arcEnd": "终点",
  "toBeCompleted": "待补全",
  "reviewResourceChanges": "先核对资源变更",
  "readyToContinue": "可继续推进",
  "allRelationships": "全部关系",
  "selectedCharacter": "当前角色",
  "highTension": "高张力",
  "dynamicStages": "动态阶段",
  "viewFullScreen": "全屏查看",
  "exitFullScreen": "退出全屏",
  "unknownAvatar": "角",
  "high": "高",
  "standard": "普通",
  "unknownCharacter": "未知角色",
  "characterRelationship": "角色关系",
  "appearanceLabel": "样貌记忆点",
  "appearancePlaceholder": "眉眼、发型、表情习惯等能被读者记住的样貌特征",
  "physiqueLabel": "体态基底",
  "physiquePlaceholder": "年龄感、身形、行动姿态、身体状态基底",
  "attireLabel": "常见穿着",
  "attirePlaceholder": "日常穿着、身份外观、阶层或职业痕迹",
  "signatureLabel": "标志细节",
  "signaturePlaceholder": "标志物、动作、微习惯、气味或反复可用的细节",
  "voiceLabel": "声音口吻",
  "voicePlaceholder": "声线、说话节奏、句式习惯、口吻",
  "presenceLabel": "登场印象",
  "presencePlaceholder": "首次或常规登场时给读者的直观感受",
  "secret": {
    "none": "暂无",
    "explicit": "存在明确秘密",
    "hidden": "已隐藏关键信息",
    "noneVisible": "暂无显性秘密"
  },
  "emotion": {
    "highPressure": "高压",
    "calm": "平稳",
    "observe": "待观察"
  },
  "resourceMode": {
    "protagonist": {
      "label": "主角完整资源",
      "helper": "主角会完整展示道具、线索、身份凭证、底牌和消耗状态，后续章节会优先参考这些行动边界。"
    },
    "temporary": {
      "label": "临时角色资源",
      "helper": "临时角色只展示会跨章复用、牵动冲突、绑定伏笔或被主角带走的资源。"
    },
    "recurring": {
      "label": "长期角色关键资源",
      "helper": "长期角色优先展示会改变行动选择、关系筹码、读者知情或伏笔兑现的资源。"
    }
  },
  "resourceStatus": {
    "available": "可用",
    "hidden": "隐藏",
    "borrowed": "借用",
    "transferred": "转交",
    "lost": "丢失",
    "consumed": "已消耗",
    "damaged": "受损",
    "destroyed": "毁坏",
    "stale": "淡出"
  },
  "resourceFunction": {
    "tool": "工具",
    "clue": "线索",
    "weapon": "武器",
    "proof": "证据",
    "key": "钥匙",
    "cost": "代价",
    "promise": "伏笔",
    "hidden_card": "底牌",
    "constraint": "限制"
  },
  "castRole": {
    "protagonist": "主角",
    "antagonist": "主对手",
    "ally": "同盟",
    "foil": "镜像角色",
    "mentor": "导师",
    "love_interest": "情感牵引",
    "pressure_source": "压力源",
    "catalyst": "催化者",
    "unknown": "未定义"
  },
  "chatWith": "和 {{characterName}} 聊聊",
  "evidenceChapter": "第 {{chapter, number}} 章 · ",
  "resourceCount": "{{count, number}} 条",
  "profilePlaceholder": "{{label}}：{{hint}}",
  "graphRelation": "关系",
  "graphStage": "关系阶段",
  "graphProtagonistRelation": "与主角关系",
  "gender": {
    "male": "男",
    "female": "女",
    "other": "其他",
    "unknown": "未知"
  }
} as const;
