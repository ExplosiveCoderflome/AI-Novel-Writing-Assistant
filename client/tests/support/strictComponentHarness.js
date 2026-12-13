import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { compileFunction } from "node:vm";
import { nodeStyles } from "./nodeStyles.js";

export async function mountEnvironment(t, url, entryPoints, { visual = false, languages = ["zh-CN"] } = {}) {
  const require = createRequire(import.meta.url);
  const { JSDOM } = createRequire(new URL("../../../site/package.json", import.meta.url))("jsdom");
  const dom = new JSDOM('<div id="root"></div>', { url, pretendToBeVisual: visual });
  Object.defineProperty(dom.window.navigator, "language", { configurable: true, value: languages[0] ?? "zh-CN" });
  Object.defineProperty(dom.window.navigator, "languages", { configurable: true, value: [...languages] });
  const { document } = dom.window;
  const globals = {
    window: dom.window, document, navigator: dom.window.navigator,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true,
  };
  for (const name of ["HTMLElement", "HTMLFormElement", "HTMLSelectElement", "HTMLButtonElement", "SVGElement", "Node", "Element", "DocumentFragment", "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "MutationObserver"]) {
    globals[name] = dom.window[name];
  }
  if (!dom.window.HTMLElement.prototype.scrollIntoView) {
    dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  }
  if (!dom.window.HTMLElement.prototype.hasPointerCapture) {
    dom.window.HTMLElement.prototype.hasPointerCapture = () => false;
  }
  if (!dom.window.HTMLElement.prototype.releasePointerCapture) {
    dom.window.HTMLElement.prototype.releasePointerCapture = () => {};
  }
  if (!dom.window.ResizeObserver) {
    dom.window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
  globals.ResizeObserver = dom.window.ResizeObserver;
  if (visual) {
    for (const name of ["NodeFilter", "HTMLInputElement", "HTMLTextAreaElement", "CustomEvent", "SVGElement", "MouseEvent", "HTMLButtonElement"]) {
      globals[name] = dom.window[name];
    }
    globals.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
    globals.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
  }
  const restore = [];
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    restore.push(() => previous ? Object.defineProperty(globalThis, name, previous) : delete globalThis[name]);
  }
  t.after(() => { restore.reverse().forEach(reset => reset()); dom.window.close(); });

  const src = fileURLToPath(new URL("../../src", import.meta.url));
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  const bundle = await build({
    stdin: { resolveDir: src, contents: entryPoints.join("\n") },
    bundle: true, platform: "node", format: "cjs", packages: "external", write: false,
    alias: { "@": src }, define: { "import.meta.env": "{}" }, loader: { ".webp": "dataurl" }, plugins: [nodeStyles],
  });
  const loaded = { exports: {} };
  compileFunction(bundle.outputFiles[0].text, ["module", "exports", "require"])(loaded, loaded.exports, require);
  return { require, dom, document, components: loaded.exports };
}
