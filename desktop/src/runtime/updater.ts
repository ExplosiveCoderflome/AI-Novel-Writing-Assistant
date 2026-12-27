import fs from "node:fs";
import path from "node:path";
import { autoUpdater } from "electron-updater";
import { parse } from "yaml";
import { appendDesktopLog, logDesktopError } from "./logging";
import {
  createUpdaterSnapshot,
  desktopUpdaterStore,
  type DesktopUpdaterErrorCode,
} from "./state";

const DEFAULT_GITHUB_OWNER = "ExplosiveCoderflome";
const DEFAULT_GITHUB_REPO = "AI-Novel-Writing-Assistant";

export type DesktopUpdaterMessageKey =
  | "updaterIdle"
  | "updaterChecking"
  | "updaterAvailable"
  | "updaterNotAvailable"
  | "updaterDownloading"
  | "updaterDownloaded"
  | "updaterErrorManifestMissing"
  | "updaterErrorNetwork"
  | "updaterErrorUnknown"
  | "updaterDisabledMac"
  | "updaterDisabledDev"
  | "updaterDisabledPortable"
  | "updaterDisabledNoFeed"
  | "updaterDisabledByEnv";

const DEFAULT_UPDATER_MESSAGES: Record<DesktopUpdaterMessageKey, string> = {
  updaterIdle: "Ready to check for desktop updates.",
  updaterChecking: "Checking for desktop updates.",
  updaterAvailable: "Desktop v{{version}} is available. Download starts after your confirmation.",
  updaterNotAvailable: "No update is currently available for this device on this channel.",
  updaterDownloading: "Downloading the desktop update.",
  updaterDownloaded: "Desktop v{{version}} is ready to install after restarting the app.",
  updaterErrorManifestMissing:
    "Release files are still syncing or the update manifest is missing. Try again later, or download manually from GitHub Releases.",
  updaterErrorNetwork:
    "Could not reach the update server. Check your network or proxy settings and try again, or download manually from GitHub Releases.",
  updaterErrorUnknown:
    "Could not finish checking or downloading the update. Try again later, or download manually from GitHub Releases.",
  updaterDisabledMac: "On Mac, download the latest installer package and install it manually.",
  updaterDisabledDev: "Updates are not downloaded in development. Use an installed build to check for updates.",
  updaterDisabledPortable: "Portable builds must be updated by downloading the latest package and replacing it manually.",
  updaterDisabledNoFeed: "This installation does not have an update channel configured.",
  updaterDisabledByEnv: "Desktop updates are disabled by the runtime environment.",
};

function interpolateMessage(template: string, params?: Record<string, string>): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => params[key] ?? `{{${key}}}`);
}

export interface ManualUpdateProbeResult {
  status: "available" | "not-available" | "withdrawn" | "error";
  currentVersion: string;
  availableVersion: string | null;
  downloadUrl: string;
  releaseUrl: string;
  errorMessage?: string;
}

export interface CompleteGithubReleaseCandidate {
  version: string;
  tagName: string;
  manifestFile: string;
  manifestChannel: "beta" | "latest";
  downloadBaseUrl: string;
  releaseUrl: string;
  release: GithubReleasePayload;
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
  platform?: string;
  arch?: string;
  fetchImpl?: typeof fetch;
  translate?: (key: DesktopUpdaterMessageKey, params?: Record<string, string>) => string;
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

const MANIFEST_MISSING_CODES = new Set([
  "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND",
  "ERR_UPDATER_LATEST_VERSION_NOT_FOUND",
  "ERR_UPDATER_NO_PUBLISHED_VERSIONS",
  "ERR_UPDATER_INVALID_RELEASE_FEED",
]);

const NETWORK_ERROR_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "ESOCKETTIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
  "ABORT_ERR",
]);

const NETWORK_HTTP_ERROR_CODE_PATTERN = /^HTTP_ERROR_(?:408|429|5\d\d)$/i;

const MAX_NON_API_PROBE_RELEASES = 15;

