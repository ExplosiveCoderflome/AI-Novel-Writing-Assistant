import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

test("temporary third locale uses real generation, bootstrap, preference and negative checks", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "novel-locale-472-"));
  t.after(() => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.ok(path.basename(root).startsWith("novel-locale-472-"));
    fs.rmSync(root, { recursive: true, force: true });
  });
  const write = (name, text) => {
    const dest = path.join(root, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, text);
  };
  const generator = "client/scripts/i18n/generate-locale-registry.mjs";
  const contract = "client/tests/i18n-locale-contract.test.js";
  const ui = "client/src/i18n";
  const desktop = "desktop/src/runtime/locale";
  for (const name of [generator, contract, ...["bootstrap", "locale", "localeCatalog", "resources"].map((n) => ui + "/" + n + ".ts")]) {
    write(name, fs.readFileSync(new URL("../../" + name, import.meta.url), "utf8"));
  }
  write("client/package.json", JSON.stringify({ type: "module" }));
  const metadata = (code, tags) => write(ui + "/locales/" + code + "/locale.json", JSON.stringify({
    code, label: code, languageTags: tags,
  }));
  for (const [code, tags] of [["zh-CN", ["zh"]], ["en", ["en"]], ["qaa", ["qaa"]]]) {
    metadata(code, tags);
    const folder = ui + "/locales/" + code;
    write(folder + "/features/index.ts", "export default {};");
    write(folder + "/bootstrap.ts", 'export default { documentTitle: "' + code + '" };');
    write(desktop + "/" + code + ".ts", 'export default { appTitle: "' + code + '" };');
    if (code !== "qaa") write(folder + "/common.ts", 'export default { greeting: "Hi {{name}}" };');
  }
  function run(args, expectedError) {
    // The child executes the real locale contract against a different source tree.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, args, { cwd: root, env, encoding: "utf8", timeout: 30000 });
    assert.ifError(result.error);
    const output = result.stdout + result.stderr;
    if (expectedError) {
      assert.notEqual(result.status, 0, output);
      assert.match(output, expectedError);
    } else {
      assert.equal(result.status, 0, output);
    }
  }
  const third = ui + "/locales/qaa/common.ts";
  const valid = 'export default { greeting: "Hello {{name}}" };';
  run([generator], /missing locale resource common.ts/);
  write(third, valid);
  metadata("qaa", ["EN-us"]);
  run([generator], /language tag en overlaps qaa/);
  metadata("qaa", ["qaa"]);
  run([generator]);
  run([generator, "--check"]);
  const check = ["--experimental-strip-types", "--test", contract];
  run(check);
  write(third, "export default {};");
  run(check, /qaa:common.greeting/);
  write(third, 'export default { greeting: "Hi {{author}}" };');
  run(check, /qaa:common.greeting/);
  write(third, valid);
  const load = (file) => import(pathToFileURL(path.join(root, ui, file)).href);
  const { resolveSystemLocale, readPreferredLocale } = await load("locale.ts");
  assert.equal(resolveSystemLocale(["qaa-MX"]), "qaa");
  assert.equal(readPreferredLocale({ getItem: () => "qaa" }), "qaa");
  const { createStartupLocaleScript } = await load("bootstrap.ts");
  for (const saved of [null, "en"]) {
    const document = { documentElement: {}, querySelectorAll: () => [] };
    vm.runInNewContext(createStartupLocaleScript(), {
      document, window: { navigator: { languages: ["qaa-ES"] } }, localStorage: { getItem: () => saved },
    });
    assert.equal(document.documentElement.lang, saved ?? "qaa");
    assert.equal(document.title, saved ?? "qaa");
  }
  const native = desktop + "/generated.ts";
  assert.match(fs.readFileSync(path.join(root, native), "utf8"), /"qaa": qaa/);
  write(native, "// stale");
  run([generator, "--check"], /generated.ts is out of date/);
  run([generator]);
  write(ui + "/generated/localeRegistry.ts", "// stale");
  run([generator, "--check"], /localeRegistry.ts is out of date/);
});
