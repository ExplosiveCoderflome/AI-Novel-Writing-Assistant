export default {
  "state": {
    "processing": "AI 正在处理",
    "needs_confirmation": "等你确认",
    "paused": "已暂停",
    "needs_attention": "出错需处理",
    "completed": "已完成",
    "idle": "未开启"
  },
  "artifact": {
    "book_contract": "书级约定",
    "story_macro": "故事规划",
    "character_cast": "角色",
    "volume_strategy": "分卷",
    "chapter_task_sheet": "任务单",
    "chapter_draft": "正文",
    "audit_report": "审校",
    "repair_ticket": "修复",
    "reader_promise": "读者承诺",
    "character_governance_state": "角色状态",
    "world_skeleton": "世界框架",
    "source_knowledge_pack": "资料包",
    "chapter_retention_contract": "留存约定",
    "continuity_state": "连续性",
    "rolling_window_review": "近期复盘",
    "volume_beat_sheet": "分卷节奏板",
    "volume_chapter_list": "分卷章节列表"
  },
  "recovery": {
    "retry": "重试当前步骤",
    "resume_after_review": "查看原因后继续",
    "switch_model": "切换模型后继续",
    "confirm_protected_content": "确认保护内容边界",
    "manual_repair": "先处理章节问题"
  },
  "workerState": {
    "idle": "未运行",
    "queued_waiting_worker": "等待接手",
    "leased_starting": "正在接手",
    "running_step": "自动推进中",
    "waiting_gate": "等待确认",
    "auto_recovering": "恢复中",
    "cancelled": "已停止",
    "failed_recoverable": "等待恢复",
    "failed_hard": "需要处理",
    "succeeded": "已完成"
  },
  "unavailable": "暂无",
  "untitled": "未命名小说",
  "noTasks": "没有需要你处理的 AI 自动推进任务。",
  "noProgress": "暂无进度摘要",
  "statusSummary": "AI 会在这里汇总本书自动推进的最新状态。",
  "continueTask": "继续处理",
  "step": "AI 推进步骤",
  "usageStep": "AI 用量：{{step}}",
  "autoApproval": "AI 自动确认：{{label}}",
  "seconds": "{{seconds, number}} 秒",
  "minutes": "{{minutes, number}} 分",
  "minutesSeconds": "{{minutes, number}} 分 {{seconds, number}} 秒",
  "inputTokens": "输入 {{quantity}}",
  "outputTokens": "输出 {{quantity}}",
  "totalTokens": "总计 {{tokens}}",
  "totalTime": "累计调用耗时 {{duration}}",
  "calls_one": "{{quantity}} 次调用",
  "calls_other": "{{quantity}} 次调用",
  "tokens_one": "{{quantity}} 个 token",
  "tokens_other": "{{quantity}} 个 token",
  "affectedChapters_one": "{{count, number}} 个章节受影响",
  "affectedChapters_other": "{{count, number}} 个章节受影响",
  "staleArtifacts_one": "{{count, number}} 个产物需复核",
  "staleArtifacts_other": "{{count, number}} 个产物需复核",
  "repairRecords_one": "{{count, number}} 条修复记录",
  "repairRecords_other": "{{count, number}} 条修复记录",
  "newVersions_one": "{{count, number}} 个产物有新版本",
  "newVersions_other": "{{count, number}} 个产物有新版本",
  "records_one": "{{count, number}} 条记录",
  "records_other": "{{count, number}} 条记录",
  "action": {
    "openNovel": "打开小说",
    "continueAfterReplan": "重规划后继续",
    "confirmDirection": "确认书级方向",
    "chooseProduction": "选择正文生产方式",
    "continueChapters": "继续自动执行章节",
    "confirmContinue": "确认并继续",
    "resumeCheckpoint": "从进度点继续",
    "viewFailure": "查看失败原因",
    "viewPause": "查看暂停原因",
    "viewProgress": "查看推进状态",
    "openChapters": "进入章节执行",
    "viewDetails": "执行详情",
    "pause": "暂停推进",
    "retry": "重试"
  },
  "headline": {
    "waiting_recovery": "等待恢复自动导演",
    "cancelled": "自动导演已取消",
    "queued": "AI 自动导演已排队",
    "runningStep": "AI 正在推进：{{label}}",
    "running": "AI 正在推进这本书",
    "waiting_approval": "等待你的确认",
    "blocked": "自动导演已暂停",
    "failed": "自动导演遇到问题",
    "completed": "自动导演完成最近一次推进",
    "idle": "这本书还没有自动导演记录"
  },
  "userHeadline": {
    "queued": "AI 已接到这本书的推进任务",
    "runningStep": "AI 正在处理：{{label}}",
    "running": "AI 正在推进这本书",
    "waiting_approval": "等你确认后继续",
    "paused": "AI 已暂停在可处理的位置",
    "failed": "AI 推进遇到问题",
    "cancelled": "这次自动推进已停止",
    "completed": "AI 完成了最近一次推进",
    "idle": "这本书还没有开启 AI 自动推进"
  },
  "detail": {
    "waiting_recovery": "后台执行中断后保留了进度点，确认恢复后会从最近进展继续。",
    "cancelled": "自动导演任务已取消。",
    "failed": "查看执行详情后可选择恢复或重试。",
    "idle": "可以从 AI 自动导演开始，让系统根据这本书的资产推荐下一步。"
  },
  "reason": {
    "queued": "任务已进入后台队列，你可以离开当前页面。",
    "running": "AI 正在按当前计划推进小说。",
    "waiting_approval": "继续前需要你确认当前阶段的结果或影响范围。",
    "waiting_recovery": "系统保留了最近进度，确认后可以从当前位置继续。",
    "blocked": "继续前需要先处理当前阻塞原因。",
    "failed": "查看原因后可以重试或回到小说页面处理。",
    "completed": "可以进入小说页面查看成果或继续下一段写作。",
    "idle": "可以继续手动创作，也可以让 AI 接管后续推进。"
  },
  "workerDetail": {
    "queued": "任务已排队，后台执行接手后会继续推进。",
    "running": "后台执行正在处理当前任务。",
    "recovering": "后台执行中断后会从最近进度尝试恢复。",
    "idle": "当前没有正在排队或执行的后台动作。"
  },
  "workerMessage": {
    "queued_waiting_worker": "任务已进入后台队列，正在等待后台执行器接手。",
    "leased_starting": "后台执行器正在接手任务，马上会进入实际执行。",
    "running_step": "后台执行器正在推进这本书的自动导演流程。",
    "auto_recovering": "后台执行器连接中断后正在恢复，系统会优先从最近进度继续。"
  },
  "command": {
    "confirm_candidate": "确认开书方向",
    "continue": "继续自动导演",
    "resume_from_checkpoint": "从进度点恢复",
    "retry": "重试自动导演",
    "takeover": "接管这本书",
    "repair_chapter_titles": "修复章节标题",
    "cancel": "取消自动导演"
  },
  "node": {
    "candidate_generation": "生成书级方向",
    "candidate_refine": "细化书级方向",
    "candidate_patch": "修正书级方向",
    "candidate_title_refine": "优化书名",
    "novel_create": "创建小说项目",
    "takeover_execution": "接管已有项目",
    "story_macro": "故事宏观规划",
    "story_macro_phase": "故事宏观规划",
    "book_contract": "书级创作约定",
    "book_contract_phase": "书级创作约定",
    "world_setup": "世界观准备",
    "world_setup_phase": "世界观准备",
    "character_setup": "角色阵容准备",
    "character_setup_phase": "角色阵容准备",
    "volume_strategy": "分卷策略",
    "volume_strategy_phase": "分卷策略",
    "volume_strategy_volume_generation": "生成分卷策略",
    "structured_outline": "拆章与任务单",
    "structured_outline_phase": "拆章与任务单",
    "structured_outline_beat_sheet": "生成节奏板",
    "structured_outline_chapter_list": "生成章节列表",
    "structured_outline_chapter_detail_bundle": "准备章节任务单",
    "structured_outline_chapter_sync": "同步章节执行资源",
    "book_candidate_generate": "生成书级方向",
    "book_candidate_refine": "细化书级方向",
    "book_candidate_patch": "修正书级方向",
    "book_candidate_title_refine": "优化书名",
    "book_project_create": "创建小说项目",
    "workflow_takeover_execute": "接管已有项目",
    "story_macro_plan": "故事宏观规划",
    "book_contract_create": "书级创作约定",
    "character_cast_prepare": "角色阵容准备",
    "volume_strategy_plan": "分卷策略",
    "chapter_task_sheet_plan": "拆章与任务单",
    "chapter_execution": "章节执行流程",
    "chapter_execution_node": "章节执行流程",
    "chapter_quality_review": "章节质量检查",
    "chapter_quality_review_node": "章节质量检查",
    "chapter_repair": "章节问题修复",
    "chapter_repair_node": "章节问题修复",
    "quality_repair": "章节质量修复",
    "chapter_state_commit": "更新章节状态",
    "chapter_state_commit_node": "更新章节状态",
    "payoff_ledger_sync": "同步伏笔与读者承诺",
    "payoff_ledger_sync_node": "同步伏笔与读者承诺",
    "character_resource_sync": "同步角色状态",
    "character_resource_sync_node": "同步角色状态",
    "chapter_draft_write": "章节正文生成",
    "planner_chapter_plan": "章节规划",
    "novel_chapter_writer": "章节正文生成",
    "audit_chapter_light": "基础质量检查",
    "audit_chapter_full": "完整质量检查",
    "novel_review_patch": "局部文本修复",
    "style_detection": "风格检查",
    "style_rewrite": "风格调整",
    "novel_payoff_ledger_sync": "伏笔与读者承诺同步",
    "novel_characterDynamics_chapterExtract": "角色动态同步",
    "novel_character_resource_extract_updates": "角色资源同步",
    "state_snapshot_extract": "章节状态同步",
    "chapter_draft_repair": "章节问题修复",
    "planner_replan": "调整后续章节规划"
  },
  "runtime": {
    "syncing": "等待同步当前推进状态",
    "reviewCheckpoint": "请先处理当前停留点。",
    "qualityDebt": "质量待回收。系统会先继续写后续章节，并在质量修复阶段回收这些问题。",
    "qualityDebtChapters": "质量待回收：{{chapters}}。系统会先继续写后续章节，并在质量修复阶段回收这些问题。",
    "currentChapter": "当前章节",
    "qualityBudget": "{{chapter}}自动处理：本章修复 {{repairs}}/1，窗口重规划 {{replans}}/1。{{next}}",
    "chapterList_one": "第 {{list}} 章",
    "chapterList_other": "第 {{list}} 章",
    "obligations": "仍需处理：{{items}}",
    "background": "后台执行：{{step}}",
    "directorTask": "自动导演任务",
    "waitingReason": "等待原因：{{reason}}",
    "queued": "执行队列：{{count, number}} 个等待",
    "running": "{{count, number}} 个处理中",
    "worker": "执行器：{{id}}",
    "next": "下一步：{{label}}",
    "reason": "推荐原因：{{reason}}",
    "canResume": "AI 可以从当前进度继续处理。",
    "currentStep": "当前步骤",
    "status": {
      "running": "推进中",
      "waiting_approval": "等待确认",
      "blocked": "已暂停",
      "failed": "失败",
      "completed": "已完成",
      "idle": "待开始"
    },
    "policy": {
      "suggest_only": "只给建议",
      "run_next_step": "推进下一步",
      "auto_safe_scope": "安全范围自动推进",
      "run_until_gate": "推进到检查点"
    },
    "rootCause": {
      "replan_required": "当前问题来自章节职责失配，系统需要先调整附近章节安排。",
      "draft_obligation_unmet": "正文已经生成，但仍有本章必须完成的内容没有兑现。",
      "draft_repair_exhausted": "正文已经生成，但自动修复后仍有阻塞问题需要继续处理。",
      "draft_generation_failed": "正文没有成功生成，需要重新执行当前章节。"
    },
    "budgetAction": {
      "auto_patch_repair": "先尝试局部修复",
      "auto_rewrite_chapter": "登记为质量待回收并等待明确处理",
      "auto_replan_window": "按明确的重规划结论处理",
      "defer_and_continue": "登记为质量待回收并继续后续章节"
    },
    "policySource": {
      "global": "全局规则",
      "novel": "本书规则",
      "task_snapshot": "任务启动规则",
      "safety": "安全底线"
    },
    "issueAction": {
      "auto_retry": "自动重试",
      "continue_with_warning": "提醒后继续",
      "pause_for_manual": "暂停处理",
      "fail_task": "结束任务"
    },
    "riskAction": {
      "pause": "将在当前安全节点后暂停",
      "quality_debt_recorded": "已记录质量债，后续章节会继续推进",
      "notified": "已发送风险提醒",
      "logged": "已记录，自动导演会继续判断下一步",
      "continued": "已记录，自动导演会继续判断下一步"
    },
    "riskCategory": {
      "planning": "规划",
      "candidate_confirmation": "候选确认",
      "chapter_generation": "章节生成",
      "chapter_acceptance": "章节验收",
      "chapter_repair": "章节修复",
      "state_proposal": "状态提案",
      "replan": "重规划",
      "model_failure": "模型故障",
      "worker_failure": "执行器故障",
      "task_recovery": "任务恢复",
      "protected_content": "受保护正文",
      "runtime_safety": "运行时安全",
      "data_integrity": "数据完整性",
      "unknown": "其他"
    }
  },
  "approval": {
    "risk": {
      "high": "高风险",
      "medium": "中风险",
      "low": "低风险"
    },
    "none": "不会自动通过审批点",
    "selection": "{{list}} 等 {{count, number}} 项",
    "group": {
      "low_risk_continue": {
        "label": "低风险继续",
        "description": "已准备好的下一步继续推进，不清除资产。"
      },
      "planning_review": {
        "label": "规划类审核",
        "description": "角色准备、卷战略、节奏拆章等规划资产通过后继续。"
      },
      "chapter_execution": {
        "label": "正文执行",
        "description": "章节范围或卷范围进入章节执行。"
      },
      "repair_replan": {
        "label": "修复 / 重规划",
        "description": "低风险修复后继续；重规划和大范围返工建议人工确认。"
      },
      "rewrite_cleanup": {
        "label": "重写清理",
        "description": "重新生成或重写会清理目标范围资产，需谨慎授权。"
      }
    },
    "point": {
      "candidate_direction_confirmed": {
        "label": "候选方向确认后继续",
        "description": "确认书级方向后，允许 AI 继续建书并进入主链。"
      },
      "character_setup_ready": {
        "label": "角色准备通过后继续",
        "description": "角色阵容应用完成后，允许 AI 继续生成卷战略。"
      },
      "volume_strategy_ready": {
        "label": "卷战略通过后继续",
        "description": "卷战略和卷骨架完成后，允许 AI 继续节奏拆章。"
      },
      "structured_outline_ready": {
        "label": "节奏拆章完成后继续",
        "description": "目标范围拆章和章节执行资源准备好后，允许 AI 继续到写作阶段。"
      },
      "chapter_execution_continue": {
        "label": "章节执行批次完成后继续",
        "description": "一个章节批次完成后，允许 AI 继续处理剩余章节。"
      },
      "low_risk_quality_repair_continue": {
        "label": "低风险质量修复后继续",
        "description": "质量修复结果明确为低风险时，允许 AI 继续章节执行。"
      },
      "replan_continue": {
        "label": "重规划处理后继续",
        "description": "重规划会改变后续执行路径，授权前建议先人工确认。"
      },
      "rewrite_cleanup_confirmed": {
        "label": "重新生成 / 重写确认后继续",
        "description": "目标范围资产清理后，允许 AI 继续重写流程。"
      }
    }
  },
  "progress": {
    "summary": "进展：{{parts}}。",
    "separator": "，",
    "steps": "{{completed, number}}/{{total, number}} 个步骤完成",
    "artifacts": "{{count, number}} 个产物记录",
    "waiting": "{{count, number}} 个步骤待确认",
    "failed": "{{count, number}} 个步骤失败",
    "protected": "{{count, number}} 个用户内容受保护",
    "stale": "{{count, number}} 个产物需确认",
    "repairs": "{{count, number}} 个修复任务",
    "chapterBreakdown": "章节进度 {{continuableChapters, number}}/{{totalChapters, number}}，规划 {{planningPercent, number}}%，质量修复 {{qualityRepairPercent, number}}%，综合进度 {{totalPercent, number}}%。",
    "phaseBreakdown": "规划 {{planningPercent, number}}%，章节执行 {{chapterExecutionPercent, number}}%，质量修复 {{qualityRepairPercent, number}}%，综合进度 {{totalPercent, number}}%。"
  }
} as const;
