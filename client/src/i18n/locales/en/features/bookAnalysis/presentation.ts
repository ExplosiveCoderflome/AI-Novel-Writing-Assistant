export default {
  statuses:{draft:"Draft",queued:"Queued",running:"Running",succeeded:"Succeeded",failed:"Failed",cancelled:"Cancelled",archived:"Archived",idle:"Pending"},
  stages:{loading_cache:"Looking for reusable results",preparing_notes:"Preparing analysis material",reducing_notes:"Merging stage notes",generating_overview:"Generating overview",generating_sections:"Generating analysis sections"},
  unavailable:"Unavailable",
} as const;
