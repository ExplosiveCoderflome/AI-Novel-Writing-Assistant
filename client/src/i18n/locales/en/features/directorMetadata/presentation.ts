export default {
  "issuePolicy": {
    "entries": {
      "planning": {
        "prerequisite_missing": {
          "label": "Creative prerequisites missing"
        },
        "volume_strategy_high_risk": {
          "label": "High risk in volume strategy"
        },
        "execution_contract_invalid": {
          "label": "Chapter execution contract unavailable"
        },
        "route_window_unavailable": {
          "label": "Upcoming chapter route not ready"
        }
      },
      "generation": {
        "empty_content": {
          "label": "Model returned no chapter text"
        },
        "output_unusable": {
          "label": "Chapter result cannot be saved",
          "lockedReason": "Writing cannot continue without usable text."
        },
        "runtime_failed": {
          "label": "Chapter execution failed"
        }
      },
      "quality": {
        "chapter_below_threshold": {
          "label": "Chapter quality below target",
          "lockedReason": "Full book mode records local chapter quality debt and continues."
        },
        "acceptance_unavailable": {
          "label": "Chapter acceptance check unavailable",
          "lockedReason": "Full book mode keeps usable text and schedules a later review."
        },
        "obligation_gap": {
          "label": "Chapter obligations remain unmet",
          "lockedReason": "Full book mode records local obligation gaps as quality debt and continues."
        },
        "local_repair_failed": {
          "label": "Local repair was not safely applied",
          "lockedReason": "Full book mode records quality debt and continues when usable text is available."
        },
        "local_replan_failed": {
          "label": "Upcoming chapter adjustment failed",
          "lockedReason": "Usable text for the current chapter is kept, with quality debt recorded, and writing continues."
        },
        "loop_exhausted": {
          "label": "Retries for the same quality issue exhausted"
        },
        "replan_required": {
          "label": "Upcoming chapters require replanning",
          "lockedReason": "An explicit replanning requirement must pause at a safe checkpoint."
        },
        "replan_loop": {
          "label": "Repeated replanning loop"
        }
      },
      "runtime": {
        "model_unavailable": {
          "label": "Writing model unavailable"
        },
        "service_unavailable": {
          "label": "Writing service temporarily unavailable"
        },
        "token_budget_exceeded": {
          "label": "Unusual AI usage",
          "lockedReason": "Stop and inspect unusual usage before continuing."
        },
        "protected_content": {
          "label": "Operation may overwrite protected content",
          "lockedReason": "User confirmation is required for protected content."
        },
        "data_integrity": {
          "label": "Runtime data integrity risk",
          "lockedReason": "Data integrity risks cannot be cleared automatically."
        },
        "persistence_failed": {
          "label": "Important writing results could not be saved",
          "lockedReason": "The current task must end when saved results cannot be confirmed."
        },
        "worker_stale": {
          "label": "Background execution is unresponsive"
        },
        "background_prefetch_failed": {
          "label": "Next chapter background preparation failed",
          "lockedReason": "The chapter will be prepared again during execution; the current chapter can continue."
        },
        "unclassified": {
          "label": "Unclassified runtime issue"
        }
      }
    },
    "presets": {
      "finish_full_book": {
        "name": "Finish the full book first",
        "description": "After one attempt at a local issue, keep the text and continue. Leave remaining improvements for later."
      },
      "quality_first": {
        "name": "Quality first",
        "description": "If a local issue remains after one attempt, pause for your review before continuing."
      },
      "fast_draft": {
        "name": "Fast draft (token saver)",
        "description": "Skip redundant pre-write contract re-checks and run automatic patches only for severe issues or low scores to cut token usage."
      }
    },
    "actions": {
      "global": {
        "auto_retry": "Retry automatically",
        "continue_with_warning": "Continue with a warning",
        "pause_for_manual": "Pause for review",
        "fail_task": "End task"
      },
      "novel": {
        "auto_retry": "Retry automatically",
        "continue_with_warning": "Continue with a warning",
        "pause_for_manual": "Pause for review",
        "fail_task": "End task"
      }
    },
    "categories": {
      "planning": "Planning",
      "generation": "Generation",
      "quality": "Quality",
      "runtime": "Runtime"
    },
    "saveRules": "Save issue handling rules"
  }
} as const;
