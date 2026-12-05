export default {
  "issuePolicy": {
    "entries": {
      "planning": {
        "prerequisite_missing": {
          "label": "前置创作资料缺失"
        },
        "volume_strategy_high_risk": {
          "label": "卷战略风险过高"
        },
        "execution_contract_invalid": {
          "label": "章节执行合同不可用"
        },
        "route_window_unavailable": {
          "label": "后续章节路线未准备好"
        }
      },
      "generation": {
        "empty_content": {
          "label": "模型未返回正文"
        },
        "output_unusable": {
          "label": "正文结果不可保存",
          "lockedReason": "没有可用正文时不能继续推进。"
        },
        "runtime_failed": {
          "label": "章节运行失败"
        }
      },
      "quality": {
        "chapter_below_threshold": {
          "label": "章节质量分未达标",
          "lockedReason": "全书模式会把局部章节质量债记录后继续。"
        },
        "acceptance_unavailable": {
          "label": "章节接收检查不可用",
          "lockedReason": "全书模式会保留可用正文并安排后续复查。"
        },
        "obligation_gap": {
          "label": "本章义务仍有缺口",
          "lockedReason": "全书模式会把局部义务缺口作为质量债继续。"
        },
        "local_repair_failed": {
          "label": "局部修复未安全应用",
          "lockedReason": "全书模式已有可用正文时会记录质量债并继续。"
        },
        "local_replan_failed": {
          "label": "后续章节调整失败",
          "lockedReason": "当前章节已有可用正文时保留质量债并继续。"
        },
        "loop_exhausted": {
          "label": "同类质量修复已耗尽"
        },
        "replan_required": {
          "label": "后续章节必须重规划",
          "lockedReason": "明确重规划必须在安全节点暂停。"
        },
        "replan_loop": {
          "label": "重规划重复循环"
        }
      },
      "runtime": {
        "model_unavailable": {
          "label": "创作模型不可用"
        },
        "service_unavailable": {
          "label": "创作服务暂时不可用"
        },
        "token_budget_exceeded": {
          "label": "AI 用量异常",
          "lockedReason": "异常用量必须先停止检查。"
        },
        "protected_content": {
          "label": "操作可能覆盖受保护内容",
          "lockedReason": "用户保护内容必须人工确认。"
        },
        "data_integrity": {
          "label": "运行数据完整性风险",
          "lockedReason": "数据完整性风险不可自动放行。"
        },
        "persistence_failed": {
          "label": "关键创作结果保存失败",
          "lockedReason": "无法确认保存结果时必须终止当前任务。"
        },
        "worker_stale": {
          "label": "后台执行失去响应"
        },
        "background_prefetch_failed": {
          "label": "下一章后台预取失败",
          "lockedReason": "正式执行时会重新准备，不阻断当前章节。"
        },
        "unclassified": {
          "label": "尚未识别的运行问题"
        }
      }
    },
    "presets": {
      "finish_full_book": {
        "name": "优先完成整本书",
        "description": "局部问题处理一次后保留正文并继续，统一留到后续优化。"
      },
      "quality_first": {
        "name": "质量优先",
        "description": "局部问题处理一次后仍未解决会暂停，等待你确认后再继续。"
      },
      "fast_draft": {
        "name": "快速成稿（省用量）",
        "description": "跳过重复规划复核，仅在明显硬伤或质量分低于阈值时触发修文，大幅降低每章 Token 消耗。"
      }
    },
    "actions": {
      "global": {
        "auto_retry": "自动重试",
        "continue_with_warning": "记录提醒并继续",
        "pause_for_manual": "暂停等待处理",
        "fail_task": "结束当前任务"
      },
      "novel": {
        "auto_retry": "自动重试",
        "continue_with_warning": "提醒后继续",
        "pause_for_manual": "暂停处理",
        "fail_task": "结束任务"
      }
    },
    "categories": {
      "planning": "规划",
      "generation": "生成",
      "quality": "质量",
      "runtime": "运行"
    },
    "saveRules": "保存问题处理规则"
  }
} as const;
