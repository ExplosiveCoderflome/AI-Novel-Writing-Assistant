import { buildGithubReleasesUrl, compareSemver } from "./updater";

export const RECOVERY_SIGNAL_INTERVAL_MS = 30_000;
export const RECOVERY_FULL_CHECK_MS = 180_000;
const FAST_WINDOW_MS = 30 * 60_000;

// A redirect is only a wake-up signal. Never download from it or accept it as an update.
export async function recoverySignal(feed: { owner: string; repo: string }, current: string,
  fetchImpl: typeof fetch = globalThis.fetch): Promise<"newer" | "unchanged" | "unavailable"> {
  try {
    const latest = buildGithubReleasesUrl(feed.owner, feed.repo);
    const response = await fetchImpl(latest, {
      method: "HEAD", redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(5_000),
    });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) return "unavailable";
    const target = new URL(location, latest);
    const prefix = latest.slice(0, -"latest".length) + "tag/v";
    const version = target.href.slice(prefix.length);
    if (!target.href.startsWith(prefix) || !/^\d+\.\d+\.\d+$/.test(version)) return "unavailable";
    return compareSemver(version, current) > 0 ? "newer" : "unchanged";
  } catch {
    // Network failures back off. Regular checks and the manual button remain independent.
    return "unavailable";
  }
}

export function recoveryDelay(elapsedMs: number, sinceFullCheckMs: number, failures: number, fast: boolean) {
  const remaining = Math.max(0, RECOVERY_FULL_CHECK_MS - sinceFullCheckMs);
  if (!fast || elapsedMs >= FAST_WINDOW_MS) return remaining;
  return Math.min(remaining, RECOVERY_SIGNAL_INTERVAL_MS * 2 ** Math.min(failures, 3));
}
