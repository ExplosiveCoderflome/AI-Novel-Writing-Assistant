const CONTEXT_GROUP_LABELS: Record<string, string> = {
  idea_seed: "起始想法",
  story_input: "故事想法",
  macro_constraints: "全书主线与约束",
  protagonist_anchor: "主角设定",
  output_policy: "输出要求",
  volume_count_guidance: "分卷数量要求",
  existing_volume_window: "已规划的相邻卷",
  guidance: "作者补充要求",
  strategy_context: "分卷策略",
  chapter_budget: "章节数量安排",
  target_volume: "当前卷",
  target_chapter_count: "目标章数",
  target_beat_contract: "当前节奏段的任务",
  beat_context_window: "相邻节奏段",
  previous_beat_chapters: "上一节奏段的章节",
  preserved_beat_chapters: "需保留的章节",
  adjacent_volumes: "相邻卷",
  soft_future_summary: "后续故事走向",
  chapter_neighbors: "相邻章节",
  chapter_detail_draft: "本章安排草稿",
  recent_execution_contracts: "近期章节的写作要求",
  target_beat_sheet: "当前卷的节奏安排",
  project_context: "开书设置",
  preset_hints: "方向调整偏好",
  freeform_feedback: "本轮修改要求",
  latest_batch: "上一轮方案",
  writing_platform: "目标平台写法",
  creation_intent: "创作意图",
  creation_reference: "参考创作约定",
  production_foundation: "创作底座",
  short_story_plan: "短篇计划",
  short_story_continuity: "短篇连续性",
  book_style: "本书写法",
  book_goal: "全书目标",
  whole_book_direction: "全书方向与路线",
  book_contract: "书级合约",
  chapter_boundary: "章节边界",
  chapter_mission: "章节任务",
  completed_milestones: "近期已完成事项参考",
  character_dynamics: "角色关系动态",
  character_hard_facts: "角色硬事实",
  character_resource_context: "角色资源状态",
  continuation_constraints: "续写约束",
  adaptation_carryover: "参考创作承接",
  custom_slot: "自定义约束",
  historical_issues: "历史审校问题",
  incremental_round_context: "增量生成轮次",
  local_state: "当前局面",
  narrative_progress_hint: "叙事进度提示",
  obligation_contract: "本章义务合约",
  open_conflicts: "开放冲突",
  opening_constraints: "开篇约束",
  participant_subset: "出场角色子集",
  payoff_directives: "伏笔操作指令",
  payoff_ledger: "伏笔台账",
  previous_chapter_hook: "上一章钩子",
  previous_chapter_tail: "上一章结尾",
  rag_context: "检索补充",
  reader_experience: "读者体验合同",
  recent_chapters: "近期章节摘要",
  repair_boundaries: "修文范围约束",
  repair_issues: "修文问题清单",
  state_goal: "状态与目标",
  story_macro: "宏观故事架构",
  structure_obligations: "结构义务",
  style_contract: "风格合约",
  author_preferences: "已确认作者偏好",
  distant_prose_evidence: "远期关键线索原文回读",
  character_epistemic_boundaries: "当前章人物认知边界",
  timeline_context: "时间线",
  volume_window: "卷级窗口",
  world_rules: "世界规则",
  world_slice: "世界片段",
};

export function formatContextGroupLabel(group: string): string {
  return CONTEXT_GROUP_LABELS[group] ?? group;
}

export function resolveContextGroupLabel(keyOrId: string): string | null {
  const normalized = keyOrId.trim();
  if (!normalized) {
    return null;
  }
  if (CONTEXT_GROUP_LABELS[normalized]) {
    return CONTEXT_GROUP_LABELS[normalized];
  }
  for (const [key, label] of Object.entries(CONTEXT_GROUP_LABELS)) {
    if (normalized.includes(key)) {
      return label;
    }
  }
  return null;
}
