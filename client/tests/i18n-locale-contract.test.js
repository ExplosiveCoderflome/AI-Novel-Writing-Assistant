import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  LOCALE_CATALOG,
  SUPPORTED_LOCALES,
  getLocaleLabel,
  resolveLocale,
  resolveSystemLocale,
} from "../src/i18n/locale.ts";
import { resources } from "../src/i18n/resources.ts";

function flatten(value, prefix = "") {
  return Object.entries(value).flatMap(([key, child]) => (
    typeof child === "string" ? [[prefix + key, child]] : flatten(child, prefix + key + ".")
  ));
}

test("the UI locale catalog is the single runtime contract", () => {
  assert.equal(DEFAULT_LOCALE, "zh-CN");
  assert.deepEqual([...SUPPORTED_LOCALES], LOCALE_CATALOG.map(item => item.code));
  assert.equal(new Set(SUPPORTED_LOCALES).size, SUPPORTED_LOCALES.length);
  for (const locale of SUPPORTED_LOCALES) {
    assert.ok(resources[locale], `missing resources for ${locale}`);
    assert.ok(getLocaleLabel(locale));
  }
});

test("locale aliases and system preferences resolve through the catalog", () => {
  assert.equal(resolveLocale("EN_us.UTF-8"), "en");
  assert.equal(resolveLocale("EN"), "en");
  assert.equal(resolveLocale("zh-Hant-TW"), "zh-CN");
  assert.equal(resolveLocale("POSIX"), DEFAULT_LOCALE);
  assert.equal(resolveSystemLocale(["en-GB"]), "en");
  assert.equal(resolveSystemLocale(["zh-Hans-CN", "en-US"]), "zh-CN");
  assert.equal(resolveSystemLocale(["qtz-XA"]), "en");
});

test("every registered language has the same resource keys and placeholders", () => {
  const catalogs = SUPPORTED_LOCALES.map(locale => [locale, new Map(flatten(resources[locale]))]);
  const reference = catalogs[0][1];
  for (const [locale, catalog] of catalogs.slice(1)) {
    for (const [key, template] of reference) {
      assert.ok(catalog.has(key), `${locale}:${key}`);
      const placeholders = value => [...value.matchAll(/{{\s*(\w+)/g)].map(match => match[1]).sort();
      assert.deepEqual(placeholders(catalog.get(key)), placeholders(template), `${locale}:${key}`);
    }
  }
});

test("the stored preference key remains independent from writing language", () => {
  assert.equal(LOCALE_STORAGE_KEY, "ai-novel.ui.locale");
  assert.notEqual(LOCALE_STORAGE_KEY, "ai-novel.writingLanguage");
});
