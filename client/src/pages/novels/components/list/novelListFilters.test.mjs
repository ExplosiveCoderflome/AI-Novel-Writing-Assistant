import test from "node:test";
import assert from "node:assert/strict";
import { activeSearchDraft, readListFilters, updateListFilters } from "./novelListFilters.ts";

test("switching views retains page and filters, a new search resets page in the same URL", () => {
  const params = new URLSearchParams("page=2&status=draft&sort=progress&writingMode=original&narrativeForm=long_novel&extra=1");
  const switched = updateListFilters(params, { view: "workbench" });
  assert.equal(readListFilters(switched, "shelf").page, 2);
  const searched = updateListFilters(switched, { search: "10%_中文" });
  assert.equal(searched.has("page"), false);
  assert.equal(searched.get("extra"), "1");
  assert.deepEqual(readListFilters(new URLSearchParams(searched.toString()), "shelf"), {
    page: 1, search: "10%_中文", view: "workbench", status: "draft",
    writingMode: "original", narrativeForm: "long_novel", sort: "progress",
  });
  assert.equal(readListFilters(updateListFilters(searched, { search: "all" }), null).search, "all");
});

test("malformed links keep valid defaults and cap searches at the API limit", () => {
  const params = new URLSearchParams({ page: "-3", view: "invalid", status: "bad", search: "字".repeat(121) });
  const filters = readListFilters(params, "workbench");
  assert.equal(filters.view, "workbench");
  assert.equal(filters.page, 1);
  assert.equal(filters.status, "all");
  assert.equal(filters.search.length, 120);
});

test("a draft with trailing spaces only belongs to the current search", () => {
  const draft = { base: "first", value: "first " };
  assert.equal(activeSearchDraft(draft, "first"), "first ");
  assert.equal(activeSearchDraft(draft, "other"), null);
  assert.equal(activeSearchDraft({ ...draft, value: "first word" }, "first"), "first word");
});
