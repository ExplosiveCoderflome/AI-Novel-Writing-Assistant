export default {
  statuses:{queued:"等待开始",running:"推进中",waiting_gate:"等待确认",paused:"暂停中",completed:"已完成",failed:"需要处理",cancelled:"已取消"},
  drivers:{auto:"全自动推进",assisted:"按阶段确认（半自动）"},
  sourceActionRequired:"当前动作需要从来源页处理。",
} as const;