const NETWORK_CODE_PATTERN =
  /^ERR_(?:INTERNET_DISCONNECTED|NETWORK_CHANGED|NAME_NOT_RESOLVED|CONNECTION_REFUSED|CONNECTION_RESET|CONNECTION_CLOSED|CONNECTION_ABORTED|CONNECTION_TIMED_OUT|TIMED_OUT|PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED|SSL_|CERT_|ADDRESS_UNREACHABLE)/i;

const NETWORK_MESSAGE_CODES_PATTERN =
  /\b(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ECONNABORTED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|ESOCKETTIMEDOUT|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET|ABORT_ERR)\b/i;

function isNetworkHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

function stripEmbeddedFeedXml(text: string): string {
  return text.replace(/,?\r?\nXML:\r?\n[\s\S]*$/i, "");
}

function extractErrorDetails(error: unknown): {
  codes: string[];
  statusCodes: number[];
  text: string;
} {
  const codes: string[] = [];
  const statusCodes: number[] = [];
  const textParts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;

  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current);
    if (typeof current === "object") {
      const record = current as Record<string, unknown>;
      if (typeof record.code === "string" && record.code.trim()) {
        codes.push(record.code.trim());
      }
      if (typeof record.statusCode === "number" && Number.isFinite(record.statusCode)) {
        statusCodes.push(record.statusCode);
      } else if (typeof record.status === "number" && Number.isFinite(record.status)) {
        statusCodes.push(record.status);
      }
      if (current instanceof Error) {
        const message = current.message ?? "";
        if (message) textParts.push(stripEmbeddedFeedXml(message));
        if (current.stack) {
          const stackWithoutMessage = message && current.stack.includes(message)
            ? current.stack.replace(message, "")
            : stripEmbeddedFeedXml(current.stack);
          if (stackWithoutMessage.trim()) textParts.push(stackWithoutMessage);
        }
      } else if (typeof record.message === "string" && record.message) {
        textParts.push(stripEmbeddedFeedXml(record.message));
      }
      current = record.cause;
    } else {
      textParts.push(stripEmbeddedFeedXml(String(current)));
      break;
    }
  }

  return { codes, statusCodes, text: textParts.join("\n") };
}

export function classifyDesktopUpdaterError(error: unknown): DesktopUpdaterErrorCode {
  const { codes, statusCodes, text } = extractErrorDetails(error);

  if (
    codes.some(
      (code) =>
        NETWORK_ERROR_CODES.has(code)
        || NETWORK_CODE_PATTERN.test(code)
        || NETWORK_HTTP_ERROR_CODE_PATTERN.test(code),
    )
    || statusCodes.some((status) => isNetworkHttpStatus(status))
    || /net::ERR_/i.test(text)
    || NETWORK_MESSAGE_CODES_PATTERN.test(text)
    || /\b(?:fetch failed|network error|network down|socket hang up|timed out|timeout|aborted|too many requests|rate limit(?:ed| exceeded)?)\b/i.test(text)
    || /\bhttp(?:error|\s+error)?\s*[: ]*(?:408|429|5\d\d)\b/i.test(text)
    || /\bHTTP_ERROR_(?:408|429|5\d\d)\b/i.test(text)
  ) {
    return "network";
  }

  const has404Signal =
    statusCodes.includes(404)
    || codes.some((code) => /^HTTP_ERROR_404$/i.test(code))
    || /\bhttp(?:error|\s+error)?\s*[: ]*404\b/i.test(text)
    || /\bHTTP_ERROR_404\b/i.test(text);

  if (
    !has404Signal
    && (
      statusCodes.some((status) => status >= 400 && status !== 404)
      || codes.some((code) => /^HTTP_ERROR_4(?:0[0-35-9]|[1-9]\d)$/i.test(code))
      || /\bhttp(?:error|\s+error)?\s*[: ]*4(?:0[0-35-9]|[1-9]\d)\b/i.test(text)
      || /\bHTTP_ERROR_4(?:0[0-35-9]|[1-9]\d)\b/i.test(text)
    )
  ) {
    return "unknown";
  }

  if (
    codes.some((code) => MANIFEST_MISSING_CODES.has(code) || /^HTTP_ERROR_404$/i.test(code))
    || statusCodes.includes(404)
    || /ERR_UPDATER_(?:CHANNEL_FILE_NOT_FOUND|LATEST_VERSION_NOT_FOUND|NO_PUBLISHED_VERSIONS|INVALID_RELEASE_FEED)/i.test(text)
    || /cannot find\s+\S+\.yml/i.test(text)
    || /missing platform update metadata/i.test(text)
    || /\b404\b.*(?:latest(?:-[\w-]+)?\.yml|beta(?:-[\w-]+)?\.yml|releases\/download|releases\/latest|releases\.atom)/i.test(text)
    || /(?:latest(?:-[\w-]+)?\.yml|beta(?:-[\w-]+)?\.yml|releases\/download).*\b404\b/i.test(text)
    || /\bhttp(?:error|\s+error)?\s*[: ]*404\b/i.test(text)
    || /\bHTTP_ERROR_404\b/i.test(text)
  ) {
    return "manifest-missing";
  }

  return "unknown";
}

