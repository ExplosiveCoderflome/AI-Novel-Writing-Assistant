export default {
  "state": {
    "processing": "AI is working",
    "needs_confirmation": "Waiting for confirmation",
    "paused": "Paused",
    "needs_attention": "Needs attention",
    "completed": "Completed",
    "idle": "Not started"
  },
  "artifact": {
    "book_contract": "Book-wide writing guidelines",
    "story_macro": "Story plan",
    "character_cast": "Characters",
    "volume_strategy": "Volume plan",
    "chapter_task_sheet": "Chapter brief",
    "chapter_draft": "Manuscript",
    "audit_report": "Review",
    "repair_ticket": "Revision",
    "reader_promise": "Reader promises",
    "character_governance_state": "Character state",
    "world_skeleton": "World framework",
    "source_knowledge_pack": "Source material",
    "chapter_retention_contract": "Reader retention plan",
    "continuity_state": "Continuity",
    "rolling_window_review": "Recent chapter review",
    "volume_beat_sheet": "Volume beat sheet",
    "volume_chapter_list": "Volume chapter list"
  },
  "recovery": {
    "retry": "Retry the current step",
    "resume_after_review": "Review the cause, then continue",
    "switch_model": "Switch models and continue",
    "confirm_protected_content": "Confirm which content to protect",
    "manual_repair": "Address the chapter issues first"
  },
  "workerState": {
    "idle": "Idle",
    "queued_waiting_worker": "Waiting to start",
    "leased_starting": "Starting",
    "running_step": "In progress",
    "waiting_gate": "Waiting for confirmation",
    "auto_recovering": "Recovering",
    "cancelled": "Stopped",
    "failed_recoverable": "Waiting for recovery",
    "failed_hard": "Needs attention",
    "succeeded": "Completed"
  },
  "unavailable": "None",
  "untitled": "Untitled novel",
  "noTasks": "No AI Director tasks need your attention.",
  "noProgress": "No progress summary yet",
  "statusSummary": "Updates on this book’s progress will appear here.",
  "continueTask": "Continue",
  "step": "AI Director step",
  "usageStep": "AI usage · {{step}}",
  "autoApproval": "AI approved {{label}}",
  "seconds": "{{seconds, number}} sec",
  "minutes": "{{minutes, number}} min",
  "minutesSeconds": "{{minutes, number}} min {{seconds, number}} sec",
  "inputTokens": "Input {{quantity}}",
  "outputTokens": "Output {{quantity}}",
  "totalTokens": "Total {{tokens}}",
  "totalTime": "Total call time {{duration}}",
  "calls_one": "{{quantity}} call",
  "calls_other": "{{quantity}} calls",
  "tokens_one": "{{quantity}} token",
  "tokens_other": "{{quantity}} tokens",
  "affectedChapters_one": "{{count, number}} chapter affected",
  "affectedChapters_other": "{{count, number}} chapters affected",
  "staleArtifacts_one": "{{count, number}} item needs review",
  "staleArtifacts_other": "{{count, number}} items need review",
  "repairRecords_one": "{{count, number}} revision record",
  "repairRecords_other": "{{count, number}} revision records",
  "newVersions_one": "{{count, number}} item has a new version",
  "newVersions_other": "{{count, number}} items have new versions",
  "records_one": "{{count, number}} record",
  "records_other": "{{count, number}} records",
  "action": {
    "openNovel": "Open novel",
    "continueAfterReplan": "Continue after replanning",
    "confirmDirection": "Confirm book direction",
    "chooseProduction": "Choose how to draft chapters",
    "continueChapters": "Continue writing chapters automatically",
    "confirmContinue": "Confirm and continue",
    "resumeCheckpoint": "Resume from checkpoint",
    "viewFailure": "View failure details",
    "viewPause": "See why this run paused",
    "viewProgress": "View progress",
    "openChapters": "Open chapter writing",
    "viewDetails": "Execution details",
    "pause": "Pause this run",
    "retry": "Retry"
  },
  "headline": {
    "waiting_recovery": "AI Director is waiting to resume",
    "cancelled": "AI Director was cancelled",
    "queued": "AI Director is queued",
    "runningStep": "AI is working on {{label}}",
    "running": "AI is working on this book",
    "waiting_approval": "Waiting for your confirmation",
    "blocked": "AI Director is paused",
    "failed": "AI Director ran into a problem",
    "completed": "AI Director finished the latest run",
    "idle": "No AI Director runs for this book yet"
  },
  "userHeadline": {
    "queued": "This book is in the AI Director queue",
    "runningStep": "AI is working on {{label}}",
    "running": "AI is working on this book",
    "waiting_approval": "Your confirmation is needed to continue",
    "paused": "AI Director is paused and waiting for your attention",
    "failed": "AI Director ran into a problem",
    "cancelled": "This run has stopped",
    "completed": "AI finished the latest run",
    "idle": "AI Director hasn’t started on this book"
  },
  "detail": {
    "waiting_recovery": "Your progress was saved when the background run stopped. Confirm to resume from the latest checkpoint.",
    "cancelled": "This AI Director task was cancelled.",
    "failed": "Open the run details to see how to resume or retry.",
    "idle": "Start AI Director to get a suggested next step based on this book’s materials."
  },
  "reason": {
    "queued": "The task is queued. You can leave this page.",
    "running": "AI is working on your novel using the current plan.",
    "waiting_approval": "Review the results or affected chapters before confirming.",
    "waiting_recovery": "Your progress was saved. Confirm to continue from the latest checkpoint.",
    "blocked": "Resolve the issue shown here to continue.",
    "failed": "Review the cause, then retry or open the novel to address it.",
    "completed": "Open the novel to review the results or continue writing.",
    "idle": "Keep writing yourself or let AI Director continue the work."
  },
  "workerDetail": {
    "queued": "The task is queued and will continue when a worker picks it up.",
    "running": "The task is running in the background.",
    "recovering": "The background run was interrupted. It will try to resume from the latest checkpoint.",
    "idle": "No background tasks are queued or running."
  },
  "workerMessage": {
    "queued_waiting_worker": "The task is queued and waiting for a background worker.",
    "leased_starting": "A background worker has picked up the task and is preparing to start.",
    "running_step": "AI Director is working on this book in the background.",
    "auto_recovering": "The worker lost its connection and is resuming from the latest saved progress."
  },
  "command": {
    "confirm_candidate": "Confirm book direction",
    "continue": "Continue AI Director",
    "resume_from_checkpoint": "Resume from checkpoint",
    "retry": "Retry AI Director",
    "takeover": "Take over this book",
    "repair_chapter_titles": "Revise chapter titles",
    "cancel": "Cancel AI Director"
  },
  "node": {
    "candidate_generation": "Generate book directions",
    "candidate_refine": "Refine book direction",
    "candidate_patch": "Revise book direction",
    "candidate_title_refine": "Refine the title",
    "novel_create": "Create novel project",
    "takeover_execution": "Take over an existing project",
    "story_macro": "Plan the story",
    "story_macro_phase": "Plan the story",
    "book_contract": "Set book-wide writing guidelines",
    "book_contract_phase": "Set book-wide writing guidelines",
    "world_setup": "Prepare the story world",
    "world_setup_phase": "Prepare the story world",
    "character_setup": "Prepare the cast",
    "character_setup_phase": "Prepare the cast",
    "volume_strategy": "Plan volumes",
    "volume_strategy_phase": "Plan volumes",
    "volume_strategy_volume_generation": "Generate the volume plan",
    "structured_outline": "Plan chapters and writing briefs",
    "structured_outline_phase": "Plan chapters and writing briefs",
    "structured_outline_beat_sheet": "Generate a beat sheet",
    "structured_outline_chapter_list": "Generate a chapter list",
    "structured_outline_chapter_detail_bundle": "Prepare chapter briefs",
    "structured_outline_chapter_sync": "Sync chapter writing resources",
    "book_candidate_generate": "Generate book directions",
    "book_candidate_refine": "Refine book direction",
    "book_candidate_patch": "Revise book direction",
    "book_candidate_title_refine": "Refine the title",
    "book_project_create": "Create novel project",
    "workflow_takeover_execute": "Take over an existing project",
    "story_macro_plan": "Plan the story",
    "book_contract_create": "Set book-wide writing guidelines",
    "character_cast_prepare": "Prepare the cast",
    "volume_strategy_plan": "Plan volumes",
    "chapter_task_sheet_plan": "Plan chapters and writing briefs",
    "chapter_execution": "Write chapters",
    "chapter_execution_node": "Write chapters",
    "chapter_quality_review": "Review chapter quality",
    "chapter_quality_review_node": "Review chapter quality",
    "chapter_repair": "Revise chapter issues",
    "chapter_repair_node": "Revise chapter issues",
    "quality_repair": "Revise chapter quality",
    "chapter_state_commit": "Update chapter state",
    "chapter_state_commit_node": "Update chapter state",
    "payoff_ledger_sync": "Sync foreshadowing and reader promises",
    "payoff_ledger_sync_node": "Sync foreshadowing and reader promises",
    "character_resource_sync": "Sync character states",
    "character_resource_sync_node": "Sync character states",
    "chapter_draft_write": "Draft chapter prose",
    "planner_chapter_plan": "Plan a chapter",
    "novel_chapter_writer": "Draft chapter prose",
    "audit_chapter_light": "Run a basic quality review",
    "audit_chapter_full": "Run a full quality review",
    "novel_review_patch": "Revise selected text",
    "style_detection": "Review writing style",
    "style_rewrite": "Adjust writing style",
    "novel_payoff_ledger_sync": "Sync foreshadowing and reader promises",
    "novel_characterDynamics_chapterExtract": "Sync character developments",
    "novel_character_resource_extract_updates": "Sync character resources",
    "state_snapshot_extract": "Sync chapter state",
    "chapter_draft_repair": "Revise chapter issues",
    "planner_replan": "Revise upcoming chapter plans"
  },
  "runtime": {
    "syncing": "Waiting for the latest progress update",
    "reviewCheckpoint": "Review the current checkpoint to continue.",
    "qualityDebt": "Writing will continue. These issues will be addressed during quality revision.",
    "qualityDebtChapters": "{{chapters}} will be revisited during quality revision. Writing will continue in the meantime.",
    "currentChapter": "Current chapter",
    "qualityBudget": "{{chapter}} · Automatic revisions used: {{repairs}}/1. Replans used for nearby chapters: {{replans}}/1. {{next}}",
    "chapterList_one": "Chapter {{list}}",
    "chapterList_other": "Chapters {{list}}",
    "obligations": "Still to address: {{items}}",
    "background": "Running in the background: {{step}}",
    "directorTask": "AI Director task",
    "waitingReason": "Waiting because: {{reason}}",
    "queued": "Queued: {{count, number}}",
    "running": "In progress: {{count, number}}",
    "worker": "Worker: {{id}}",
    "next": "Next step: {{label}}",
    "reason": "Reason: {{reason}}",
    "canResume": "AI can continue from the latest saved progress.",
    "currentStep": "Current step",
    "status": {
      "running": "In progress",
      "waiting_approval": "Waiting for confirmation",
      "blocked": "Paused",
      "failed": "Failed",
      "completed": "Completed",
      "idle": "Not started"
    },
    "policy": {
      "suggest_only": "Suggest only",
      "run_next_step": "Run the next step",
      "auto_safe_scope": "Continue automatically within the safe scope",
      "run_until_gate": "Continue to the next checkpoint"
    },
    "rootCause": {
      "replan_required": "The chapter’s role conflicts with the plan. Nearby chapters need replanning first.",
      "draft_obligation_unmet": "The draft is ready. Some chapter requirements still need attention.",
      "draft_repair_exhausted": "The draft is ready. An issue still needs attention after automatic revision.",
      "draft_generation_failed": "Drafting failed. Run this chapter again."
    },
    "budgetAction": {
      "auto_patch_repair": "Try a targeted revision first.",
      "auto_rewrite_chapter": "Record the issue for quality revision and wait for a decision.",
      "auto_replan_window": "Follow the replan decision.",
      "defer_and_continue": "Record the issue for quality revision and continue writing."
    },
    "policySource": {
      "global": "Global rules",
      "novel": "Book rules",
      "task_snapshot": "Rules saved at the start of this run",
      "safety": "Safety rule"
    },
    "issueAction": {
      "auto_retry": "Retry automatically",
      "continue_with_warning": "Continue with a warning",
      "pause_for_manual": "Pause for review",
      "fail_task": "End the task"
    },
    "riskAction": {
      "pause": "The run will pause after the current safe checkpoint",
      "quality_debt_recorded": "The issue is recorded for quality revision. Later chapters will continue",
      "notified": "A risk notification was sent",
      "logged": "The risk is recorded. AI Director will assess the next step",
      "continued": "The risk is recorded. AI Director will assess the next step"
    },
    "riskCategory": {
      "planning": "Planning",
      "candidate_confirmation": "Candidate confirmation",
      "chapter_generation": "Chapter drafting",
      "chapter_acceptance": "Chapter acceptance",
      "chapter_repair": "Chapter revision",
      "state_proposal": "State proposal",
      "replan": "Replanning",
      "model_failure": "Model failure",
      "worker_failure": "Worker failure",
      "task_recovery": "Task recovery",
      "protected_content": "Protected manuscript",
      "runtime_safety": "Runtime safety",
      "data_integrity": "Data integrity",
      "unknown": "Other"
    }
  },
  "approval": {
    "risk": {
      "high": "High risk",
      "medium": "Medium risk",
      "low": "Low risk"
    },
    "none": "No automatic approvals",
    "selection": "{{count, number}} approval points, including {{list}}",
    "group": {
      "low_risk_continue": {
        "label": "Low-risk continuation",
        "description": "Continue to the next ready step while keeping existing materials."
      },
      "planning_review": {
        "label": "Plan review",
        "description": "Continue after the cast, volume plan or chapter breakdown has passed review."
      },
      "chapter_execution": {
        "label": "Chapter writing",
        "description": "Start writing the selected chapters or volumes."
      },
      "repair_replan": {
        "label": "Revision and replanning",
        "description": "Continue after low-risk revisions. Review replans and substantial rewrites yourself."
      },
      "rewrite_cleanup": {
        "label": "Clearing material for a rewrite",
        "description": "Regenerating or rewriting clears material in the selected range. Review the scope before authorizing this step."
      }
    },
    "point": {
      "candidate_direction_confirmed": {
        "label": "Continue after confirming a book direction",
        "description": "Let AI create the book and start planning once the direction is confirmed."
      },
      "character_setup_ready": {
        "label": "Continue after cast approval",
        "description": "Let AI plan the volumes after applying the cast."
      },
      "volume_strategy_ready": {
        "label": "Continue after volume approval",
        "description": "Let AI plan chapter pacing and structure once the volume plan and outline are ready."
      },
      "structured_outline_ready": {
        "label": "Continue after chapter planning",
        "description": "Let AI start writing once the selected chapters and their writing materials are ready."
      },
      "chapter_execution_continue": {
        "label": "Continue after a chapter batch",
        "description": "Let AI move to the remaining chapters when a batch finishes."
      },
      "low_risk_quality_repair_continue": {
        "label": "Continue after low-risk revisions",
        "description": "Let AI resume chapter writing when the revision result is explicitly low risk."
      },
      "replan_continue": {
        "label": "Continue after replanning",
        "description": "Replanning changes the next steps. Review its effects before authorizing continuation."
      },
      "rewrite_cleanup_confirmed": {
        "label": "Continue after rewrite confirmation",
        "description": "Let AI continue the rewrite after material in the selected range has been cleared."
      }
    }
  },
  "progress": {
    "summary": "Progress: {{parts}}.",
    "separator": ", ",
    "steps": "steps completed: {{completed, number}}/{{total, number}}",
    "artifacts": "artifact records: {{count, number}}",
    "waiting": "steps awaiting confirmation: {{count, number}}",
    "failed": "failed steps: {{count, number}}",
    "protected": "protected user items: {{count, number}}",
    "stale": "items awaiting review: {{count, number}}",
    "repairs": "revision tasks: {{count, number}}",
    "chapterBreakdown": "Chapters ready to continue: {{continuableChapters, number}}/{{totalChapters, number}}. Planning {{planningPercent, number}}%, quality revision {{qualityRepairPercent, number}}%, overall {{totalPercent, number}}%.",
    "phaseBreakdown": "Planning {{planningPercent, number}}%, chapter writing {{chapterExecutionPercent, number}}%, quality revision {{qualityRepairPercent, number}}%, overall {{totalPercent, number}}%."
  }
} as const;
