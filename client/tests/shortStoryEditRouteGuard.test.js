import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  resolveNovelEditTarget,
  shouldMountNovelWorkspaceRail,
  shouldQueryLongFormWorkspaceRailData,
} from "../src/components/layout/novelWorkspaceRailPolicy.ts";
import { getNovelWorkspaceHref } from "../src/lib/novelRoutes.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientSrcDir = path.resolve(__dirname, "../src");

function readClientSrc(relativePath) {
  return fs.readFileSync(path.join(clientSrcDir, relativePath), "utf8");
}

test("a failed or empty detail request cannot open the long-form editor (#750)", () => {
  assert.equal(resolveNovelEditTarget(undefined), "unavailable");
  assert.equal(resolveNovelEditTarget(null), "unavailable");
  assert.equal(resolveNovelEditTarget({ narrativeForm: "short_story" }), "story");
  assert.equal(resolveNovelEditTarget({ narrativeForm: "long_novel" }), "editor");
  assert.equal(resolveNovelEditTarget({ narrativeForm: null }), "editor");
});

test("workspace rail policy holds mounting on /edit until detail confirms a long-form novel (#750)", () => {
  // Fresh /novels/:id/edit load while novel detail is still pending: do not mount rail yet.
  assert.equal(
    shouldMountNovelWorkspaceRail({
      hasWorkspaceRoute: true,
      isEditRoute: true,
      isDetailResolved: false,
      narrativeForm: undefined,
    }),
    false,
  );

  // Resolved short story on /edit: never mount long-form workspace rail.
  assert.equal(
    shouldMountNovelWorkspaceRail({
      hasWorkspaceRoute: true,
      isEditRoute: true,
      isDetailResolved: true,
      narrativeForm: "short_story",
    }),
    false,
  );

  // Resolved long-form novel (explicit "novel" or legacy null/undefined): mount rail.
  assert.equal(
    shouldMountNovelWorkspaceRail({
      hasWorkspaceRoute: true,
      isEditRoute: true,
      isDetailResolved: true,
      narrativeForm: "novel",
    }),
    true,
  );
  assert.equal(
    shouldMountNovelWorkspaceRail({
      hasWorkspaceRoute: true,
      isEditRoute: true,
      isDetailResolved: true,
      narrativeForm: null,
    }),
    true,
  );

  // Non-workspace route: never mount rail.
  assert.equal(
    shouldMountNovelWorkspaceRail({
      hasWorkspaceRoute: false,
      isEditRoute: false,
      isDetailResolved: true,
      narrativeForm: "novel",
    }),
    false,
  );

  // Chapter route stays recognized for long-form novels, but blocked for short_story.
  assert.equal(
    shouldMountNovelWorkspaceRail({
      hasWorkspaceRoute: true,
      isEditRoute: false,
      isDetailResolved: false,
      narrativeForm: undefined,
    }),
    true,
  );
  assert.equal(
    shouldMountNovelWorkspaceRail({
      hasWorkspaceRoute: true,
      isEditRoute: false,
      isDetailResolved: true,
      narrativeForm: "short_story",
    }),
    false,
  );
});

test("workspace rail data policy blocks long-form queries for unresolved or short-story novels (#750)", () => {
  assert.equal(
    shouldQueryLongFormWorkspaceRailData({
      novelId: "story-1",
      isDetailResolved: false,
      narrativeForm: undefined,
    }),
    false,
  );
  assert.equal(
    shouldQueryLongFormWorkspaceRailData({
      novelId: "story-1",
      isDetailResolved: true,
      narrativeForm: "short_story",
    }),
    false,
  );
  assert.equal(
    shouldQueryLongFormWorkspaceRailData({
      novelId: "novel-1",
      isDetailResolved: true,
      narrativeForm: "novel",
    }),
    true,
  );
  assert.equal(
    shouldQueryLongFormWorkspaceRailData({
      novelId: "",
      isDetailResolved: true,
      narrativeForm: "novel",
    }),
    false,
  );
});

test("AppLayout, NarrativeFormNovelEditRoute, NovelWorkspaceRail, and desktop links stay wired for short stories (#750)", () => {
  const appLayout = readClientSrc("components/layout/AppLayout.tsx");
  const editRoute = readClientSrc("pages/novels/NarrativeFormNovelEditRoute.tsx");
  const rail = readClientSrc("components/layout/NovelWorkspaceRail.tsx");
  const preview = readClientSrc("pages/novels/NovelPreview.tsx");
  const creativeHubSidebar = readClientSrc("pages/creativeHub/components/CreativeHubSidebar.tsx");
  const mobileRoutePolicy = readClientSrc("mobile/terminal/routePolicy.ts");

  // AppLayout and NarrativeFormNovelEditRoute share the same React Query cache key.
  assert.match(appLayout, /queryKeys\.novels\.detail\(editNovelId\)/);
  assert.match(appLayout, /shouldMountNovelWorkspaceRail/);
  assert.match(editRoute, /queryKeys\.novels\.detail\(novelId\)/);
  assert.match(editRoute, /resolveNovelEditTarget\(query\.data\?\.data\)/);
  assert.match(editRoute, /target === "unavailable"[\s\S]*query\.refetch\(\)[\s\S]*return <NovelEdit/);
  assert.doesNotMatch(editRoute, /narrative-form-route/);

  // NovelWorkspaceRail guards long-form queries (including auto-director & book-automation).
  assert.match(rail, /shouldQueryLongFormWorkspaceRailData/);
  assert.match(rail, /enabled:\s*shouldLoadLongFormData/);

  // Desktop preview & Creative Hub links route short stories directly to /story via getNovelWorkspaceHref.
  assert.match(preview, /<Link to=\{workspaceHref\}>/);
  assert.doesNotMatch(preview, /to=\{`\/novels\/\$\{id\}\/edit`\}/);
  assert.match(creativeHubSidebar, /getNovelWorkspaceHref\(selectedNovel\)/);
  assert.doesNotMatch(creativeHubSidebar, /to=\{`\/novels\/\$\{bindings\.novelId\}\/edit`\}/);
  assert.equal(getNovelWorkspaceHref({ id: "short-1", narrativeForm: "short_story" }), "/novels/short-1/story");

  // Mobile shelf keeps /edit alignment with mobile routePolicy.
  assert.match(mobileRoutePolicy, /\/novels\/:id\/edit/);
});
