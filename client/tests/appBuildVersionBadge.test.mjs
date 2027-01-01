import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildGithubBugIssueUrl,
  formatAppDisplayVersion,
  formatDiagnosticsRelease,
  inferBuildChannelFromGitRef,
  isReleaseBuildChannel,
  normalizeBuildChannel,
  normalizeBuildSha,
  resolveBuildMetadataFromSources,
} from "@ai-novel/shared/diagnostics";

const root = fileURLToPath(new URL("..", import.meta.url));
const desktopPackageVersion = JSON.parse(fs.readFileSync(path.join(root, "../desktop/package.json"), "utf8")).version;

test("shared build identity normalizes channels/SHAs and keeps official releases clean", () => {
  assert.equal(normalizeBuildChannel("BETA"), "beta");
  assert.equal(normalizeBuildChannel("prerelease"), "beta");
  assert.equal(normalizeBuildChannel("latest"), "release");
  assert.equal(normalizeBuildChannel("stable"), "release");
  assert.equal(normalizeBuildChannel("production"), "release");
  assert.equal(normalizeBuildChannel("development"), "dev");
  assert.equal(normalizeBuildChannel("bad channel!"), "");
  assert.equal(isReleaseBuildChannel("release"), true);
  assert.equal(isReleaseBuildChannel("latest"), true);
  assert.equal(isReleaseBuildChannel("beta"), false);

  assert.equal(normalizeBuildSha("2EE2DEB62F7493BBA93DE5A32E3B2DA27FC56DEE"), "2ee2deb6");
  assert.equal(normalizeBuildSha("not-a-sha"), "");
  assert.equal(normalizeBuildSha("abc12"), "");

  assert.equal(
    inferBuildChannelFromGitRef({ githubRef: "refs/tags/v0.9.11" }),
    "release",
  );
  assert.equal(
    inferBuildChannelFromGitRef({ githubRef: "refs/tags/desktop-beta-v0.9.11-1" }),
    "beta",
  );
  assert.equal(
    inferBuildChannelFromGitRef({ gitBranch: "beta" }),
    "beta",
  );
  assert.equal(
    inferBuildChannelFromGitRef({ gitBranch: "fix/v1-batch0b-beta-build-badge" }),
    "dev",
  );
  assert.equal(
    inferBuildChannelFromGitRef({ gitBranch: "HEAD", gitTags: ["v0.9.11"] }),
    "release",
  );
  assert.equal(
    inferBuildChannelFromGitRef({ gitBranch: "HEAD", gitTags: [] }),
    "",
  );

  assert.deepEqual(
    resolveBuildMetadataFromSources({
      env: {
        AI_NOVEL_RELEASE_CHANNEL: "beta",
        GITHUB_SHA: "2ee2deb62f7493bba93de5a32e3b2da27fc56dee",
      },
      git: { branch: "main", tags: ["v0.9.11"], sha: "deadbeef" },
    }),
    { channel: "beta", sha: "2ee2deb6" },
  );

  assert.equal(formatAppDisplayVersion("0.9.11", { channel: "beta", sha: "2ee2deb62f74" }), "v0.9.11 (beta · 2ee2deb6)");
  assert.equal(formatAppDisplayVersion("0.9.11", { channel: "beta" }), "v0.9.11 (beta)");
  assert.equal(formatAppDisplayVersion("0.9.11", { channel: "dev", sha: "2ee2deb6" }), "v0.9.11 (dev · 2ee2deb6)");
  assert.equal(formatAppDisplayVersion("0.9.11", { sha: "2ee2deb6" }), "v0.9.11 (2ee2deb6)");
  assert.equal(formatAppDisplayVersion("0.9.11", { channel: "release", sha: "2ee2deb6" }), "v0.9.11");
  assert.equal(formatAppDisplayVersion("v0.9.11", { channel: "latest", sha: "2ee2deb6" }), "v0.9.11");
  assert.equal(formatAppDisplayVersion("0.9.11", {}), "v0.9.11");

  assert.equal(formatDiagnosticsRelease("server", "0.9.11", { channel: "beta", sha: "2ee2deb6" }), "anwa-server@0.9.11-beta+2ee2deb6");
  assert.equal(formatDiagnosticsRelease("desktop", "0.9.11", { channel: "release", sha: "2ee2deb6" }), "anwa-desktop@0.9.11");
  assert.equal(formatDiagnosticsRelease("server", "0.9.11", {}), "anwa-server@0.9.11");

  const issueUrl = new URL(buildGithubBugIssueUrl({
    version: "v0.9.11 (beta · 2ee2deb6)",
    runtime: "server",
    platform: "linux-x64",
    locale: "zh-CN",
  }));
  assert.equal(issueUrl.searchParams.get("version"), "v0.9.11 (beta · 2ee2deb6)");
});

