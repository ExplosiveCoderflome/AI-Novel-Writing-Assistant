import fs from "node:fs";
import path from "node:path";
import { autoUpdater } from "electron-updater";
import { parse } from "yaml";
import { appendDesktopLog, logDesktopError } from "./logging";
import { createUpdaterSnapshot, desktopUpdaterStore } from "./state";

const DEFAULT_GITHUB_OWNER = "ExplosiveCoderflome";
const DEFAULT_GITHUB_REPO = "AI-Novel-Writing-Assistant";

export interface ManualUpdateProbeResult {
  status: "available" | "not-available" | "withdrawn" | "error";
  currentVersion: string;
  availableVersion: string | null;
  downloadUrl: string;
  releaseUrl: string;
  errorMessage?: string;
}

export interface DesktopUpdaterController {
  checkForUpdates: () => Promise<void>;
  downloadUpdate: () => Promise<void>;
  probeManualUpdate: () => Promise<ManualUpdateProbeResult>;
  quitAndInstall: () => void;
  scheduleInitialCheck: (delayMs?: number) => void;
}

interface DesktopUpdaterOptions {
  currentVersion: string;
  updateChannel: string;
  isPackaged: boolean;
  isPortable: boolean;
  githubOwner?: string;
  githubRepo?: string;
}

interface GithubReleaseAsset {
  name?: string;
  browser_download_url?: string;
}

interface GithubReleasePayload {
  tag_name?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: GithubReleaseAsset[];
}

function parseSemver(raw: string): [number, number, number, string] | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(cleaned);
  if (!match) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] || ""];
}

export function compareSemver(left: string, right: string): number {
  const parsedLeft = parseSemver(left);
  const parsedRight = parseSemver(right);
  if (!parsedLeft || !parsedRight) {
    return left.localeCompare(right);
  }
  for (let index = 0; index < 3; index += 1) {
    if (parsedLeft[index] !== parsedRight[index]) {
      return parsedLeft[index] > parsedRight[index] ? 1 : -1;
    }
  }
  if (parsedLeft[3] === parsedRight[3]) {
    return 0;
  }
  if (!parsedLeft[3]) return 1;
  if (!parsedRight[3]) return -1;
  return parsedLeft[3].localeCompare(parsedRight[3]);
}

export function buildGithubReleasesUrl(owner = DEFAULT_GITHUB_OWNER, repo = DEFAULT_GITHUB_REPO): string {
  return `https://github.com/${owner}/${repo}/releases/latest`;
}

export function pickPlatformReleaseAsset(
  assets: readonly GithubReleaseAsset[],
  options: { platform: string; arch: string; isPortable: boolean; version: string; owner?: string; repo?: string },
): string | null {
  const { platform, arch, version, isPortable, owner = DEFAULT_GITHUB_OWNER, repo = DEFAULT_GITHUB_REPO } = options;
  if (!parseSemver(version) || version.startsWith("v")) return null;
  let suffix: string;
  if (platform === "win32" && arch === "x64") {
    suffix = isPortable ? "portable-x64.exe" : "setup-x64.exe";
  } else if (platform === "darwin" && !isPortable && (arch === "x64" || arch === "arm64")) {
    suffix = `mac-${arch}.dmg`;
  } else if (platform === "linux" && !isPortable && arch === "x64") {
    suffix = "linux-x86_64.AppImage";
  } else {
    return null;
  }
  const name = `Biz-Novel-Studio-${version}-${suffix}`;
  const url = `https://github.com/${owner}/${repo}/releases/download/v${version}/${name}`;
  return assets.some(asset => asset?.name === name && asset.browser_download_url === url) ? url : null;
}

