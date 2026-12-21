import { APP_VERSION } from "@/lib/constants";
import releaseNotes from "../../../../docs/releases/release-notes.md?raw";
import { i18n } from "@/i18n";

export interface DesktopReleaseNotes {
  version: string;
  title: string;
  summary: string;
  items: string[];
  credits: string[];
  creditIntro?: string;
}

// The web and desktop announcements share the same versioned release history.
export function currentRelease(markdown: string, version = APP_VERSION): DesktopReleaseNotes {
  const block = markdown.split(/^### +/m).slice(1).find(section =>
    section.split(/\r?\n/, 1)[0].trim().match(/^\d{4}-\d{2}-\d{2}\s+·\s+v(\d+\.\d+\.\d+)$/)?.[1] === version,
  );
  const items: string[] = [];
  const credits: string[] = [];
  let summary: string | undefined;
  let creditIntro: string | undefined;
  let section = "";
  for (const raw of block?.split(/\r?\n/).slice(1) ?? []) {
    const line = raw.trim();
    if (line.startsWith("#### ")) {
      section = line.slice(5).trim();
    } else if (line.startsWith("- ")) {
      const list = section === "致谢" ? credits : items;
      list.push(line.slice(2).replace(/\[([^\]]+)\]\(https:\/\/github\.com\/[^)]+\)/g, "$1"));
    } else if (line && section === "致谢") {
      creditIntro ??= line;
    } else if (line && !section && !line.startsWith("#")) {
      summary ??= line;
    }
  }
  return {
    version, items, credits, creditIntro,
    get title() { return i18n.t("presentation.release.title", { ns: "layout" }); },
    get summary() { return summary ?? i18n.t("presentation.release.fallback", { ns: "layout" }); },
  };
}

export const CURRENT_DESKTOP_RELEASE_NOTES = currentRelease(releaseNotes);
