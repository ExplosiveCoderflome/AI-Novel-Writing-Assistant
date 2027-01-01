const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("desktop release notes are sourced from the full history and current package version has a dated entry", () => {
  const desktop = JSON.parse(read("desktop/package.json"));
  const notes = read("docs/releases/release-notes.md");
  const appNotes = read("client/src/components/layout/desktopReleaseNotes.ts");
  assert.match(desktop.version, /^\d+\.\d+\.\d+$/);
  assert.match(notes, new RegExp(`^###\\s+\\d{4}-\\d{2}-\\d{2}\\s+·\\s+v${desktop.version.replaceAll(".", "\\.")}\\s*$`, "m"),
    `release-notes.md must include a dated entry for desktop ${desktop.version}`);
  assert.match(appNotes, /release-notes\.md\?raw/, "in-app notes must read the canonical release history");
  // Failed packaging tag must remain documented as a dated entry without claiming installers shipped.
  assert.match(notes, /^### 2026-11-14 · v0\.8\.3$/m);
  assert.match(notes, /v0\.8\.3[\s\S]*?没有[\s\S]*?安装包/);
  assert.match(
    read("README.md"),
    new RegExp(`正式桌面版以 GitHub Release 的 \\*\\*v${desktop.version.replaceAll(".", "\\.")}\\*\\*.*五平台`, "s"),
  );
  assert.match(read("README.md"), /v0\.8\.3.*无安装包/s);
});

test("v0.9.5 credits include adopted work and match both public summaries", () => {
  const sections = read("docs/releases/release-notes.md").split(/^### /m).slice(1);
  const block = sections.find(section => /^\d{4}-\d{2}-\d{2} · v0\.9\.5\s*$/m.test(section));
  assert.ok(block);
  const credits = block.split("#### 致谢")[1];
  assert.match(credits, /@ZeratulZh.*#485.*#487.*#486/);
  const accounts = text => [...new Set(text.match(/@[a-zA-Z0-9-]+/g))].sort();
  const summary = JSON.parse(read("docs/releases/mintlify/v0.9.5.json"));
  for (const language of ["zh", "en"]) {
    assert.deepEqual(accounts(summary[language].join("\n")), accounts(credits));
  }
  if (sections[0] === block) {
    assert.ok(read("README.md").includes(block.trim()));
    assert.ok(read("README.en.md").includes("@ZeratulZh"));
  }
});

test("v0.9.10 credits match release history, bilingual READMEs, Mintlify summary, and isolated GitHub Release preview", () => {
  const notes = read("docs/releases/release-notes.md");
  const sections = notes.split(/^### /m).slice(1);
  const block = sections.find((section) => /^\d{4}-\d{2}-\d{2} · v0\.9\.10\s*$/m.test(section));
  assert.ok(block, "release-notes.md must contain a dated v0.9.10 section");
  const credits = block.split("#### 致谢")[1];
  assert.ok(credits, "v0.9.10 section must include a dedicated #### 致谢 section");
  assert.match(credits, /@juhuakaipingagier/);
  assert.match(credits, /#597–#604/);
  assert.match(credits, /#608–#617/);
  assert.match(credits, /#622–#626/);
  assert.match(credits, /#632–#637/);
  assert.match(credits, /#643–#645/);
  assert.doesNotMatch(credits, /@ducnt3/, "v0.9.10 credits must not bleed in v0.9.9 contributors");
  const accounts = (text) => [...new Set(text.match(/@[a-zA-Z0-9-]+/g) ?? [])].sort();
  const summary = JSON.parse(read("docs/releases/mintlify/v0.9.10.json"));
  for (const language of ["zh", "en"]) {
    assert.deepEqual(accounts(summary[language].join("\n")), accounts(credits));
  }
  if (sections[0] === block) {
    assert.ok(read("README.md").includes(block.trim()));
    assert.ok(read("README.en.md").includes("@juhuakaipingagier"));
    assert.ok(read("README.en.md").includes("v0.9.10"));
  }
});

test("v0.9.11 credits match release history, bilingual READMEs, Mintlify summary, and isolated GitHub Release preview", () => {
  const notes = read("docs/releases/release-notes.md");
  const sections = notes.split(/^### /m).slice(1);
  const block = sections.find((section) => /^\d{4}-\d{2}-\d{2} · v0\.9\.11\s*$/m.test(section));
  assert.ok(block, "release-notes.md must contain a dated v0.9.11 section");
  const credits = block.split("#### 致谢")[1];
  assert.ok(credits, "v0.9.11 section must include a dedicated #### 致谢 section");
  assert.match(credits, /@ducnt3/);
  assert.match(credits, /#669/);
  assert.match(credits, /#630/);
  assert.match(credits, /#621/);
  assert.match(credits, /#593/);
  assert.doesNotMatch(credits, /@juhuakaipingagier/, "v0.9.11 credits must not bleed in v0.9.10 contributors");
  const accounts = (text) => [...new Set(text.match(/@[a-zA-Z0-9-]+/g) ?? [])].sort();
  const summary = JSON.parse(read("docs/releases/mintlify/v0.9.11.json"));
  for (const language of ["zh", "en"]) {
    assert.deepEqual(accounts(summary[language].join("\n")), accounts(credits));
  }
  if (sections[0] === block) {
    assert.ok(read("README.md").includes(block.trim()));
    assert.ok(read("README.en.md").includes("@ducnt3"));
    assert.ok(read("README.en.md").includes("v0.9.11"));
  }
});

test("v0.9.13 credits match release history, bilingual READMEs, Mintlify summary, and isolated GitHub Release preview", () => {
  const notes = read("docs/releases/release-notes.md");
  const sections = notes.split(/^### /m).slice(1);
  const block = sections.find((section) => /^\d{4}-\d{2}-\d{2} · v0\.9\.13\s*$/m.test(section));
  assert.ok(block, "release-notes.md must contain a dated v0.9.13 section");
  assert.match(notes, /^### 2026-12-30 · v0\.9\.12$/m);
  assert.match(notes, /v0\.9\.12[\s\S]*?没有[\s\S]*?安装包/);
  const credits = block.split("#### 致谢")[1];
  assert.ok(credits, "v0.9.13 section must include a dedicated #### 致谢 section");
  for (const token of ["@Evanchy88", "@juhuakaipingagier", "@adminckfjadkfja", "@Aotola", "@supermiee", "@xellossrobin", "#684", "#687", "#688", "#689", "#725–#730", "#508", "#647", "#721", "#718"]) {
    assert.ok(credits.includes(token), `v0.9.13 credits missing ${token}`);
  }
  assert.doesNotMatch(credits, /@ducnt3/, "v0.9.13 credits must not bleed in v0.9.11 contributors");
  const accounts = (text) => [...new Set(text.match(/@[a-zA-Z0-9-]+/g) ?? [])].sort();
  const summary = JSON.parse(read("docs/releases/mintlify/v0.9.13.json"));
  for (const language of ["zh", "en"]) {
    assert.deepEqual(accounts(summary[language].join("\n")), accounts(credits));
  }
  if (sections[0] === block) {
    assert.ok(read("README.md").includes(block.trim()));
    for (const handle of accounts(credits)) {
      assert.ok(read("README.en.md").includes(handle), `README.en.md missing ${handle}`);
    }
    assert.ok(read("README.en.md").includes("v0.9.13"));
  }
});

test("v0.9.15 credits match release history, bilingual READMEs, Mintlify summary, and isolated GitHub Release preview", () => {
  const notes = read("docs/releases/release-notes.md");
  const sections = notes.split(/^### /m).slice(1);
  const block = sections.find((section) => /^\d{4}-\d{2}-\d{2} · v0\.9\.15\s*$/m.test(section));
  assert.ok(block, "release-notes.md must contain a dated v0.9.15 section");
  assert.match(notes, /^### 2027-01-01 · v0\.9\.14$/m);
  assert.match(notes, /v0\.9\.14[\s\S]*?没有[\s\S]*?安装包/);
  const credits = block.split("#### 致谢")[1];
  assert.ok(credits, "v0.9.15 section must include a dedicated #### 致谢 section");
  for (const token of ["@changanchang", "@juhuakaipingagier", "@hanki526", "#769", "#771", "#770", "#772", "#742–#747", "#753–#755", "#760–#767", "#774", "#773"]) {
    assert.ok(credits.includes(token), `v0.9.15 credits missing ${token}`);
  }
  assert.doesNotMatch(credits, /@Evanchy88/, "v0.9.15 credits must not bleed in v0.9.13 contributors");
  assert.doesNotMatch(credits, /#768/, "v0.9.15 credits must not claim unmerged PR #768");
  const accounts = (text) => [...new Set(text.match(/@[a-zA-Z0-9-]+/g) ?? [])].sort();
  const summary = JSON.parse(read("docs/releases/mintlify/v0.9.15.json"));
  for (const language of ["zh", "en"]) {
    assert.deepEqual(accounts(summary[language].join("\n")), accounts(credits));
  }
  if (sections[0] === block) {
    assert.ok(read("README.md").includes(block.trim()));
    for (const handle of accounts(credits)) {
      assert.ok(read("README.en.md").includes(handle), `README.en.md missing ${handle}`);
    }
    assert.ok(read("README.en.md").includes("v0.9.15"));
  }
});