export function isMissingReleaseManifestError(error: unknown): boolean {
  return classifyDesktopUpdaterError(error) === "manifest-missing";
}

function parseSemver(raw: string): [number, number, number, string] | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(cleaned);
  if (!match) {
    return null;
  }
  return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] || ""];
}

function comparePrereleaseIdentifiers(left: string, right: string): number {
  const leftIds = left.split(".");
  const rightIds = right.split(".");
  const numericPattern = /^\d+$/;
  const limit = Math.min(leftIds.length, rightIds.length);

  for (let index = 0; index < limit; index += 1) {
    const a = leftIds[index] ?? "";
    const b = rightIds[index] ?? "";
    if (a === b) continue;
    const aIsNum = numericPattern.test(a);
    const bIsNum = numericPattern.test(b);
    if (aIsNum && bIsNum) {
      const aVal = BigInt(a);
      const bVal = BigInt(b);
      if (aVal !== bVal) return aVal > bVal ? 1 : -1;
      continue;
    }
    if (aIsNum) return -1;
    if (bIsNum) return 1;
    return a < b ? -1 : 1;
  }

  if (leftIds.length === rightIds.length) return 0;
  return leftIds.length > rightIds.length ? 1 : -1;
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
  return comparePrereleaseIdentifiers(parsedLeft[3], parsedRight[3]);
}

export function buildGithubReleasesUrl(owner = DEFAULT_GITHUB_OWNER, repo = DEFAULT_GITHUB_REPO): string {
  return `https://github.com/${owner}/${repo}/releases/latest`;
}

export function getPlatformManifestSuffix(platform: string = process.platform, arch: string = process.arch): string {
  if (platform === "darwin") return "-mac";
  if (platform === "linux") return arch === "x64" ? "-linux" : `-linux-${arch}`;
  return "";
}

export function isEligibleReleaseForChannel(
  release: GithubReleasePayload,
  allowPrerelease: boolean,
): { version: string; isPrerelease: boolean } | null {
  if (!release || release.draft) return null;
  const rawTag = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  if (!rawTag.startsWith("v")) return null;
  const parsed = parseSemver(rawTag);
  if (!parsed) return null;
  const prereleasePart = parsed[3];
  const isPrerelease = Boolean(release.prerelease || prereleasePart);
  if (!allowPrerelease && isPrerelease) return null;
  if (allowPrerelease && prereleasePart && prereleasePart.split(".")[0]?.toLowerCase() !== "beta") {
    return null;
  }
  return { version: rawTag.replace(/^v/i, ""), isPrerelease };
}

