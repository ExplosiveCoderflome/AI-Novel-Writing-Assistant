import type { DiagnosticRuntimeKind } from "./types.js";

const STABLE_RELEASE_TAG_RE = /^v\d+\.\d+\.\d+$/;
const BETA_TAG_RE = /^(?:desktop-beta-|v\d+\.\d+\.\d+-)/;
const GENERIC_CHANNEL_RE = /^[a-z0-9][a-z0-9._-]{0,23}$/;
const BUILD_SHA_RE = /^[0-9a-f]{7,64}$/i;

export interface BuildGitMetadata {
  branch?: string | null;
  tags?: readonly string[] | null;
  sha?: string | null;
}

export interface BuildMetadataResolutionInput {
  env?: Record<string, string | undefined>;
  packagedChannel?: string | null;
  packagedSha?: string | null;
  defaultChannel?: string | null;
  git?: BuildGitMetadata | null;
  includeViteEnv?: boolean;
}

export interface ResolvedBuildMetadata {
  channel: string;
  sha: string;
}

export function normalizeBuildChannel(raw: string | null | undefined): string {
  const trimmed = raw?.trim().toLowerCase() ?? "";
  if (!trimmed) {
    return "";
  }
  if (trimmed === "release" || trimmed === "latest" || trimmed === "stable" || trimmed === "prod" || trimmed === "production") {
    return "release";
  }
  if (trimmed === "beta" || trimmed === "prerelease" || trimmed === "preview") {
    return "beta";
  }
  if (trimmed === "dev" || trimmed === "development" || trimmed === "local") {
    return "dev";
  }
  if (trimmed === "demo") {
    return "demo";
  }
  return GENERIC_CHANNEL_RE.test(trimmed) ? trimmed : "";
}

export function normalizeBuildSha(raw: string | null | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (!BUILD_SHA_RE.test(trimmed)) {
    return "";
  }
  return trimmed.slice(0, 8).toLowerCase();
}

export function isReleaseBuildChannel(channel: string | null | undefined): boolean {
  return normalizeBuildChannel(channel) === "release";
}

function inferChannelFromTagName(tagName: string): string {
  const trimmed = tagName.trim();
  if (!trimmed) {
    return "";
  }
  if (STABLE_RELEASE_TAG_RE.test(trimmed)) {
    return "release";
  }
  if (BETA_TAG_RE.test(trimmed)) {
    return "beta";
  }
  return "";
}

export function inferBuildChannelFromGitRef(input: {
  githubRef?: string | null;
  githubRefName?: string | null;
  githubRefType?: string | null;
  gitBranch?: string | null;
  gitTags?: readonly string[] | null;
}): string {
  const githubRef = input.githubRef?.trim() ?? "";
  const githubRefName = input.githubRefName?.trim() ?? "";
  const githubRefType = input.githubRefType?.trim().toLowerCase() ?? "";

  if (githubRef.startsWith("refs/tags/")) {
    const tagChannel = inferChannelFromTagName(githubRef.slice("refs/tags/".length));
    if (tagChannel) {
      return tagChannel;
    }
  }
  if (githubRef === "refs/heads/beta" || githubRef.startsWith("refs/heads/beta/")) {
    return "beta";
  }

  if (githubRefType === "tag" && githubRefName) {
    const tagChannel = inferChannelFromTagName(githubRefName);
    if (tagChannel) {
      return tagChannel;
    }
  }
  if (githubRefType === "branch" && (githubRefName === "beta" || githubRefName.startsWith("beta/"))) {
    return "beta";
  }

  const gitBranch = input.gitBranch?.trim() ?? "";
  if (gitBranch === "beta" || gitBranch.startsWith("beta/")) {
    return "beta";
  }

  const tags = input.gitTags ?? [];
  if (tags.some((tag) => STABLE_RELEASE_TAG_RE.test(tag.trim()))) {
    return "release";
  }
  if (tags.some((tag) => BETA_TAG_RE.test(tag.trim()))) {
    return "beta";
  }

  if (gitBranch && gitBranch !== "HEAD") {
    return "dev";
  }
  if (githubRef.startsWith("refs/heads/") || githubRefType === "branch") {
    return "dev";
  }

  return "";
}

function firstNormalized(
  candidates: readonly (string | null | undefined)[],
  normalize: (value: string | null | undefined) => string,
): string {
  for (const candidate of candidates) {
    const normalized = normalize(candidate);
    if (normalized) {
      return normalized;
    }
  }
  return "";
}

export function resolveBuildMetadataFromSources(input: BuildMetadataResolutionInput = {}): ResolvedBuildMetadata {
  const env = input.env ?? {};
  const includeViteEnv = input.includeViteEnv === true;

  const channelCandidates = [
    ...(includeViteEnv ? [env.VITE_APP_BUILD_CHANNEL] : []),
    env.AI_NOVEL_BUILD_CHANNEL,
    env.AI_NOVEL_RELEASE_CHANNEL,
    env.AI_NOVEL_UPDATE_CHANNEL,
    input.packagedChannel,
    input.defaultChannel,
  ];
  const channel = firstNormalized(channelCandidates, normalizeBuildChannel)
    || inferBuildChannelFromGitRef({
      githubRef: env.GITHUB_REF,
      githubRefName: env.GITHUB_REF_NAME,
      githubRefType: env.GITHUB_REF_TYPE,
      gitBranch: input.git?.branch,
      gitTags: input.git?.tags,
    });

  const shaCandidates = [
    ...(includeViteEnv ? [env.VITE_APP_BUILD_SHA] : []),
    env.AI_NOVEL_BUILD_SHA,
    env.GITHUB_SHA,
    env.DEMO_BUILD_COMMIT,
    env.APP_COMMIT,
    env.SOURCE_COMMIT,
    env.GIT_COMMIT,
    input.packagedSha,
    input.git?.sha,
  ];
  const sha = firstNormalized(shaCandidates, normalizeBuildSha);

  return { channel, sha };
}

export function formatAppDisplayVersion(
  version: string | null | undefined,
  options?: { channel?: string | null; sha?: string | null },
): string {
  const trimmed = version?.trim() ?? "";
  const base = !trimmed || trimmed === "0.0.0"
    ? "v0.0.0"
    : (trimmed.startsWith("v") ? trimmed : `v${trimmed}`);

  const channel = normalizeBuildChannel(options?.channel);
  const sha = normalizeBuildSha(options?.sha);
  if (isReleaseBuildChannel(channel)) {
    return base;
  }

  const parts = [channel, sha].filter(Boolean);
  if (parts.length === 0) {
    return base;
  }
  return `${base} (${parts.join(" · ")})`;
}

export function formatDiagnosticsRelease(
  runtime: DiagnosticRuntimeKind,
  version: string,
  options?: { channel?: string | null; sha?: string | null },
): string {
  const normalizedVersion = version.trim() || "0.0.0";
  const base = `anwa-${runtime}@${normalizedVersion}`;
  const channel = normalizeBuildChannel(options?.channel);
  const sha = normalizeBuildSha(options?.sha);

  if (isReleaseBuildChannel(channel) || (!channel && !sha)) {
    return base;
  }
  if (channel && sha) {
    return `${base}-${channel}+${sha}`;
  }
  if (channel) {
    return `${base}-${channel}`;
  }
  return `${base}+${sha}`;
}
