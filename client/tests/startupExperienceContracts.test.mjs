import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (relativePath) => readFileSync(new URL(`../${relativePath}`, import.meta.url), "utf8");

test("index.html startup shell supports ink/paper/night themes, dark mode contrast, and reduced motion", () => {
  const html = read("index.html");
  assert.match(html, /--boot-bg/);
  assert.match(html, /--boot-bar/);
  assert.match(html, /:root\[data-theme="paper"\]/);
  assert.match(html, /html\.dark/);
  assert.match(html, /html\.dark\[data-theme="paper"\]/);
  assert.match(html, /html\.dark\[data-theme="night"\]/);
  assert.match(html, /prefers-reduced-motion: reduce/);
  assert.match(html, /data-i18n-bootstrap="startupTitle"/);
});

test("AccessTokenGate uses unified launch screen during checking, reads health accessAuthorized, and skips demo probe on desktop", () => {
  const gate = read("src/components/layout/AccessTokenGate.tsx");
  assert.match(gate, /AppLaunchScreen/);
  assert.match(gate, /preloadRouteForPath/);
  assert.match(gate, /accessAuthorized/);
  assert.match(gate, /APP_RUNTIME === "desktop"/);
  assert.match(gate, /if \(state === "checking"\)/);
  assert.match(gate, /"Content-Type":\s*"application\/json"/);
  assert.match(gate, /JSON\.stringify\(\{\s*token:\s*accessToken\s*\}\)/);
  assert.doesNotMatch(gate, /Authorization:\s*`Bearer \$\{accessToken\}`/);
});

test("AppLayout reads sidebar collapse preferences synchronously on first render and AppRouteFallback delays skeleton reveal", () => {
  const layout = read("src/components/layout/AppLayout.tsx");
  const fallback = read("src/components/layout/AppRouteFallback.tsx");

  assert.match(layout, /useState\(\(\) => readStoredBoolean\(SIDEBAR_COLLAPSED_STORAGE_KEY\)\)/);
  assert.match(layout, /useState\(\(\) => readStoredBoolean\(WORKSPACE_RAIL_COLLAPSED_STORAGE_KEY\)\)/);
  assert.match(fallback, /SKELETON_REVEAL_DELAY_MS/);
  assert.match(fallback, /if \(!visible\)/);
});

test("DesktopBootstrapBoundary fades out smoothly and DesktopBootstrapShell defers diagnostics until slow start or error", () => {
  const boundary = read("src/components/layout/DesktopBootstrapBoundary.tsx");
  const shell = read("src/components/layout/DesktopBootstrapShell.tsx");

  assert.match(boundary, /EXIT_FADE_MS/);
  assert.match(boundary, /preloadRouteForPath/);
  assert.match(boundary, /fading=\{isReady\}/);
  assert.match(shell, /AppLaunchScreen/);
  assert.match(shell, /SLOW_START_THRESHOLD_MS/);
  assert.match(shell, /resolveBootstrapProgressPercent/);
});

test("main.tsx defers highlight.js CSS out of the entry bundle into MarkdownViewer", () => {
  const main = read("src/main.tsx");
  const markdown = read("src/components/common/MarkdownViewer.tsx");
  assert.doesNotMatch(main, /highlight\.js\/styles\/github\.css/);
  assert.match(markdown, /highlight\.js\/styles\/github\.css/);
});