export function findReleaseManifestAsset(
  release: GithubReleasePayload,
  options: { platform?: string; arch?: string; allowPrerelease: boolean },
): { fileName: string; manifestChannel: "beta" | "latest" } | null {
  if (!Array.isArray(release.assets) || release.assets.length === 0) return null;
  const suffix = getPlatformManifestSuffix(options.platform, options.arch);
  const parsed = typeof release.tag_name === "string" ? parseSemver(release.tag_name) : null;
  const isPrerelease = Boolean(release.prerelease || parsed?.[3]);
  const channels: Array<"beta" | "latest"> = !options.allowPrerelease
    ? ["latest"]
    : isPrerelease
      ? ["beta", "latest"]
      : ["latest", "beta"];

  for (const manifestChannel of channels) {
    const fileName = `${manifestChannel}${suffix}.yml`;
    if (release.assets.some((asset) => asset?.name === fileName)) {
      return { fileName, manifestChannel };
    }
  }
  return null;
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

function createRequestSignal(timeoutMs = 10_000): AbortSignal | undefined {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(timeoutMs)
    : undefined;
}

export function extractReleaseTagsFromAtomFeed(xml: string): string[] {
  const withoutContent = xml.replace(/<content\b[\s\S]*?<\/content>/gi, "");
  const entryPattern = /<entry\b[\s\S]*?<\/entry>/gi;
  const linkTagPattern = /<link\b[^>]*\bhref=["'][^"']*\/releases\/tag\/([^"'?#/\s]+)["']/i;
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const entryMatch of withoutContent.matchAll(entryPattern)) {
    const tagMatch = linkTagPattern.exec(entryMatch[0]);
    if (!tagMatch?.[1]) continue;
    let decoded = tagMatch[1];
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // Keep raw tag segment if percent-decoding fails.
    }
    if (decoded && !seen.has(decoded)) {
      seen.add(decoded);
      tags.push(decoded);
    }
  }

  return tags;
}

async function probeGithubManifestUrl(
  fetchFn: typeof fetch,
  url: string,
): Promise<"found" | "missing" | "error"> {
  try {
    let response = await fetchFn(url, {
      method: "HEAD",
      cache: "no-store",
      signal: createRequestSignal(),
    });
    if (response.status === 405) {
      response = await fetchFn(url, {
        method: "GET",
        cache: "no-store",
        signal: createRequestSignal(),
      });
    }
    if (response.ok) return "found";
    if (response.status === 404 || response.status === 410) return "missing";
    return "error";
  } catch {
    return "error";
  }
}

async function probeReleaseManifestCandidate(
  fetchFn: typeof fetch,
  releasesBase: string,
  eligible: { version: string; isPrerelease: boolean },
  options: { platform: string; arch: string; allowPrerelease: boolean },
): Promise<{ status: "found"; candidate: CompleteGithubReleaseCandidate } | { status: "missing" | "error" }> {
  const suffix = getPlatformManifestSuffix(options.platform, options.arch);
  const tagName = `v${eligible.version}`;
  const channels: Array<"beta" | "latest"> = !options.allowPrerelease
    ? ["latest"]
    : eligible.isPrerelease
      ? ["beta", "latest"]
      : ["latest", "beta"];

  for (const manifestChannel of channels) {
    const manifestFile = `${manifestChannel}${suffix}.yml`;
    const manifestUrl = `${releasesBase}/download/${tagName}/${manifestFile}`;
    const result = await probeGithubManifestUrl(fetchFn, manifestUrl);
    if (result === "found") {
      return {
        status: "found",
        candidate: {
          version: eligible.version,
          tagName,
          manifestFile,
          manifestChannel,
          downloadBaseUrl: `${releasesBase}/download/${tagName}/`,
          releaseUrl: `${releasesBase}/tag/${tagName}`,
          release: {
            tag_name: tagName,
            draft: false,
            prerelease: eligible.isPrerelease,
            assets: [{ name: manifestFile }],
          },
        },
      };
    }
    if (result === "error") {
      return { status: "error" };
    }
  }

  return { status: "missing" };
}

