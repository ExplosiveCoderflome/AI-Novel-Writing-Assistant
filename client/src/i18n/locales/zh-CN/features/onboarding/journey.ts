export default {
  "setupDescription": "只需要一个可用文本模型，系统会自动准备整条创作链的任务路由。",
  "setupReason": "自动导演、正文生成和审校都需要稳定的模型连接。",
  "setupAction": "快捷配置模型",
  "ideaDescription": "不需要先写大纲，AI 会整理出两套完整方向供你选择。",
  "ideaReason": "先确认值得继续写的整书方向，比填写大量专业设定更重要。",
  "ideaAction": "让 AI 带我开始",
  "chooseDirection": "选择整书方向",
  "viewDirectionProgress": "查看方向生成进度",
  "directionDescription": "方向完成后，你只需要从两套方案中选择一套。",
  "directionReason": "这个选择会确定主角、核心冲突和整本书的主要阅读期待。",
  "productionDescription": "简易创作会持续写完整本书；专业创作会进入完整可编辑工作台。",
  "productionReason": "故事、角色和卷章资源都已准备好，正文尚未启动。",
  "chooseProduction": "选择生产方式",
  "chapterPause": "查看安全暂停原因，处理后即可继续。",
  "chapterWriting": "正文完成并通过审校后，就会开放阅读。",
  "chapterRecovery": "从当前检查点恢复会保留已保存的规划和正文。",
  "chapterDraftReason": "正在生成的正文不会提前展示，避免你读到尚未稳定的版本。",
  "viewAndResume": "查看并恢复",
  "viewShelf": "查看章节书架",
  "reviewRecovery": "查看当前任务的恢复建议。",
  "prepareDescription": "系统正在准备故事、角色和卷章规划。",
  "prepareRecovery": "从当前检查点恢复即可，不需要重新创建小说。",
  "prepareReason": "这些资源会直接驱动后续章节，不需要你逐项审核。",
  "viewPreparation": "查看准备进度",
  "continueDescription": "项目可继续推进，进入工作台准备或生成首章正文。",
  "continueReason": "第一章成稿后，你就跑通了从灵感到正文的完整链路。",
  "openShelf": "打开章节书架",
  "continueProject": "继续当前项目",
  "readableDescription": "《{{title}}》形成可读成稿，从灵感到正文的完整流程顺利跑通。",
  "readableReason": "接下来可以继续观察整书生产，或进入工作台完善后续内容。",
  "readChapter": "阅读第一章",
  "providerReady": "{{provider}} · 可用",
  "modelName": "模型 · {{model}}",
  "modelReady": "模型 · 可用",
  "bookTitle": "《{{title}}》",
  "preparingMaterials": "开书资源正在准备",
  "simple": "简易创作",
  "professional": "专业创作",
  "readableChapter": "《{{title}}》可阅读",
  "milestones": {
    "environment": {
      "title": "创作环境",
      "description": "配置一个能完成规划、正文和审校的文本模型。"
    },
    "idea_direction": {
      "title": "灵感与方向",
      "description": "写下一句话灵感，并从 AI 给出的方向中选择一套。"
    },
    "preparation": {
      "title": "开书准备",
      "description": "AI 准备故事、世界、角色、卷章规划和执行资源。"
    },
    "production_choice": {
      "title": "生产方式",
      "description": "选择 AI 持续写完整本书，或进入专业工作台。"
    },
    "first_chapter": {
      "title": "首章成稿",
      "description": "等待第一章完成后，打开正文开始阅读。"
    }
  },
  "enhancements": {
    "knowledge": {
      "title": "知识库",
      "description": "需要参考资料或长期设定时再启用，不影响开始创作。"
    },
    "style": {
      "title": "写法引擎",
      "description": "有明确文风样本后再提取写法，首章创作无需等待这项配置。"
    },
    "image": {
      "title": "图像能力",
      "description": "需要封面或角色图时再配置图像模型。"
    }
  }
} as const;
