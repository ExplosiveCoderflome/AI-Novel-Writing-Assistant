export default {
  statuses:{queued:"Waiting to start",running:"In progress",waiting_gate:"Awaiting confirmation",paused:"Paused",completed:"Completed",failed:"Needs attention",cancelled:"Cancelled"},
  drivers:{auto:"Fully automatic",assisted:"Confirm each stage (assisted)"},
  sourceActionRequired:"Use the source page to perform this action.",
} as const;
