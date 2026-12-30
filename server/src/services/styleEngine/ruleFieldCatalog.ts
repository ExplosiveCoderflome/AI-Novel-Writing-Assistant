import type { StyleRuleSet } from "@ai-novel/shared/types/styleEngine";

type StyleSectionKey = keyof StyleRuleSet;

export const STYLE_RULE_FIELD_LABELS: Record<StyleSectionKey, Record<string, string>> = {
  narrativeRules: {
    summary: "整体推进",
    progressionMode: "推进方式",
    sceneUnitPattern: "场景节奏单元",
    multiPov: "多视角切换",
    looping: "循环回钩",
    endingStyle: "收尾方式",
    povSwitchStyle: "视角切换规则",
  },
  characterRules: {
    summary: "人物表达总述",
    allowSelfReflection: "人物内心自省",
    emotionExpression: "情绪外显方式",
    defenseMechanisms: "防御与回避机制",
    facePriority: "体面与嘴硬优先",
    dialogueStyle: "对白风格",
  },
  languageRules: {
    summary: "语言质感总述",
    register: "语域基调",
    roughness: "口语粗粝度",
    allowIncompleteSentences: "允许不完整短句",
    allowSwearing: "允许粗口口语",
    sentenceVariation: "句式长短起伏",
    allowUselessDetails: "允许生活化细节杂音",
  },
  rhythmRules: {
    summary: "节奏控制总述",
    pace: "推进速度",
    paragraphDensity: "段落信息密度",
    allowFragmentedFlow: "允许碎片化推进",
    actionOverExplanation: "动作优先于解释",
  },
};

export const STYLE_RULE_FIELD_VALUE_LABELS: Record<string, Record<string, string>> = {
  progressionMode: {
    time_sequence: "按时间顺推",
    goal_driven: "目标驱动推进",
    mystery_escalation: "悬疑逐层加压",
    relationship_push_pull: "关系错位拉扯推进",
    multi_thread: "多线交织推进",
    scene_immersion: "场景沉浸推进",
    fact_driven: "事实与专业程序推进",
    contrast_driven: "反差与冷感观察推进",
  },
  endingStyle: {
    unresolved: "保留核心困境不强行收束",
    hook: "章末留具体钩子",
    suspense: "悬念收尾",
    emotional_hook: "情绪余波钩子",
    cross_hook: "交叉线悬念钩子",
    soft_open: "轻开放生活化收尾",
    pressure_continue: "压力延续收尾",
    bitter_aftertaste: "带苦涩余味收尾",
  },
  povSwitchStyle: {
    controlled: "仅在明确场景边界受控切换",
  },
  emotionExpression: {
    behavior_only: "只通过动作与行为外露",
    dialogue_and_action: "通过对话交锋和动作外露",
    reaction_only: "主要通过克制反应外露",
    subtext: "通过停顿、回避和言外之意外露",
    mixed: "通过动作、对白和反应混合外露",
    light_behavior: "以轻动作和日常反应自然带出",
    suppressed: "压住情绪，靠专业行动与选择体现",
    deadpan: "冷反应与反差外露",
  },
  dialogueStyle: {
    short_colloquial: "短句口语化，少书面完整长句",
    direct: "直接硬朗、少绕弯",
    restrained: "克制收着说，留余地",
    subtext_heavy: "言外之意重，话留半句",
    distinct_by_role: "严格拉开不同角色口吻差异",
    daily_natural: "日常自然口吻，带生活停顿",
    informational: "事实导向、克制少废话",
    deadpan_colloquial: "冷面口语化，少情绪煽动",
  },
  register: {
    colloquial: "偏口语化、有市井烟火气",
    direct: "直白明快、不绕弯",
    restrained: "克制冷静、少虚词修饰",
    natural: "自然日常、不做作",
    flexible: "随不同角色身份与场合灵活切换",
    professional: "专业写实、克制少廉价金句",
  },
  sentenceVariation: {
    high: "长短句交替幅度大，刻意打破均等句长",
    medium_high: "句式起伏明显，长描写与短断句交替",
    medium: "保持自然句长变化",
  },
  pace: {
    fast: "紧凑快节奏",
    medium_fast: "中快节奏",
    medium: "中等节奏",
    balanced: "张弛有度",
    medium_slow: "中慢节奏，给反应留白",
    slow: "舒缓沉浸节奏",
  },
  paragraphDensity: {
    high: "高密度实写",
    medium_high: "中高密度，少空转",
    medium: "中等段落密度",
  },
};

export const SPECIAL_LANGUAGE_KEYS = new Set(["voiceExemplars", "contrastPairs"]);

export const STANDARD_STYLE_RULE_KEYS = new Set<string>([
  "summary",
  ...Object.values(STYLE_RULE_FIELD_LABELS).flatMap((section) => Object.keys(section)),
  ...SPECIAL_LANGUAGE_KEYS,
]);
