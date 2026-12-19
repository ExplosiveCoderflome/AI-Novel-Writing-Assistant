import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript-legacy";
import { localizeMessage, presentApiError, setLocale } from "../src/i18n/index.ts";
import { resources } from "../src/i18n/resources.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("fixed service errors and demo codes have bundled messages in both languages", () => {
  const missing = [];
  for (const folder of ["server/src", "demo/src"]) {
    const sourceRoot = path.join(root, folder);
    for (const file of fs.readdirSync(sourceRoot, { recursive: true })) {
      if (!/\.(ts|cjs)$/.test(file) || /\.(test|d)\.ts$/.test(file)) continue;
      const source = fs.readFileSync(path.join(sourceRoot, file), "utf8");
      if (!/AppError|serviceErrors:|interaction:index|GatewayError|problem\(|error\s*:/.test(source)) continue;
      const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
      function check(node) {
        const report = label => missing.push(file + ":" + (ast.getLineAndCharacterOfPosition(node.getStart()).line + 1) + " " + label);
        if (folder === "server/src" && ts.isObjectLiteralExpression(node)) {
          const property = name => node.properties.find(p => p.name?.getText() === name)?.initializer;
          const key = property("key");
          if (key && ts.isStringLiteralLike(key) && /^(serviceErrors:|interaction:index)/.test(key.text)) {
            const [namespace, name] = key.text.split(":");
            const params = property("params");
            for (const catalog of Object.values(resources)) {
              const template = catalog[namespace]?.[name];
              if (typeof template !== "string") {
                report(key.text);
                continue;
              }
              if (params && !ts.isObjectLiteralExpression(params)) continue;
              const supplied = new Set(params?.properties.map(p => p.name?.getText()) ?? []);
              for (const [, variable] of template.matchAll(/{{(\w+)}}/g)) {
                if (!supplied.has(variable)) report(key.text + " missing " + variable);
              }
            }
          }
          const error = property("error");
          if (property("success")?.kind === ts.SyntaxKind.FalseKeyword && error
            && ts.isStringLiteralLike(error) && !property("uiMessage")) report("untranslated HTTP error");
        }
        if (ts.isNewExpression(node) && node.expression.getText() === "AppError") {
          const [message, , ...details] = node.arguments ?? [];
          if (message && (ts.isStringLiteralLike(message) || ts.isTemplateExpression(message))
            && !details.some(detail => detail.getText().includes("uiMessage"))) report("missing uiMessage");
        }
        if (ts.isStringLiteralLike(node) && node.text.startsWith("serviceErrors:")) {
          const key = node.text.slice("serviceErrors:".length);
          for (const catalog of Object.values(resources)) {
            if (!Object.hasOwn(catalog.serviceErrors, key)) report(node.text);
          }
        }
        if (folder === "demo/src" && (ts.isNewExpression(node) || ts.isCallExpression(node))
          && ["GatewayError", "problem"].includes(node.expression.getText())) {
          const code = node.arguments?.[1];
          if (code && ts.isStringLiteralLike(code) && !Object.hasOwn(resources.en.demo.gateway, code.text)) report(code.text);
        }
        ts.forEachChild(node, check);
      }
      check(ast);
    }
  }
  assert.deepEqual(missing, []);
});

test("service error lookup preserves raw diagnostics and handles every bundled placeholder", async t => {
  t.after(() => setLocale("zh-CN"));
  for (const [locale, catalog] of Object.entries(resources)) {
    await setLocale(locale);
    for (const [name, template] of Object.entries(catalog.serviceErrors)) {
      const params = Object.fromEntries([...template.matchAll(/{{(\w+)}}/g)].map(([, field]) => [field, "sample"]));
      const message = localizeMessage({key: "serviceErrors:" + name, params}, "missing");
      assert.equal(message, template.replace(/{{\w+}}/g, "sample"), name);
    }
  }
  await setLocale("en");
  assert.equal(presentApiError(404, {error: "小说不存在。", uiMessage: {key:"serviceErrors:bookNotFound"}}).title, "Book not found.");
  assert.equal(presentApiError(409, {error: "原始冲突", uiMessage: {key:"serviceErrors:assetNotFound"}}).title, "原始冲突");
  assert.equal(presentApiError(502, {error: "外部诊断 ABC"}).title, "外部诊断 ABC");
});

test("recap feedback follows language changes while old records keep their original text", async t => {
  t.after(() => setLocale("zh-CN"));
  const notice = { key: "serviceErrors:batchRecapNoNewChecks" };
  const excerpts = { key: "directorNext:batchStageSummary.excerpts", params: { excerpted: 3 } };
  const window = { key: "directorNext:batchStageSummary.trailingRange", params: { total: 22, from: 3, to: 22 } };
  const missed = { key: "serviceErrors:theReviewCoveredNoValidChaptersInAndWasRejected", params: {value: "2", second: "3"} };
  await setLocale("en");
  assert.match(localizeMessage(notice), /missing chapters/);
  assert.match(localizeMessage(excerpts), /excerpts.*3/);
  assert.match(localizeMessage(window), /22 chapters.*3–22/);
  assert.match(localizeMessage(missed), /2–3/);
  assert.match(localizeMessage({key: "serviceErrors:batchRecapKeptPrevious"}), /every chapter/);
  assert.equal(localizeMessage(undefined, "原始诊断"), "原始诊断");
  await setLocale("zh-CN");
  assert.match(localizeMessage(notice), /没有补查/);
  assert.match(localizeMessage(excerpts), /3 章.*摘录/);
  assert.match(localizeMessage(window), /22 章.*3–22/);
  assert.match(localizeMessage(missed), /第 2-3 章/);
});
