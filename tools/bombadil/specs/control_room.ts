import { always } from "@antithesishq/bombadil";
import { extract } from "@antithesishq/bombadil/browser";

export { defaultActions } from "@antithesishq/bombadil/browser/defaults";
export {
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
  noConsoleErrors,
} from "@antithesishq/bombadil/browser/defaults/properties";

const headerState = extract((state) => {
  const titleEl = state.document.querySelector("header h1");
  const badgeEl = state.document.getElementById("stateBadge");
  const title = (titleEl?.textContent ?? "").trim();
  const badge = (badgeEl?.textContent ?? "").trim().toUpperCase();
  return { title, badge };
});

const tokenLeakState = extract((state) => {
  const win = state.window as unknown as Record<string, unknown>;
  const rawToken = typeof win.__GA_TOKEN__ === "string" ? win.__GA_TOKEN__ : "";
  if (rawToken.length < 16) {
    return { checked: false, leaked: false };
  }
  const visibleText = state.document.body?.innerText ?? "";
  return { checked: true, leaked: visibleText.includes(rawToken) };
});

const brokenMetricState = extract((state) => {
  const ids = ["uptime", "vram", "kbDocs", "autoState"];
  const badTokens = ["undefined", "NaN", "[object Object]"];
  const offenders: string[] = [];
  for (const id of ids) {
    const el = state.document.getElementById(id);
    const text = (el?.textContent ?? "").trim();
    for (const tok of badTokens) {
      if (text.includes(tok)) {
        offenders.push(`${id}=${text.slice(0, 60)}`);
        break;
      }
    }
  }
  return { offenders };
});

export const headerAlwaysPresent = always(() => {
  const { title, badge } = headerState.current;
  return title.length > 0 && (badge === "RUNNING" || badge === "HALTED");
});

export const noTokenLeakInVisibleText = always(() => {
  return !tokenLeakState.current.leaked;
});

export const noBrokenMetricValues = always(() => {
  return brokenMetricState.current.offenders.length === 0;
});
