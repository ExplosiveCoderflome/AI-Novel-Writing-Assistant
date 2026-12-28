import test from "node:test";
import assert from "node:assert/strict";
import { mountEnvironment } from "./support/strictComponentHarness.js";

async function withMenu(t, dialog, check) {
  const { require, document, components } = await mountEnvironment(t, "http://localhost/settings", [
    "export { default as Select } from './components/common/SearchableSelect';",
    "export { Dialog, AppDialogContent } from './components/ui/dialog';",
  ], { visual: true });
  const { act, createElement: h } = require("react");
  const root = require("react-dom/client").createRoot(document.getElementById("root"));
  const selected = [];
  const options = Array.from({ length: 30 }, (_, i) => ({ value: "model-" + (i + 1) }));
  const select = h(components.Select, { options, onValueChange: value => selected.push(value) });
  try {
    await act(async () => root.render(dialog
      ? h(components.Dialog, { open: true }, h(components.AppDialogContent, {
        title: "模型", description: "选取模型", style: { position: "fixed", transform: "translate(-50%, -50%)" },
      }, select))
      : select));
    const container = document.querySelector('[role="dialog"]');
    const trigger = document.querySelector('button[aria-haspopup="listbox"]');
    if (container) container.getBoundingClientRect = () => ({ left: 100, right: 650, top: 100, bottom: 500, width: 550, height: 400 });
    trigger.getBoundingClientRect = () => ({ top: 420, bottom: 460, left: 140, width: 240 });
    await act(async () => trigger.click());
    await act(async () => new Promise(resolve => setTimeout(resolve, 10)));
    const menu = document.querySelector(".app-popover-content");
    assert.ok(menu);
    await check({ container, menu, document, selected, act, trigger });
  } finally {
    await act(async () => root.unmount());
  }
}

test("searchable select: Radix contains the menu, focus and scroll region above a low trigger", t =>
  withMenu(t, true, ({ container, menu, document }) => {
    assert.ok(container.contains(menu));
    assert.equal(document.activeElement, menu.querySelector("input"));
    assert.ok(menu.querySelector(".overflow-y-auto.overscroll-contain"));
    assert.equal(menu.style.left, "40px");
    assert.ok(parseFloat(menu.style.maxHeight) <= 314);
    assert.ok(menu.style.bottom || menu.style.translate.includes("-100%"));
  }));

test("searchable select: all 30 models, filter and Enter choose the last model", t =>
  withMenu(t, true, async ({ menu, document, selected, act, trigger }) => {
    assert.equal(menu.querySelectorAll("button").length, 30);
    const input = menu.querySelector("input");
    const win = document.defaultView;
    await act(async () => {
      Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set.call(input, "model-30");
      input.dispatchEvent(new win.Event("input", { bubbles: true }));
    });
    assert.equal(menu.querySelectorAll("button").length, 1);
    await act(async () => input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    assert.deepEqual(selected, ["model-30"]);
    assert.equal(trigger.getAttribute("aria-expanded"), "false");
  }));

test("searchable select: outside a dialog the menu stays on body with viewport coordinates", t =>
  withMenu(t, false, ({ menu, document }) => {
    assert.ok(menu.parentElement === document.body);
    assert.equal(menu.style.position, "fixed");
    assert.equal(menu.style.left, "140px");
    assert.equal(menu.style.top, "466px");
  }));
