export default {
  "tab": {
    "source": "来源素材",
    "strategy": "短剧策略",
    "episodes": "分集台本",
    "quality": "质量问题",
    "characters": "角色",
    "visual": "分镜视频",
    "export": "导出"
  },
  "status": {
    "draft": "素材准备",
    "strategized": "策略已生成",
    "outlined": "分集已生成",
    "scripting": "台本生成中",
    "completed": "已完成",
    "planned": "待生成台本",
    "scripted": "台本已生成",
    "reviewed": "已检查",
    "needs_repair": "需要修复",
    "approved": "已通过",
    "repairable": "建议修复",
    "continue_with_warning": "可继续",
    "blocked": "需处理"
  },
  "strategyField": {
    "positioning": "受众定位",
    "mainPleasureLine": "主爽点线",
    "paywallNote": "付费卡点规划",
    "paywallPlan": "付费卡点计划",
    "emotionCurveNote": "情绪曲线",
    "deviationDeclaration": "改编边界"
  },
  "score": {
    "hook": "开场钩子",
    "density": "信息密度",
    "paywall": "付费卡点",
    "emotion": "情绪曲线",
    "duration": "时长",
    "consistency": "一致性",
    "overall": "综合"
  },
  "progress": {
    "materials": "素材包",
    "strategy": "策略",
    "episodes": "分集",
    "scripts": "台本",
    "quality": "质量"
  },
  "severity": {
    "notice": "提示",
    "low": "轻微",
    "medium": "中等",
    "high": "重要",
    "critical": "严重"
  },
  "track": {
    "counterattack": "逆袭",
    "rebirth_revenge": "重生复仇",
    "war_god": "战神归来",
    "live_in_son": "赘婿",
    "miracle_doctor": "神医",
    "rich_family": "豪门恩怨",
    "sweet_love": "甜宠",
    "hidden_identity": "马甲文"
  },
  "sourceType": {
    "novel_import": "小说导入",
    "original": "原创短剧",
    "text_import": "文本导入"
  },
  "noTrack": "未选择赛道",
  "unsavedEpisode": "本集有未保存的修改。切换分集或标签后可以回来继续编辑。",
  "notice": {
    "episodeTitleRequired": "请填写本集标题。",
    "episodeSaved": "第 {{order}} 集已保存。",
    "saveBeforeAi": "请先保存本集手改，再让 AI 修改台本。",
    "episodeRepaired": "第 {{order}} 集已按质量建议修复。",
    "scriptReady": "第 {{order}} 集台本已生成。",
    "sourceReady": "短剧素材已整理。",
    "strategyReady": "短剧策略已生成。",
    "saveBeforeOutline": "请先保存第 {{order}} 集的修改，再生成前 12 集分集。",
    "outlineReady": "前 12 集分集已生成。",
    "reviewComplete": "第 {{order}} 集质量检查完成。",
    "storyboardReady": "第 {{order}} 集分镜已生成。",
    "videoPromptReady": "镜头 {{order}} 的视频提示词已生成。",
    "videoTaskCreated": "视频任务已创建。",
    "audioTaskCreated": "配音任务已创建。",
    "complianceComplete": "合规预检完成。",
    "nameRequired": "请填写角色名。",
    "characterSaved": "{{name}} 已保存。",
    "characterInLibrary": "{{name}} 已保存到角色库。",
    "characterImported": "角色已导入当前项目。",
    "batchCreated": "批量任务已创建。",
    "keyframeReady": "镜头 {{order}} 的首帧图已生成。",
    "videoTaskRefreshed": "视频任务状态已刷新。",
    "projectCreated": "短剧项目已创建。",
    "trackReady": "已推荐适合的短剧赛道。",
    "novelRequired": "请选择要改编的小说。",
    "ideaRequired": "请填写原创灵感。",
    "textRequired": "请粘贴要整理的文本。",
    "projectTitleRequired": "请先填写短剧项目名。",
    "sourceSuggestions": "素材补充建议已生成。"
  },
  "nextStep": {
    "source": {
      "title": "下一步：整理来源素材",
      "description": "先把小说、灵感或导入文本整理成短剧可用的梗概、节拍、角色和硬事实。",
      "button": "整理素材"
    },
    "strategy": {
      "title": "下一步：生成短剧策略",
      "description": "根据素材和赛道生成受众定位、主爽点线、付费卡点和改编边界。",
      "button": "生成策略"
    },
    "outline": {
      "title": "下一步：生成前 12 集分集",
      "description": "先生成一段可检查的分集大纲，确认钩子、冲突和付费卡点方向。",
      "button": "生成前 12 集"
    },
    "script": {
      "title": "下一步：生成第 {{order}} 集台本",
      "description": "把本集大纲写成可拍摄、对白密集、开场有钩子、结尾有卡点的短剧台本。",
      "button": "生成台本"
    },
    "repair": {
      "title": "下一步：修复第 {{order}} 集质量问题",
      "description": "这集已有质量建议，先按建议修复，避免问题进入分镜和视频提示词。",
      "button": "修复台本"
    },
    "review": {
      "title": "下一步：检查第 {{order}} 集质量",
      "description": "检查黄金 3 秒、信息密度、付费卡点、时长、事实一致和角色一致。",
      "button": "质量检查"
    },
    "storyboard": {
      "title": "下一步：生成第 {{order}} 集分镜",
      "description": "把已通过检查的台本拆成可拍摄镜头，保留角色视觉锚点和动作重点。",
      "button": "生成分镜"
    },
    "videoPrompt": {
      "title": "下一步：生成第 {{order}} 集视频提示词",
      "description": "把一个分镜镜头转换成竖屏视频生成提示词，保留角色、动作和镜头语言。",
      "button": "生成视频提示词"
    },
    "providerTask": {
      "title": "下一步：创建视频生成任务",
      "description": "把已生成的视频提示词提交给当前 provider，后续可在分镜视频页刷新状态。",
      "button": "创建视频任务"
    },
    "export": {
      "title": "下一步：导出短剧资料",
      "description": "导出当前角色、分集、台本、质量结果和后续生产资料，方便继续编辑或交付。",
      "button": "导出 Markdown"
    }
  },
  "wizard": {
    "source": "来源",
    "content": "内容",
    "settings": "规格"
  },
  "compliance": {
    "pass": "合规通过",
    "warn": "合规提醒",
    "block": "合规需修复"
  },
  "notReviewed": "未检查",
  "notScreened": "未预检",
  "batchStatus": {
    "pending": "等待中",
    "running": "执行中",
    "paused": "已暂停",
    "done": "已完成",
    "failed": "有失败项"
  },
  "videoStatus": {
    "prompted": "提示词已生成",
    "superseded": "历史版本",
    "queued": "排队中",
    "running": "生成中",
    "succeeded": "已完成",
    "failed": "失败"
  },
  "price": {
    "perImage": "图片 {{price}}/张",
    "perSecond": "时长 {{price}}/秒",
    "separator": "，",
    "unavailable": "未配置单价"
  },
  "portraitMissing": "未返回角色设计稿。",
  "sourceQuality": {
    "synopsis": "故事梗概",
    "beats": "来源节拍",
    "characters": "角色资源",
    "facts": "硬事实",
    "synopsisReady": "已整理为短剧素材",
    "missingSynopsis": "缺少故事梗概",
    "beatCount_one": "{{count}} 个节拍",
    "beatCount_other": "{{count}} 个节拍",
    "fewBeats_one": "{{count}} 个节拍，可能不足以支撑长集数",
    "fewBeats_other": "{{count}} 个节拍，可能不足以支撑长集数",
    "characterCount_one": "{{count}} 个角色",
    "characterCount_other": "{{count}} 个角色",
    "fewCharacters": "主要角色不足",
    "factCount_one": "{{count}} 条硬事实",
    "factCount_other": "{{count}} 条硬事实",
    "missingFacts": "缺少可约束后续台本的事实",
    "numberedBeat": "节拍 {{order}}"
  },
  "readiness": {
    "ready": "可继续",
    "needs_supplement": "建议补充",
    "needs_rebuild": "建议重整素材"
  },
  "sourceAction": {
    "continue": "继续生成策略",
    "supplement_notes": "先补充说明",
    "rebuild_source_bundle": "补充后重整素材"
  },
  "priority": {
    "low": "低优先级",
    "medium": "中优先级",
    "high": "高优先级"
  }
} as const;