const nextMockAvailableVersion = (() => {
  const [major, minor, patch] = desktopPackageVersion.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
})();

async function renderScenario({ env, runtimeConfig }) {
  const output = path.join(root, "tests", `.build-badge-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.mjs`);
  const { build } = createRequire(import.meta.resolve("vite"))("esbuild");
  const prevWindow = globalThis.window;
  try {
    await build({
      stdin: {
        resolveDir: root,
        loader: "ts",
        contents: `
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale } from './src/i18n';
import { APP_VERSION, APP_DISPLAY_VERSION, APP_BUILD_CHANNEL, APP_BUILD_SHA } from './src/lib/constants';
import AppVersionBadge from './src/components/layout/AppVersionBadge';
import DesktopUpdatePanel from './src/components/layout/DesktopUpdatePanel';
import { CURRENT_DESKTOP_RELEASE_NOTES as notes } from './src/components/layout/desktopReleaseNotes';

export async function run(locale, snapshotOverrides = {}) {
  await setLocale(locale);
  const snapshot = {
    status: 'idle',
    message: '',
    currentVersion: '${desktopPackageVersion}',
    availableVersion: '${nextMockAvailableVersion}',
    progressPercent: null,
    bytesPerSecond: null,
    channel: '${env.VITE_APP_BUILD_CHANNEL || "release"}',
    isPortable: false,
    isPackaged: true,
    isSupported: true,
    canInstall: false,
    updatedAt: '',
    lastCheckedAt: null,
    ...snapshotOverrides,
  };
  return {
    appVersion: APP_VERSION,
    displayVersion: APP_DISPLAY_VERSION,
    channel: APP_BUILD_CHANNEL,
    sha: APP_BUILD_SHA,
    releaseNotesVersion: notes.version,
    releaseNotesItemCount: notes.items.length,
    releaseNotesCredits: notes.credits,
    badge: renderToStaticMarkup(createElement(AppVersionBadge)),
    panel: renderToStaticMarkup(createElement(DesktopUpdatePanel, { updater: snapshot })),
  };
}
`,
      },
      bundle: true,
      jsx: "automatic",
      platform: "node",
      format: "esm",
      packages: "external",
      alias: {
        "@": path.join(root, "src"),
        "@ai-novel/shared/diagnostics": path.resolve(root, "../shared/diagnostics/index.ts"),
      },
      define: {
        "import.meta.env": JSON.stringify(env),
      },
      loader: { ".md": "text" },
      outfile: output,
      logLevel: "silent",
    });

    if (runtimeConfig) {
      globalThis.window = { __AI_NOVEL_RUNTIME__: runtimeConfig };
    } else {
      delete globalThis.window;
    }

    const { run } = await import(pathToFileURL(output).href);
    return await run("zh-CN");
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
    if (fs.existsSync(output)) {
      fs.unlinkSync(output);
    }
  }
}