// Use the installed updater's persistent cohort even on manual-only platforms.
async function withinRollout(
  fetchFn: typeof fetch, base: string, platform: string, version: string, release: GithubReleasePayload,
  matches: typeof autoUpdater.isUserWithinRollout,
): Promise<boolean> {
  const suffix = platform === "darwin" ? "-mac" : platform === "linux" ? "-linux" : "";
  const names = release.prerelease ? ["beta", "latest"] : ["latest"];
  const name = names.map(channel => `${channel}${suffix}.yml`)
    .find(file => release.assets?.some(asset => asset.name === file));
  if (!name) throw new Error("Missing platform update metadata");
  const response = await fetchFn(`${base}/download/v${version}/${name}`, {
    cache: "no-store", signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Update metadata HTTP ${response.status}`);
  const info = parse(await response.text(), { maxAliasCount: 0 });
  if (info?.version !== version) throw new Error("Update metadata version mismatch");
  const percentage = info.stagingPercentage;
  if (percentage === undefined) return true;
  if (!Number.isInteger(percentage) || percentage < 1 || percentage > 100) {
    throw new Error("Invalid update rollout percentage");
  }
  return percentage === 100 || matches(info);
}

export async function probeGithubReleaseUpdate(options: {
  currentVersion: string;
  updateChannel: string;
  isPortable: boolean;
  githubOwner?: string;
  githubRepo?: string;
  platform?: string;
  arch?: string;
  fetchImpl?: typeof fetch;
  matchesRollout?: typeof autoUpdater.isUserWithinRollout;
}): Promise<ManualUpdateProbeResult> {
  const owner = options.githubOwner?.trim() || DEFAULT_GITHUB_OWNER;
  const repo = options.githubRepo?.trim() || DEFAULT_GITHUB_REPO;
  const fallbackReleaseUrl = buildGithubReleasesUrl(owner, repo);
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const allowPrerelease = options.updateChannel === "beta";
  const apiUrl = allowPrerelease
    ? `https://api.github.com/repos/${owner}/${repo}/releases?per_page=8`
    : `https://api.github.com/repos/${owner}/${repo}/releases/latest`;

  try {
    const response = await fetchFn(apiUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Biz-Novel-Studio-Desktop-Recovery",
      },
      signal: typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
        ? AbortSignal.timeout(10_000)
        : undefined,
    });
    if (!response.ok) {
      return {
        status: "error",
        currentVersion: options.currentVersion,
        availableVersion: null,
        downloadUrl: fallbackReleaseUrl,
        releaseUrl: fallbackReleaseUrl,
        errorMessage: `HTTP ${response.status}`,
      };
    }

    const payload: unknown = await response.json();
    const candidates: GithubReleasePayload[] = Array.isArray(payload)
      ? (payload as GithubReleasePayload[]).filter((item) => item && !item.draft && (allowPrerelease || !item.prerelease))
      : payload && typeof payload === "object"
        ? [payload as GithubReleasePayload]
        : [];

    let bestRelease: GithubReleasePayload | null = null;
    let bestVersion: string | null = null;
    for (const candidate of candidates) {
      const rawTag = typeof candidate.tag_name === "string" ? candidate.tag_name.trim() : "";
      if (candidate.draft || !rawTag.startsWith("v") || !parseSemver(rawTag)
        || (!allowPrerelease && (candidate.prerelease || rawTag.includes("-")))) {
        continue;
      }
      const normalized = rawTag.replace(/^v/i, "");
      if (!bestVersion || compareSemver(normalized, bestVersion) > 0) {
        bestVersion = normalized;
        bestRelease = candidate;
      }
    }

    if (!bestRelease || !bestVersion || compareSemver(bestVersion, options.currentVersion) <= 0) {
      return {
        status: !bestVersion ? "error" : !allowPrerelease && compareSemver(bestVersion, options.currentVersion) < 0
          ? "withdrawn" : "not-available",
        currentVersion: options.currentVersion,
        availableVersion: null,
        downloadUrl: fallbackReleaseUrl,
        releaseUrl: fallbackReleaseUrl,
      };
    }

    const base = `https://github.com/${owner}/${repo}/releases`;
    if (!await withinRollout(fetchFn, base, options.platform ?? process.platform, bestVersion, bestRelease,
      options.matchesRollout ?? (info => autoUpdater.isUserWithinRollout(info)))) {
      return {
        status: "not-available", currentVersion: options.currentVersion, availableVersion: null,
        downloadUrl: fallbackReleaseUrl, releaseUrl: fallbackReleaseUrl,
      };
    }
    const releaseUrl = `${base}/tag/v${bestVersion}`;
    const assetUrl = Array.isArray(bestRelease.assets)
      ? pickPlatformReleaseAsset(bestRelease.assets, {
        owner, repo, version: bestVersion,
        platform: options.platform ?? process.platform,
        arch: options.arch ?? process.arch,
        isPortable: options.isPortable,
      })
      : null;

    return {
      status: "available",
      currentVersion: options.currentVersion,
      availableVersion: bestVersion,
      downloadUrl: assetUrl ?? releaseUrl,
      releaseUrl,
    };
  } catch (error) {
    return {
      status: "error",
      currentVersion: options.currentVersion,
      availableVersion: null,
      downloadUrl: fallbackReleaseUrl,
      releaseUrl: fallbackReleaseUrl,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}

function markUpdaterSnapshot(snapshot: ReturnType<typeof createUpdaterSnapshot>): void {
  desktopUpdaterStore.setSnapshot(snapshot);
}

function isUpdaterSupported(options: DesktopUpdaterOptions): boolean {
  if (process.platform === "darwin") return false;
  if (!options.isPackaged) {
    return false;
  }

  if (options.isPortable) {
    return false;
  }

  return process.env.AI_NOVEL_DESKTOP_DISABLE_UPDATER?.trim() !== "true";
}

function hasPackagedUpdateFeedConfig(): boolean {
  return fs.existsSync(path.join(process.resourcesPath, "app-update.yml"));
}

export function initializeDesktopUpdater(options: DesktopUpdaterOptions): DesktopUpdaterController {
  const supported = isUpdaterSupported(options);
  const hasFeedConfig = !supported || hasPackagedUpdateFeedConfig();
  const unsupportedReason = process.platform === "darwin"
    ? "Mac 版请下载新版安装包后手动安装。"
    : !options.isPackaged
    ? "开发环境不下载安装包，请在正式安装版中检查更新。"
    : options.isPortable
      ? "便携版需要下载新版安装包后手动替换。"
      : !hasFeedConfig
        ? "此安装包未配置版本更新通道。"
        : "桌面版更新已被运行环境关闭。";

  const probeManualUpdate = async (): Promise<ManualUpdateProbeResult> => {
    if (process.env.AI_NOVEL_DESKTOP_DISABLE_UPDATER?.trim() === "true") {
      const releaseUrl = buildGithubReleasesUrl(options.githubOwner, options.githubRepo);
      return { status: "error", currentVersion: options.currentVersion, availableVersion: null, downloadUrl: releaseUrl, releaseUrl };
    }
    return probeGithubReleaseUpdate({
      currentVersion: options.currentVersion,
      updateChannel: options.updateChannel,
      isPortable: options.isPortable,
      githubOwner: options.githubOwner,
      githubRepo: options.githubRepo,
    });
  };

  markUpdaterSnapshot(createUpdaterSnapshot({
    status: supported && hasFeedConfig ? "idle" : "disabled",
    message: supported
      ? hasFeedConfig
        ? "可以检查桌面版更新。"
        : unsupportedReason
      : unsupportedReason,
    currentVersion: options.currentVersion,
    availableVersion: null,
    progressPercent: null,
    bytesPerSecond: null,
    channel: options.updateChannel,
    isPortable: options.isPortable,
    isPackaged: options.isPackaged,
    isSupported: supported && hasFeedConfig,
    canInstall: false,
    lastCheckedAt: null,
  }));

  if (!supported || !hasFeedConfig) {
    return {
      async checkForUpdates() {
        return undefined;
      },
      async downloadUpdate() {
        return undefined;
      },
      probeManualUpdate,
      quitAndInstall() {
        return undefined;
      },
      scheduleInitialCheck() {
        return undefined;
      },
    };
  }

  let installing = false;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = options.updateChannel === "beta";

  autoUpdater.on("checking-for-update", () => {
    appendDesktopLog("desktop.updater", "Checking GitHub Releases for desktop updates.");
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "checking",
      availableVersion: null,
      message: "正在检查桌面版更新。",
      canInstall: false,
      lastCheckedAt: new Date().toISOString(),
      progressPercent: null,
      bytesPerSecond: null,
    }));
  });

  autoUpdater.on("update-available", (info) => {
    appendDesktopLog("desktop.updater", `Update ${info.version} is available and waiting for download approval.`);
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "update-available",
      message: `桌面版 v${info.version} 可用，由你确认后开始下载。`,
      availableVersion: info.version,
      canInstall: false,
      progressPercent: null,
      bytesPerSecond: null,
      lastCheckedAt: new Date().toISOString(),
    }));
  });

  autoUpdater.on("update-not-available", () => {
    appendDesktopLog("desktop.updater", "No newer desktop build is available.");
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "not-available",
      message: "当前安装包符合此更新通道的最新版本。",
      availableVersion: null,
      canInstall: false,
      progressPercent: null,
      bytesPerSecond: null,
      lastCheckedAt: new Date().toISOString(),
    }));
  });

  autoUpdater.on("download-progress", (progress) => {
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "downloading",
      message: "正在下载桌面版更新。",
      progressPercent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      canInstall: false,
    }));
  });

  autoUpdater.on("update-downloaded", (info) => {
    appendDesktopLog("desktop.updater", `Update ${info.version} finished downloading and is ready to install.`);
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "downloaded",
      message: `桌面版 v${info.version} 准备完成，重启应用后安装。`,
      availableVersion: info.version,
      canInstall: true,
      progressPercent: 100,
      bytesPerSecond: null,
      lastCheckedAt: new Date().toISOString(),
    }));
  });

  const markError = (error: unknown) => {
    installing = false;
    logDesktopError("desktop.updater", error);
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "error",
      availableVersion: null,
      message: "未能完成版本检查，请确认网络连接后重试。",
      canInstall: false,
      progressPercent: null,
      bytesPerSecond: null,
      lastCheckedAt: new Date().toISOString(),
    }));
  };
  autoUpdater.on("error", markError);

  let checking: Promise<void> | null = null;
  const downloadUpdate = async (): Promise<void> => {
    const snapshot = desktopUpdaterStore.getSnapshot();
    if (checking || snapshot.status !== "update-available" || !snapshot.availableVersion) return;
    appendDesktopLog("desktop.updater", `Downloading approved update ${snapshot.availableVersion ?? "unknown"}.`);
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...snapshot,
      status: "downloading",
      message: "正在下载桌面版更新。",
      canInstall: false,
      progressPercent: 0,
      bytesPerSecond: null,
      lastCheckedAt: new Date().toISOString(),
    }));
    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      if (desktopUpdaterStore.getSnapshot().status === "downloading") markError(error);
      throw error;
    }
  };

  const checkForUpdates = (): Promise<void> => {
    if (checking) return checking;
    const { status } = desktopUpdaterStore.getSnapshot();
    if (status === "downloading" || status === "downloaded") return Promise.resolve();
    checking = Promise.resolve().then(async () => {
      await autoUpdater.checkForUpdates();
    }).catch(error => {
      if (desktopUpdaterStore.getSnapshot().status !== "error") markError(error);
      throw error;
    }).finally(() => { checking = null; });
    return checking;
  };

  const scheduleInitialCheck = (delayMs = 1_000): void => {
    const timer = setTimeout(() => {
      void checkForUpdates().catch((error) => {
        logDesktopError("desktop.updater.schedule", error);
      });
    }, delayMs);
    timer.unref();
  };

  return {
    checkForUpdates,
    downloadUpdate,
    probeManualUpdate,
    quitAndInstall() {
      const snapshot = desktopUpdaterStore.getSnapshot();
      if (installing || !snapshot.canInstall || snapshot.status !== "downloaded") return;
      installing = true;
      appendDesktopLog("desktop.updater", "Restarting app to apply downloaded update.");
      try {
        autoUpdater.quitAndInstall(false, true);
      } catch (error) {
        installing = false;
        throw error;
      }
    },
    scheduleInitialCheck,
  };
}
