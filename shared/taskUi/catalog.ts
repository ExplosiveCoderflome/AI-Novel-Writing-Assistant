export type TaskDisplayPair=readonly [string,string];

export const taskSteps={
  book_analysis:[
    ["queued","排队","Queued"],["preparing_notes","提取笔记","Extracting notes"],
    ["generating_sections","生成章节","Generating analysis sections"],["finalizing","收尾","Finalizing"],
  ],
  novel_pipeline:[
    ["queued","排队","Queued"],["generating_chapters","生成章节","Writing chapters"],
    ["reviewing","审校","Reviewing"],["repairing","修复","Revising"],["finalizing","收尾","Finalizing"],
  ],
  knowledge_document:[
    ["queued","排队","Queued"],["loading_source","读取文档","Reading the document"],
    ["chunking","切分分块","Preparing document passages"],["embedding","生成向量","Building the semantic index"],
    ["ensuring_collection","校验集合","Checking the knowledge index"],["deleting_existing","清理旧索引","Clearing the previous index"],
    ["upserting_vectors","写入向量库","Saving the search index"],["writing_metadata","写入元数据","Saving index details"],
    ["completed","完成","Completed"],
  ],
  image_generation:[
    ["queued","排队","Queued"],["submitting","提交请求","Submitting the request"],
    ["generating","生成图片","Generating the image"],["saving_assets","保存素材","Saving assets"],["finalizing","收尾","Finalizing"],
  ],
  style_extraction:[
    ["queued","排队","Queued"],["extracting_features","提取写法特征","Extracting writing style features"],
    ["building_profile","整理保留策略","Preparing retention preferences"],["saving_profile","自动保存写法","Saving the writing style"],
    ["finalizing","收尾","Finalizing"],
  ],
  novel_workflow:[
    ["project_setup","项目设定","Project setup"],["auto_director","自动导演","AI Director"],
    ["story_macro","故事宏观规划","Overall story plan"],["character_setup","角色准备","Character preparation"],
    ["volume_strategy","卷战略 / 卷骨架","Volume strategy and structure"],["structured_outline","节奏 / 拆章","Pacing and chapter planning"],
    ["chapter_execution","章节执行","Chapter writing"],["quality_repair","质量修复","Quality revision"],
  ],
} as const;

export const recoveryCopy={
  "failed.knowledge_document":["建议检查知识文档版本、分块结果、向量模型和共享 RAG 队列占用情况后再重试。","Check the document version, passages, embedding model and indexing queue on the source page before retrying."],
  "failed.agent_run":["建议先查看最后失败步骤、相关审批状态和对应资源上下文，再决定是否重试。","Review the failed step, approval status and related resources on the source page before deciding whether to retry."],
  "failed.novel_workflow":["建议从最近检查点恢复，优先检查当前阶段资产是否完整、模型是否超时以及恢复目标页是否可重新打开。","Check the stage assets, model availability and source page, then resume from the latest checkpoint there."],
  "failed.novel_pipeline":["建议检查模型配置、章节上下文和最近一次生成日志后再重试。","Check model settings, chapter context and the latest generation log on the source page before retrying."],
  "failed.book_analysis":["建议检查原始文档质量、模型可用性和拆书分段结果后再重试。","Check the source document, model availability and analysis sections on the source page before retrying."],
  "failed.style_extraction":["建议检查参考文本是否完整、模型是否可用，以及当前保留策略是否适合自动保存后再重试。","Check the reference text, model availability and retention preferences on the source page before retrying."],
  "failed.image_generation":["建议检查提示词、模型配置和目标资源状态后再重试。","Check the prompt, model settings and target resource on the source page before retrying."],
  "approval.novel_workflow":["当前小说主流程已推进到安全检查点，点继续即可回到对应阶段页恢复创作。","The novel is at a safe checkpoint. Return to the source stage to continue writing."],
  "approval.general":["当前任务正在等待审批，先处理审批后才能继续执行。","Handle the pending approval on the source page to continue."],
  "running":["当前任务仍在执行中，建议先等待完成或查看实时轨迹。","The task is running. Wait for it to finish or view its live activity."],
  "queued.knowledge_document":["当前知识库索引仍在共享 RAG 队列中，建议确认 worker 是否被更早的任务占满。","Knowledge indexing is queued while earlier jobs use shared processing resources."],
  "queued.style_extraction":["当前写法提取任务仍在排队，建议先到任务中心查看进度，稍后会自动保存结果。","Writing style extraction is queued. View progress in Run History; the result is saved automatically."],
  "queued.general":["当前任务仍在排队，建议确认工作线程和模型服务是否可用。","The task is queued. Check processing and model availability if it does not start."],
  "cancelled.knowledge_document":["当前知识库索引已取消，如需继续可重新提交索引任务。","Knowledge indexing was cancelled. Submit it again from the source page when needed."],
  "cancelled.novel_workflow":["当前小说主流程已取消，如需继续，可从最近检查点恢复。","The novel workflow was cancelled. Resume from the latest checkpoint on its source page when needed."],
  "cancelled.style_extraction":["当前写法提取任务已取消，如仍需生成这套写法，可重新提交参考文本。","Writing style extraction was cancelled. Submit the reference text again from the source page when needed."],
  "cancelled.general":["当前任务已取消，如仍需继续，可重新发起或执行重试。","The task was cancelled. Return to its source page to start again or retry."],
  "none":["当前无需恢复操作。","No recovery action is needed."],
} as const satisfies Record<string,TaskDisplayPair>;

export const recoveryZhDisplayOverrides:Partial<Record<keyof typeof recoveryCopy,string>>={
  "approval.novel_workflow":"小说流程停在安全检查点，请回到对应阶段页继续创作。",
  "queued.style_extraction":"写法提取任务仍在排队，可在运行记录查看进度；完成后会自动保存结果。",
};
