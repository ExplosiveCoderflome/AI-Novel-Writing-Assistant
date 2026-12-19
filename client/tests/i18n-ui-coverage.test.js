import ts from "typescript-legacy";
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { collectUiMessages } from '../scripts/i18n/collect.mjs';

test('direct interface text is localized', () => {
  const sourceRoot = fileURLToPath(new URL('../src', import.meta.url));
  function sourceFiles(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
      const file = path.join(directory, entry.name);
      return entry.isDirectory() ? sourceFiles(file) : file.endsWith('.tsx') ? [file] : [];
    });
  }
  const missing = [];
  for (const file of sourceFiles(sourceRoot)) {
    const relative = path.relative(sourceRoot, file).replaceAll('\\', '/');
    for (const message of collectUiMessages(fs.readFileSync(file, 'utf8'), file)) {
      missing.push(`${relative}:${message.line} ${message.text}`);
    }
  }
  assert.deepEqual(missing, [], 'Direct UI text must use bundled messages. This check does not measure non-JSX coverage.');
});

test("notifications and native confirmations use the language catalog, including error fallbacks", () => {
  const root = fileURLToPath(new URL('../src', import.meta.url));
  const missing = [];
  function checkText(node, source) {
    if (!node) return;
    if (ts.isArrayLiteralExpression(node)) {
      for (const item of node.elements) checkText(item, source);
    } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && ["join", "trim", "filter"].includes(node.expression.name.text)) {
      checkText(node.expression.expression, source);
    } else if (ts.isConditionalExpression(node)) {
      checkText(node.whenTrue, source);
      checkText(node.whenFalse, source);
    } else if (ts.isBinaryExpression(node)) {
      checkText(node.left, source);
      checkText(node.right, source);
    } else if (ts.isParenthesizedExpression(node)) {
      checkText(node.expression, source);
    } else if (ts.isTemplateExpression(node)) {
      checkText(node.head, source);
      for (const span of node.templateSpans) checkText(span.literal, source);
    } else if ((ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) && /\p{Script=Han}/u.test(node.text)) {
      missing.push(source.fileName + ":" + (source.getLineAndCharacterOfPosition(node.getStart()).line + 1));
    }
  }
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue;
    const text = fs.readFileSync(path.join(root, file), "utf8");
    if (!/\b(?:toast|alert|confirm|prompt|set\w*(?:Message|Error|Feedback|Hint|Notice|Warning)|Error)\b/.test(text)) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    function visit(node) {
      if (ts.isCallExpression(node) && /^(?:toast(?:\.\w+)?|(?:window\.)?(?:alert|confirm|prompt))$/.test(node.expression.getText())) {
        checkText(node.arguments[0], source);
      } else if (ts.isCallExpression(node) && /(?:^|\.)set\w*(?:Message|Error|Feedback|Hint|Notice|Warning)$/.test(node.expression.getText())) {
        checkText(node.arguments[0], source);
      } else if (ts.isNewExpression(node) && node.expression.getText() === "Error" && !file.endsWith("ThemeProvider.tsx")) {
        checkText(node.arguments?.[0], source);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.deepEqual(missing, []);
});
