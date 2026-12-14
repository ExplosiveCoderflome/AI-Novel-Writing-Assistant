import type {DisplayPair} from "./catalog.js";

export interface SlotDisplayEntry {
  label: DisplayPair;
  description: DisplayPair;
  placeholderHint?: DisplayPair;
  patternHint?: DisplayPair;
  changelog?: DisplayPair;
  options?: Readonly<Record<string, DisplayPair>>;
}

export const slotDisplay: Readonly<Record<string, SlotDisplayEntry>> = {
  "novel.director.direction_pair|directions.fork": {
    label: ["从哪里拉开差异", "Where the story directions diverge"],
    description: ["决定两条路线优先在哪些地方走向不同，例如主角想得到什么、愿意付出什么代价。", "Choose how the two directions differ, such as what the protagonist wants and what they are willing to sacrifice."],
  },
  "novel.director.direction_pair|directions.choice": {
    label: ["怎样一句话说清方向", "Describe each direction in one sentence"],
    description: ["决定作者并排看两条方向时，第一眼会读到什么。", "Choose what the author sees first when comparing the two directions side by side."],
  },
  "novel.director.direction_pair|directions.contrastCheck": {
    label: ["怎样判断两条路线足够不同", "How to tell the directions apart"],
    description: ["写下两条路线太像时，AI 应该重新比较什么。", "Specify what the AI should compare again if the two directions feel too similar."],
  },
  "novel.director.candidates|candidates.conflict": {
    label: ["主角选择与核心冲突", "Protagonist choices and central conflict"],
    description: ["决定同一个主角在两套完整方案里遇到什么阻力、做出怎样的选择。", "Choose the obstacles the same protagonist faces and the decisions they make in each proposal."],
  },
  "novel.director.candidates|candidates.progression": {
    label: ["开篇与后续推进", "Opening and story progression"],
    description: ["决定两套方案如何从第一场选择开始，持续带给读者不同的期待。", "Set how each proposal builds different reader expectations, starting with the first choice."],
  },
  "novel.director.candidates|candidates.contrastCheck": {
    label: ["完整方案的对照标准", "How to compare the full proposals"],
    description: ["决定读者比较两套全文时，哪些细节最能看出差别。", "Choose which details best show the difference when readers compare the two full proposals."],
  },
  "novel.director.candidate_titles|titles.namingApproach": {
    label: ["取名方法", "Naming approach"],
    description: ["告诉 AI 从哪些人物、动作或场面里找书名。", "Tell the AI which characters, actions or scenes to draw on for a title."],
  },
  "novel.director.candidate_titles|titles.styleExamples": {
    label: ["书名风格示例", "Examples of title styles"],
    description: ["写下你喜欢的书名和理由，让 AI 掌握你想要的语感。", "List titles you like and explain why so the AI can match the tone you want."],
  },
  "novel.director.candidate_titles|titles.coverCriteria": {
    label: ["首选书名标准", "Criteria for choosing a title"],
    description: ["告诉 AI 几个名字中优先选哪一种，以及哪些写法容易落选。", "Describe which titles to favor and which approaches to rule out."],
  },
 "novel.short_story.segment.write|shortWriter.tone":{label:["语气与读感","Tone and reading experience"],description:["控制短篇正文的语言质感和阅读速度。","Sets the prose texture and reading pace of the short story."]},
 "novel.short_story.segment.write|shortWriter.openingPressure":{label:["开篇压力","Opening pressure"],description:["控制故事在多快的范围内进入异常、冲突或决定点。","Sets how quickly the story reaches an unusual event, conflict or decision."]},
 "novel.short_story.segment.write|shortWriter.paragraphing":{label:["段落方式","Paragraphing"],description:["控制移动端段落长度和对话分段。","Sets paragraph length and dialogue breaks for mobile reading."]},
 "novel.short_story.segment.write|shortWriter.payoffDensity":{label:["冲突与回报密度","Conflict and payoff density"],description:["控制每个片段中信息、阻力、选择和得失的密度。","Sets the density of information, obstacles, choices, gains and losses in each segment."]},
 "novel.short_story.segment.write|shortWriter.endingDelivery":{label:["结尾兑现","Ending payoff"],description:["控制最后片段对高潮和结局承诺的兑现方式。","Sets how the final segment delivers its climax and promised ending."]},
 "novel.short_story.segment.write|shortWriter.antiAiRules":{label:["反 AI 味规则","Natural prose rules"],description:["减少模板化句式、空泛议论、同义反复和梗概化表达。","Reduces formulaic sentences, vague commentary, repetition and synopsis-like prose."]},
 "novel.short_story.segment.write|shortWriter.customConstraints":{label:["自定义写法约束","Custom writing constraints"],description:["追加本书或当前短篇需要遵守的写法。","Adds writing requirements for this book or short story."],placeholderHint:["例如：女主说话克制，不使用网络热梗；反转必须在前文有可回看的线索。","For example: Keep the heroine's speech restrained and avoid internet memes. Foreshadow every twist with clues readers can revisit."]},
 "audit.chapter.full|audit.reportStyle":{label:["完整审校报告表达","Full review report style"],description:["调整完整审校的报告表达方式和标准。","Sets how a full review report is written and which standards it follows."]},
 "audit.chapter.full|audit.full.customConstraints":{label:["自定义审校补充要求","Custom review requirements"],description:["追加对完整审校的额外关注点或限制，作为上下文块注入审校过程。留空则不追加。","Adds priorities or limits to the full review. Leave blank to add none."],placeholderHint:["例如：本书每章必须检查伏笔延续性；重点关注主角行动动机的一致性……","For example: Check foreshadowing continuity in every chapter and focus on consistency in the protagonist's motives..."]},
 "audit.chapter.light|audit.reportStyle":{label:["轻审校报告表达","Quick review report style"],description:["调整轻审校结果的表达侧重和判断偏向。","Sets the presentation and assessment priorities of a quick review."]},
 "audit.chapter.light|audit.light.customConstraints":{label:["自定义审校补充要求","Custom review requirements"],description:["追加对轻审校的额外关注点或限制，作为上下文块注入审校过程。留空则不追加。","Adds priorities or limits to the quick review. Leave blank to add none."],placeholderHint:["例如：本书禁用「第一卷」这个说法，出现时视为风格问题；每章必须检查是否有角色口语误用书面语……","For example: Flag the phrase “Volume One” as a style issue, and check whether character dialogue sounds too formal..."]},
 "novel.chapter.writer|writer.tonePreference":{label:["语气与节奏","Tone and pacing"],description:["调整正文语气、节奏和读感倾向。","Adjusts the tone, pacing and reading experience of the manuscript."]},
 "novel.chapter.writer|writer.antiAiRules":{label:["反 AI 味规则","Natural prose rules"],description:["控制空泛表达、重复回顾和模板化句式。","Controls vague prose, repeated recaps and formulaic sentences."]},
 "novel.chapter.writer|writer.endingHookPreference":{label:["章末钩子偏好","Chapter-ending hook preference"],description:["调整章末悬念、决策点、突发变化或压力升级的表达偏好。","Sets how chapter endings present suspense, decisions, sudden changes or rising pressure."]},
 "novel.chapter.writer|writer.pov":{label:["叙事视角","Point of view"],description:["控制正文使用第几人称叙述。","Sets the narrative point of view."],options:{third_limited:["第三人称有限视角","Third-person limited"],third_omniscient:["第三人称全知视角","Third-person omniscient"],first:["第一人称","First person"]}},
 "novel.chapter.writer|writer.antiCliché":{label:["反套路提醒","Avoid common clichés"],description:["启用后，在约束区块追加一段明确避免网文常见套路的说明。","Adds a requirement to avoid common web fiction clichés when enabled."]},
 "novel.chapter.writer|writer.wordCountHint":{label:["全局默认字数提示","Default character count guidance"],description:["当章节任务未指定字数时，用作兜底提示（仅描述性文字，不强制限制）。","Provides guidance when a chapter task has no character count. This is descriptive and does not enforce a limit."],patternHint:["数字 + 单位（如 2000 字、5000 字左右）","Number and unit, such as 2,000 characters or about 5,000 characters"]},
 "novel.chapter.writer|writer.customConstraints":{label:["自定义写法约束","Custom writing constraints"],description:["追加你对这个提示词的额外约束，作为上下文块注入到生成中。留空则不追加。","Adds your requirements to generation context. Leave blank to add none."],placeholderHint:["例如：禁止主角在本书第一卷使用系统能力；每次出现「黑暗」一词时改用「深沉」……","For example: The protagonist must not use system abilities in the first volume. Replace a particular word with your preferred alternative..."]},
 "novel.chapter_editor.rewrite_candidates|chapterEditor.candidateStyle":{label:["候选改写风格","Rewrite candidate style"],description:["调整候选版本之间的差异化方向和表达偏向。","Sets how rewrite candidates differ in direction and expression."]},
 "novel.review.repair|repair.customConstraints":{label:["自定义修文补充要求","Custom revision requirements"],description:["追加对本次修文的额外约束，作为上下文块注入修文过程。留空则不追加。","Adds requirements to this revision. Leave blank to add none."],placeholderHint:["例如：修复时禁止改动对话内容；只允许压缩重复句式，不得引入新信息……","For example: Keep dialogue unchanged. Only shorten repetitive sentences and do not introduce new information..."]},
 "novel.review.patch|patch.customConstraints":{label:["自定义补丁补充要求","Custom local revision requirements"],description:["追加对局部补丁生成的额外约束，作为上下文块注入。留空则不追加。","Adds requirements to local revisions. Leave blank to add none."],placeholderHint:["例如：每个补丁块不得超过 3 句；优先修复节奏问题，结构问题标记但不修……","For example: Limit each patch to three sentences. Fix pacing first and flag structural issues for later..."]},
  "novel.volume.chapter_title_polish|chapterTitle.polishStyle": {
    label: ["标题风格与吸睛要求", "Title style and appeal"],
    description: ["定制章节标题的命名风格、钩子感与表达偏向（支持全局或单本书覆盖）。", "Customize the naming style, hook quality, and expression preferences for chapter titles (globally or per novel)."],
  },
  "novel.volume.chapter_title_polish|chapterTitle.avoidPatterns": {
    label: ["标题避坑与禁用套路", "Title patterns to avoid"],
    description: ["定制需要避开的平淡词、重复句式、剧透禁忌或字数风格要求。", "Specify bland words, repetitive patterns, spoiler limits, or length preferences to avoid."],
  },
};