export async function findLatestCompleteGithubRelease(options: {
  updateChannel: string;
  githubOwner?: string;
  githubRepo?: string;
  platform?: string;
  arch?: string;
  fetchImpl?: typeof fetch;
}): Promise<CompleteGithubReleaseCandidate | null> {
  const owner = options.githubOwner?.trim() || DEFAULT_GITHUB_OWNER;
  const repo = options.githubRepo?.trim() || DEFAULT_GITHUB_REPO;
  const allowPrerelease = options.updateChannel === "beta";
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== "function") return null;

  const releasesBase = `https://github.com/${owner}/${repo}/releases`;
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/releases?per_page=15`;
  let apiSucceeded = false;

  try {
    const response = await fetchFn(apiUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Biz-Novel-Studio-Desktop-Updater",
      },
      signal: createRequestSignal(),
    });
    if (response.ok) {
      apiSucceeded = true;
      const payload: unknown = await response.json();
      const candidates: GithubReleasePayload[] = Array.isArray(payload)
        ? (payload as GithubReleasePayload[])
        : payload && typeof payload === "object"
          ? [payload as GithubReleasePayload]
          : [];

      let best: CompleteGithubReleaseCandidate | null = null;
      for (const release of candidates) {
        const eligible = isEligibleReleaseForChannel(release, allowPrerelease);
        if (!eligible) continue;
        const manifest = findReleaseManifestAsset(release, { platform, arch, allowPrerelease });
        if (!manifest) continue;
        if (!best || compareSemver(eligible.version, best.version) > 0) {
          const tagName = `v${eligible.version}`;
          best = {
            version: eligible.version,
            tagName,
            manifestFile: manifest.fileName,
            manifestChannel: manifest.manifestChannel,
            downloadBaseUrl: `${releasesBase}/download/${tagName}/`,
            releaseUrl: `${releasesBase}/tag/${tagName}`,
            release,
          };
        }
      }
      if (best) return best;
      return null;
    }
  } catch {
    // Fall through to the non-API GitHub release endpoints below.
  }

  if (apiSucceeded) return null;

  type LatestEndpointResult =
    | { status: "found"; candidate: CompleteGithubReleaseCandidate; version: string }
    | { status: "missing"; version: string }
    | { status: "error"; version: string | null };

  const probedVersions = new Set<string>();
  const tryLatestEndpoint = async (): Promise<LatestEndpointResult> => {
    try {
      const latestResponse = await fetchFn(`${releasesBase}/latest`, {
        headers: {
          Accept: "application/json",
          "User-Agent": "Biz-Novel-Studio-Desktop-Updater",
        },
        signal: createRequestSignal(),
      });
      if (!latestResponse.ok) return { status: "error", version: null };
      const latestPayload = (await latestResponse.json()) as {
        tag_name?: unknown;
        draft?: unknown;
        prerelease?: unknown;
      };
      const rawTag = typeof latestPayload?.tag_name === "string" ? latestPayload.tag_name.trim() : "";
      const eligible = isEligibleReleaseForChannel(
        {
          tag_name: rawTag,
          draft: latestPayload?.draft === true,
          prerelease: latestPayload?.prerelease === true,
        },
        allowPrerelease,
      );
      if (!eligible) return { status: "error", version: null };
      if (probedVersions.has(eligible.version)) {
        return { status: "missing", version: eligible.version };
      }
      probedVersions.add(eligible.version);
      const probed = await probeReleaseManifestCandidate(fetchFn, releasesBase, eligible, {
        platform,
        arch,
        allowPrerelease,
      });
      if (probed.status === "found") {
        return { status: "found", candidate: probed.candidate, version: eligible.version };
      }
      return { status: probed.status, version: eligible.version };
    } catch {
      return { status: "error", version: null };
    }
  };

  const tryAtomFeed = async (maxVersion?: string): Promise<CompleteGithubReleaseCandidate | null> => {
    try {
      const atomResponse = await fetchFn(`${releasesBase}.atom`, {
        headers: {
          Accept: "application/atom+xml, application/xml, text/xml, */*",
          "User-Agent": "Biz-Novel-Studio-Desktop-Updater",
        },
        signal: createRequestSignal(),
      });
      if (!atomResponse.ok) return null;
      const xml = await atomResponse.text();
      const eligibleByVersion = new Map<string, { version: string; isPrerelease: boolean }>();
      for (const rawTag of extractReleaseTagsFromAtomFeed(xml)) {
        const eligible = isEligibleReleaseForChannel({ tag_name: rawTag, draft: false }, allowPrerelease);
        if (!eligible || probedVersions.has(eligible.version) || eligibleByVersion.has(eligible.version)) {
          continue;
        }
        // releases.atom omits the prerelease flag, so cap stable-channel candidates at the
        // latest confirmed stable tag from /releases/latest to avoid serving stable-tagged betas.
        if (maxVersion && compareSemver(eligible.version, maxVersion) > 0) {
          continue;
        }
        eligibleByVersion.set(eligible.version, eligible);
      }

      const sortedCandidates = [...eligibleByVersion.values()]
        .sort((left, right) => compareSemver(right.version, left.version))
        .slice(0, MAX_NON_API_PROBE_RELEASES);

      for (const eligible of sortedCandidates) {
        probedVersions.add(eligible.version);
        const probed = await probeReleaseManifestCandidate(fetchFn, releasesBase, eligible, {
          platform,
          arch,
          allowPrerelease,
        });
        if (probed.status === "found") return probed.candidate;
        if (probed.status === "error") return null;
      }
      return null;
    } catch {
      return null;
    }
  };

  if (allowPrerelease) {
    const atomCandidate = await tryAtomFeed();
    if (atomCandidate) return atomCandidate;
    const latestResult = await tryLatestEndpoint();
    return latestResult.status === "found" ? latestResult.candidate : null;
  }
  const latestResult = await tryLatestEndpoint();
  if (latestResult.status === "found") return latestResult.candidate;
  if (latestResult.status !== "missing") return null;
  return tryAtomFeed(latestResult.version);
}

// Use the installed updater's persistent cohort even on manual-only platforms.
async function withinRollout(
  fetchFn: typeof fetch,
  base: string,
  platform: string,
  arch: string,
  version: string,
  release: GithubReleasePayload,
  matches: typeof autoUpdater.isUserWithinRollout,
): Promise<boolean> {
  const suffix = getPlatformManifestSuffix(platform, arch);
  const parsed = typeof release.tag_name === "string" ? parseSemver(release.tag_name) : null;
  const isPrerelease = Boolean(release.prerelease || parsed?.[3]);
  const names = isPrerelease ? ["beta", "latest"] : ["latest"];
  const name = names.map(channel => `${channel}${suffix}.yml`)
    .find(file => release.assets?.some(asset => asset.name === file));
  if (!name) throw new Error("Missing platform update metadata");
  const response = await fetchFn(`${base}/download/v${version}/${name}`, {
    cache: "no-store", signal: createRequestSignal(),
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
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  const apiUrl = `https://api.github.com/repos/${owner}/${repo}/releases?per_page=15`;

  try {
    const response = await fetchFn(apiUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "Biz-Novel-Studio-Desktop-Recovery",
      },
      signal: createRequestSignal(),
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

    let bestCompleteRelease: GithubReleasePayload | null = null;
    let bestCompleteVersion: string | null = null;
    let bestAnyRelease: GithubReleasePayload | null = null;
    let bestAnyVersion: string | null = null;

    for (const candidate of candidates) {
      const eligible = isEligibleReleaseForChannel(candidate, allowPrerelease);
      if (!eligible) continue;
      const normalized = eligible.version;
      if (!bestAnyVersion || compareSemver(normalized, bestAnyVersion) > 0) {
        bestAnyVersion = normalized;
        bestAnyRelease = candidate;
      }
      if (findReleaseManifestAsset(candidate, { platform, arch, allowPrerelease })) {
        if (!bestCompleteVersion || compareSemver(normalized, bestCompleteVersion) > 0) {
          bestCompleteVersion = normalized;
          bestCompleteRelease = candidate;
        }
      }
    }

    const bestRelease = bestCompleteRelease ?? bestAnyRelease;
    const bestVersion = bestCompleteRelease ? bestCompleteVersion : bestAnyVersion;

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
    if (!await withinRollout(fetchFn, base, platform, arch, bestVersion, bestRelease,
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
        platform,
        arch,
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
  if ((options.platform ?? process.platform) === "darwin") return false;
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
  const owner = options.githubOwner?.trim() || DEFAULT_GITHUB_OWNER;
  const repo = options.githubRepo?.trim() || DEFAULT_GITHUB_REPO;
  const defaultReleaseUrl = buildGithubReleasesUrl(owner, repo);
  const allowPrerelease = options.updateChannel === "beta";
  const t = (key: DesktopUpdaterMessageKey, params?: Record<string, string>): string => {
    if (options.translate) {
      return options.translate(key, params);
    }
    return interpolateMessage(DEFAULT_UPDATER_MESSAGES[key], params);
  };

  const supported = isUpdaterSupported(options);
  const hasFeedConfig = !supported || hasPackagedUpdateFeedConfig();
  const unsupportedReason = (options.platform ?? process.platform) === "darwin"
    ? t("updaterDisabledMac")
    : !options.isPackaged
      ? t("updaterDisabledDev")
      : options.isPortable
        ? t("updaterDisabledPortable")
        : !hasFeedConfig
          ? t("updaterDisabledNoFeed")
          : t("updaterDisabledByEnv");

  const probeManualUpdate = async (): Promise<ManualUpdateProbeResult> => {
    if (process.env.AI_NOVEL_DESKTOP_DISABLE_UPDATER?.trim() === "true") {
      return {
        status: "error",
        currentVersion: options.currentVersion,
        availableVersion: null,
        downloadUrl: defaultReleaseUrl,
        releaseUrl: defaultReleaseUrl,
      };
    }
    return probeGithubReleaseUpdate({
      currentVersion: options.currentVersion,
      updateChannel: options.updateChannel,
      isPortable: options.isPortable,
      githubOwner: owner,
      githubRepo: repo,
      platform: options.platform,
      arch: options.arch,
      fetchImpl: options.fetchImpl,
    });
  };

  markUpdaterSnapshot(createUpdaterSnapshot({
    status: supported && hasFeedConfig ? "idle" : "disabled",
    message: supported
      ? hasFeedConfig
        ? t("updaterIdle")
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
    errorCode: null,
    releaseUrl: defaultReleaseUrl,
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
  let usingFallbackFeed = false;
  let suppressPrimaryAutoUpdaterError = false;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.allowPrerelease = allowPrerelease;

  const restorePrimaryGithubFeed = () => {
    if (usingFallbackFeed && typeof autoUpdater.setFeedURL === "function") {
      autoUpdater.setFeedURL({
        provider: "github",
        owner,
        repo,
        releaseType: allowPrerelease ? "prerelease" : "release",
      });
      usingFallbackFeed = false;
    }
  };

  autoUpdater.on("checking-for-update", () => {
    appendDesktopLog("desktop.updater", "Checking GitHub Releases for desktop updates.");
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "checking",
      availableVersion: null,
      message: t("updaterChecking"),
      canInstall: false,
      errorCode: null,
      releaseUrl: defaultReleaseUrl,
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
      message: t("updaterAvailable", { version: info.version }),
      availableVersion: info.version,
      canInstall: false,
      errorCode: null,
      releaseUrl: desktopUpdaterStore.getSnapshot().releaseUrl ?? defaultReleaseUrl,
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
      message: t("updaterNotAvailable"),
      availableVersion: null,
      canInstall: false,
      errorCode: null,
      releaseUrl: desktopUpdaterStore.getSnapshot().releaseUrl ?? defaultReleaseUrl,
      progressPercent: null,
      bytesPerSecond: null,
      lastCheckedAt: new Date().toISOString(),
    }));
  });

  autoUpdater.on("download-progress", (progress) => {
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "downloading",
      message: t("updaterDownloading"),
      progressPercent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      canInstall: false,
      errorCode: null,
    }));
  });

  autoUpdater.on("update-downloaded", (info) => {
    appendDesktopLog("desktop.updater", `Update ${info.version} finished downloading and is ready to install.`);
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "downloaded",
      message: t("updaterDownloaded", { version: info.version }),
      availableVersion: info.version,
      canInstall: true,
      errorCode: null,
      releaseUrl: desktopUpdaterStore.getSnapshot().releaseUrl ?? defaultReleaseUrl,
      progressPercent: 100,
      bytesPerSecond: null,
      lastCheckedAt: new Date().toISOString(),
    }));
  });

  const errorMessageKey = (errorCode: DesktopUpdaterErrorCode): DesktopUpdaterMessageKey => {
    if (errorCode === "manifest-missing") return "updaterErrorManifestMissing";
    if (errorCode === "network") return "updaterErrorNetwork";
    return "updaterErrorUnknown";
  };

  const markError = (error: unknown, forcedCode?: DesktopUpdaterErrorCode) => {
    installing = false;
    const errorCode = forcedCode ?? classifyDesktopUpdaterError(error);
    logDesktopError("desktop.updater", error);
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...desktopUpdaterStore.getSnapshot(),
      status: "error",
      availableVersion: null,
      errorCode,
      releaseUrl: defaultReleaseUrl,
      message: t(errorMessageKey(errorCode)),
      canInstall: false,
      progressPercent: null,
      bytesPerSecond: null,
      lastCheckedAt: new Date().toISOString(),
    }));
  };

  autoUpdater.on("error", (error) => {
    if (suppressPrimaryAutoUpdaterError) {
      logDesktopError("desktop.updater.primary", error);
      return;
    }
    markError(error);
  });

  let checking: Promise<void> | null = null;
  const downloadUpdate = async (): Promise<void> => {
    const snapshot = desktopUpdaterStore.getSnapshot();
    if (checking || snapshot.status !== "update-available" || !snapshot.availableVersion) return;
    appendDesktopLog("desktop.updater", `Downloading approved update ${snapshot.availableVersion ?? "unknown"}.`);
    markUpdaterSnapshot(createUpdaterSnapshot({
      ...snapshot,
      status: "downloading",
      message: t("updaterDownloading"),
      canInstall: false,
      errorCode: null,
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
      restorePrimaryGithubFeed();
      try {
        suppressPrimaryAutoUpdaterError = true;
        await autoUpdater.checkForUpdates();
      } catch (primaryError) {
        if (!isMissingReleaseManifestError(primaryError)) {
          markError(primaryError);
          throw primaryError;
        }

        appendDesktopLog(
          "desktop.updater",
          "Primary update feed is missing release manifest; falling back to latest complete GitHub Release.",
        );
        const fallback = await findLatestCompleteGithubRelease({
          updateChannel: options.updateChannel,
          githubOwner: owner,
          githubRepo: repo,
          platform: options.platform,
          arch: options.arch,
          fetchImpl: options.fetchImpl,
        });
        if (!fallback) {
          markError(primaryError, "manifest-missing");
          throw primaryError;
        }
        if (compareSemver(fallback.version, options.currentVersion) <= 0) {
          appendDesktopLog(
            "desktop.updater",
            `Latest complete release v${fallback.version} is not newer than current v${options.currentVersion}.`,
          );
          markUpdaterSnapshot(createUpdaterSnapshot({
            ...desktopUpdaterStore.getSnapshot(),
            status: "not-available",
            availableVersion: null,
            errorCode: null,
            releaseUrl: fallback.releaseUrl,
            message: t("updaterNotAvailable"),
            canInstall: false,
            progressPercent: null,
            bytesPerSecond: null,
            lastCheckedAt: new Date().toISOString(),
          }));
          return;
        }
        if (typeof autoUpdater.setFeedURL !== "function") {
          markError(primaryError, "manifest-missing");
          throw primaryError;
        }

        autoUpdater.setFeedURL({
          provider: "generic",
          url: fallback.downloadBaseUrl,
          channel: fallback.manifestChannel,
          useMultipleRangeRequest: false,
        });
        usingFallbackFeed = true;
        autoUpdater.allowDowngrade = false;
        autoUpdater.autoDownload = false;

        try {
          await autoUpdater.checkForUpdates();
          const afterFallback = desktopUpdaterStore.getSnapshot();
          if (afterFallback.status === "update-available") {
            markUpdaterSnapshot(createUpdaterSnapshot({
              ...afterFallback,
              errorCode: null,
              releaseUrl: fallback.releaseUrl,
            }));
          }
        } catch (fallbackError) {
          restorePrimaryGithubFeed();
          const fallbackCode = classifyDesktopUpdaterError(fallbackError) === "network"
            ? "network"
            : "manifest-missing";
          markError(fallbackError, fallbackCode);
          throw fallbackError;
        }
      } finally {
        suppressPrimaryAutoUpdaterError = false;
      }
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
