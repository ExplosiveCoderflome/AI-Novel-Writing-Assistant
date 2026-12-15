export default {
  statuses:{draft:"草稿",queued:"排队中",running:"运行中",succeeded:"成功",failed:"失败",cancelled:"已取消",archived:"已归档",idle:"待处理"},
  stages:{loading_cache:"查找可复用结果",preparing_notes:"准备分析资料",reducing_notes:"归并阶段笔记",generating_overview:"生成总览",generating_sections:"生成拆书小节"},
  unavailable:"暂无",
} as const;