test("beta, release, and dev builds render expected version badges while preserving APP_VERSION contract", async () => {
  const betaWeb = await renderScenario({
    env: {
      VITE_APP_VERSION: desktopPackageVersion,
      VITE_APP_BUILD_CHANNEL: "beta",
      VITE_APP_BUILD_SHA: "2ee2deb62f7493bba93de5a32e3b2da27fc56dee",
    },
  });
  assert.equal(betaWeb.appVersion, desktopPackageVersion);
  assert.equal(betaWeb.releaseNotesVersion, desktopPackageVersion);
  assert.ok(betaWeb.releaseNotesItemCount > 0, "release notes matching must still succeed for APP_VERSION");
  assert.equal(betaWeb.displayVersion, `v${desktopPackageVersion} (beta · 2ee2deb6)`);
  assert.ok(betaWeb.badge.includes(`v${desktopPackageVersion} (beta · 2ee2deb6)`));
  assert.ok(betaWeb.panel.includes(`v${desktopPackageVersion} (beta · 2ee2deb6)`));
  assert.ok(betaWeb.panel.includes(`v${nextMockAvailableVersion}`));
  assert.ok(!betaWeb.panel.includes(`v${nextMockAvailableVersion} (`));
  if (desktopPackageVersion === "0.9.15") {
    const creditsText = betaWeb.releaseNotesCredits.join("\n");
    for (const handle of ["@changanchang", "@juhuakaipingagier", "@hanki526"]) {
      assert.ok(creditsText.includes(handle), `in-app v0.9.15 release notes missing ${handle}`);
    }
    assert.ok(!creditsText.includes("@Evanchy88"), "in-app v0.9.15 release notes must not include v0.9.13 credits");
    assert.ok(!creditsText.includes("#768"), "in-app v0.9.15 release notes must not claim unmerged PR #768");
  }

  const betaDesktop = await renderScenario({
    env: { VITE_APP_VERSION: desktopPackageVersion },
    runtimeConfig: {
      mode: "desktop",
      appVersion: desktopPackageVersion,
      updateChannel: "beta",
      buildChannel: "beta",
      buildSha: "2ee2deb6",
    },
  });
  assert.equal(betaDesktop.appVersion, desktopPackageVersion);
  assert.equal(betaDesktop.displayVersion, `v${desktopPackageVersion} (beta · 2ee2deb6)`);
  assert.ok(betaDesktop.badge.includes(`v${desktopPackageVersion} (beta · 2ee2deb6)`));

  const releaseWeb = await renderScenario({
    env: {
      VITE_APP_VERSION: desktopPackageVersion,
      VITE_APP_BUILD_CHANNEL: "release",
      VITE_APP_BUILD_SHA: "2ee2deb62f7493bba93de5a32e3b2da27fc56dee",
    },
  });
  assert.equal(releaseWeb.displayVersion, `v${desktopPackageVersion}`);
  assert.ok(releaseWeb.badge.includes(`>v${desktopPackageVersion}<`));
  assert.ok(!releaseWeb.badge.includes("beta"));
  assert.ok(!releaseWeb.badge.includes("2ee2deb6"));
  assert.ok(!releaseWeb.panel.includes("2ee2deb6"));

  const releaseDesktop = await renderScenario({
    env: {
      VITE_APP_VERSION: desktopPackageVersion,
      VITE_APP_BUILD_CHANNEL: "beta",
      VITE_APP_BUILD_SHA: "2ee2deb6",
    },
    runtimeConfig: {
      mode: "desktop",
      appVersion: desktopPackageVersion,
      updateChannel: "release",
      buildChannel: "release",
      buildSha: "2ee2deb6",
    },
  });
  assert.equal(releaseDesktop.displayVersion, `v${desktopPackageVersion}`);
  assert.ok(!releaseDesktop.badge.includes("beta"));
  assert.ok(!releaseDesktop.badge.includes("2ee2deb6"));

  const devWeb = await renderScenario({
    env: {
      VITE_APP_VERSION: desktopPackageVersion,
      VITE_APP_BUILD_CHANNEL: "dev",
      VITE_APP_BUILD_SHA: "2ee2deb6",
    },
  });
  assert.equal(devWeb.displayVersion, `v${desktopPackageVersion} (dev · 2ee2deb6)`);
  assert.ok(devWeb.badge.includes(`v${desktopPackageVersion} (dev · 2ee2deb6)`));
});
