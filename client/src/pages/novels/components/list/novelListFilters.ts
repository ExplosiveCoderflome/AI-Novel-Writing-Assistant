export const SEARCH_LIMIT = 120;

export function activeSearchDraft(draft: { base: string; value: string } | null, search: string) {
  return draft?.base === search ? draft.value : null;
}

function option<T extends string>(value: string | null, options: readonly T[], fallback: T): T {
  return options.find(item => item === value) ?? fallback;
}

export function readListFilters(params: URLSearchParams, savedView: string | null) {
  const page = Number(params.get("page"));
  return {
    view: option(params.get("view"), ["shelf", "workbench"] as const, savedView === "workbench" ? "workbench" : "shelf"),
    status: option(params.get("status"), ["all", "draft", "published"] as const, "all"),
    writingMode: option(params.get("writingMode"), ["all", "original", "continuation"] as const, "all"),
    narrativeForm: option(params.get("narrativeForm"), ["all", "long_novel", "short_story"] as const, "all"),
    sort: option(params.get("sort"), ["updated", "created", "progress"] as const, "updated"),
    page: Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1,
    search: (params.get("search") ?? "").trim().slice(0, SEARCH_LIMIT),
  };
}

export type ListFilters = ReturnType<typeof readListFilters>;

export function updateListFilters(params: URLSearchParams, patch: Partial<ListFilters>) {
  const next = new URLSearchParams(params);
  if (Object.keys(patch).some(key => key !== "view" && key !== "page")) next.delete("page");
  for (const [key, value] of Object.entries(patch)) {
    if (value === "" || (key === "page" && value === 1) || (key === "sort" && value === "updated")
        || (key !== "search" && value === "all")) next.delete(key);
    else next.set(key, String(value));
  }
  return next;
}
