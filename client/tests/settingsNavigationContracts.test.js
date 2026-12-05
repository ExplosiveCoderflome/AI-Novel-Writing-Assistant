import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const root = new URL("..", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("设置路由提供独立页面与模型路由配置", async () => {
  const source = await read("src/router/index.tsx");
  assert.match(source, /path: "settings\/models", element: <ModelsSettingsPage \/>/);
  assert.match(source, /path: "settings\/director", element: <DirectorSettingsPage \/>/);
  assert.match(source, /path: "settings\/knowledge", element: <KnowledgeSettingsPage \/>/);
  assert.match(source, /path: "settings\/maintenance", element: <MaintenanceSettingsPage \/>/);
  assert.match(source, /path: "settings\/model-routes", element: <ModelRoutesSettingsPage \/>/);
});

test("系统导航只保留设置入口，设置页提供稳定二级导航", async () => {
  const [sidebar, shell] = await Promise.all([
    read("src/components/layout/Sidebar.tsx"),
    read("src/pages/settings/components/SettingsShell.tsx"),
  ]);
  assert.doesNotMatch(sidebar, /to: "\/settings\/model-routes"/);
  for (const destination of ["/settings", "/settings/models", "/settings/director", "/settings/knowledge", "/settings/maintenance"]) {
    assert.ok(shell.includes(`to: "${destination}"`));
  }
});
