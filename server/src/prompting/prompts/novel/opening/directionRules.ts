import type { PromptSlotDefReplace } from "../../../slots/slotTypes";

export const directionPairRules: PromptSlotDefReplace[] = [
  {
    key: "directions.fork", label: "从哪里拉开差异", kind: "replace", maxLength: 3000,
    description: "决定两条路线优先在哪些地方走向不同，例如主角想得到什么、愿意付出什么代价。",
    default: "从本次想法中找出最影响整本书的一处互斥分岔，给出两种无法合并进同一本书的答案。遵守作者亲自指定或修改的硬约束；若输入包含雷达默认示范开场或配角，两条路线可各自改写开场事件、核心对手与读者期待，至少在核心矛盾、主角代价、推进循环、情绪调性中拉开两项，绝不能做成“A 偏领地建设、B 偏伙伴招募”这种只是侧重略有不同的同源变体。",
  },
  {
    key: "directions.choice", label: "怎样一句话说清方向", kind: "replace", maxLength: 3000,
    description: "决定作者并排看两条方向时，第一眼会读到什么。",
    default: "choice 用一句话说清选这条会写什么、放弃什么，尽量用 14 至 30 个字，脱离书名和标签也能一眼看出与另一案的区别。把主角反复采取的行动、主要对手、每轮成败的代价与读者期待写入 engine。",
  },
  {
    key: "directions.contrastCheck", label: "怎样判断两条路线足够不同", kind: "replace", maxLength: 3000,
    description: "写下两条路线太像时，AI 应该重新比较什么。",
    default: "把 A 和 B 试着拼成同一本书的第一卷和第二卷：如果两案几乎不产生剧情冲突、主角既能走 A 又能顺带走 B，或者只是同义改写同一套行动与回报循环，说明分岔失败，必须重选真正互斥的路线。",
  },
];

export const candidateExpansionRules: PromptSlotDefReplace[] = [
  {
    key: "candidates.conflict", label: "主角选择与核心冲突", kind: "replace", maxLength: 3000,
    description: "决定同一个主角在两套完整方案里遇到什么阻力、做出怎样的选择。",
    default: "沿各自已定的路线展开，写出主角为达成目标必须做出的互斥选择、完全不同的长期对手以及必须承担的代价。不要把两套方案写回同一场示范开局或同一套角色关系。",
  },
  {
    key: "candidates.progression", label: "开篇与后续推进", kind: "replace", maxLength: 3000,
    description: "决定两套方案如何从第一场选择开始，持续带给读者不同的期待。",
    default: "让开篇事件就体现本路线独有的分岔与读者期待。说明主角之后会反复面对什么挑战、每轮成败会带来什么新局面，以及这怎样导向不同的终局方向。两案的开篇悬念、推进循环与情绪调性都应明显区分。",
  },
  {
    key: "candidates.contrastCheck", label: "完整方案的对照标准", kind: "replace", maxLength: 3000,
    description: "决定读者比较两套全文时，哪些细节最能看出差别。",
    default: "隐去书名和读感标签再读两套梗概：如果两案能无冲突地合并成同一本书，或关键冲突与推进循环只是近义词替换，必须把撞车的那一套按其已定路线彻底重写。读感标签应来自写出的故事。",
  },
];
