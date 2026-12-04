import UiText from "@/components/i18n/LocalizedText";
import { i18n } from "@/i18n";
import type { ComicSourceType } from "@/api/comic";

export const COMIC_SOURCES = ["novel_import", "original", "text_import", "comic_import"] as const satisfies readonly ComicSourceType[];
export const COMIC_STYLES = ["webtoon_color", "bl_manga", "shounen_bw", "ink_traditional", "chibi", "realistic"] as const;

const PROJECT_STATUSES = ["draft", "outlined", "scripted", "completed"] as const;

export function comicStatusLabel(status: string) {
  const known = PROJECT_STATUSES.find(value => value === status);
  return known ? i18n.t(`presentation.status.${known}`, { ns: "comic" }) : status;
}

export function comicSourceLabel(source: ComicSourceType, projectDetail = false) {
  if (projectDetail && (source === "novel_import" || source === "original")) {
    return i18n.t(`presentation.projectSource.${source}`, { ns: "comic" });
  }
  return COMIC_SOURCES.includes(source) ? i18n.t(`presentation.source.${source}`, { ns: "comic" }) : source;
}

export interface ComicFormatDef {
  value: string;
  label: string;
  desc: string;
  tag: string;
  imageSize: string;
  promptKeywords: string;
  layoutSvg: React.ReactNode;
}

const formats = [
  {
    value: "webtoon",
    imageSize: "1024x1536",
    promptKeywords: "webtoon vertical strip panel, tall single frame, mobile scroll comic",
    layoutSvg: (
      <svg viewBox="0 0 60 90" className="w-full h-full">
        <rect x="4" y="4" width="52" height="24" rx="2" fill="currentColor" opacity="0.15" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="33" width="52" height="24" rx="2" fill="currentColor" opacity="0.1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="62" width="52" height="24" rx="2" fill="currentColor" opacity="0.08" stroke="currentColor" strokeWidth="1.5" />
        <line x1="30" y1="10" x2="30" y2="22" stroke="currentColor" strokeWidth="0.8" opacity="0.3" />
        <circle cx="20" cy="16" r="4" fill="currentColor" opacity="0.2" />
      </svg>
    ),
  },
  {
    value: "4koma",
    imageSize: "1024x1536",
    promptKeywords: "4-koma manga layout, four equal vertical panels in one image, sequential comic strip",
    layoutSvg: (
      <svg viewBox="0 0 60 90" className="w-full h-full">
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x="8" y={4 + i * 21} width="44" height="18" rx="1.5" fill="currentColor" opacity={0.18 - i * 0.02} stroke="currentColor" strokeWidth="1.5" />
        ))}
        <text x="30" y="15" textAnchor="middle" fontSize="5" fill="currentColor" opacity="0.4"><UiText namespace="comic" messageKey="presentation.beats.setup" /></text>
        <text x="30" y="36" textAnchor="middle" fontSize="5" fill="currentColor" opacity="0.4"><UiText namespace="comic" messageKey="presentation.beats.development" /></text>
        <text x="30" y="57" textAnchor="middle" fontSize="5" fill="currentColor" opacity="0.4"><UiText namespace="comic" messageKey="presentation.beats.twist" /></text>
        <text x="30" y="78" textAnchor="middle" fontSize="5" fill="currentColor" opacity="0.4"><UiText namespace="comic" messageKey="presentation.beats.ending" /></text>
      </svg>
    ),
  },
  {
    value: "single_page",
    imageSize: "1024x1536",
    promptKeywords: "single page manga layout, multiple panels varied sizes, dynamic panel composition, Japanese manga page",
    layoutSvg: (
      <svg viewBox="0 0 60 90" className="w-full h-full">
        <rect x="4" y="4" width="52" height="36" rx="2" fill="currentColor" opacity="0.15" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="44" width="24" height="24" rx="2" fill="currentColor" opacity="0.12" stroke="currentColor" strokeWidth="1.5" />
        <rect x="32" y="44" width="24" height="24" rx="2" fill="currentColor" opacity="0.1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="72" width="16" height="14" rx="2" fill="currentColor" opacity="0.08" stroke="currentColor" strokeWidth="1.5" />
        <rect x="24" y="72" width="32" height="14" rx="2" fill="currentColor" opacity="0.1" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    ),
  },
  {
    value: "cinematic",
    imageSize: "1536x1024",
    promptKeywords: "cinematic widescreen panel, film storyboard style, letterbox 16:9 format, movie scene composition",
    layoutSvg: (
      <svg viewBox="0 0 90 60" className="w-full h-full">
        <rect x="4" y="8" width="82" height="18" rx="2" fill="currentColor" opacity="0.15" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="30" width="38" height="18" rx="2" fill="currentColor" opacity="0.12" stroke="currentColor" strokeWidth="1.5" />
        <rect x="48" y="30" width="38" height="18" rx="2" fill="currentColor" opacity="0.1" stroke="currentColor" strokeWidth="1.5" />
        <line x1="4" y1="52" x2="86" y2="52" stroke="currentColor" strokeWidth="0.5" strokeDasharray="3,2" opacity="0.2" />
        <line x1="4" y1="4" x2="86" y2="4" stroke="currentColor" strokeWidth="0.5" strokeDasharray="3,2" opacity="0.2" />
      </svg>
    ),
  },
  {
    value: "chat_comic",
    imageSize: "1024x1536",
    promptKeywords: "chat comic style, messenger conversation bubbles, LINE webtoon chat format, casual slice of life",
    layoutSvg: (
      <svg viewBox="0 0 60 90" className="w-full h-full">
        <rect x="4" y="6" width="52" height="22" rx="2" fill="currentColor" opacity="0.08" stroke="currentColor" strokeWidth="1" />
        <rect x="8" y="10" width="28" height="8" rx="4" fill="currentColor" opacity="0.2" />
        <rect x="8" y="22" width="20" height="4" rx="2" fill="currentColor" opacity="0.15" />
        <rect x="4" y="32" width="52" height="22" rx="2" fill="currentColor" opacity="0.08" stroke="currentColor" strokeWidth="1" />
        <rect x="24" y="36" width="28" height="8" rx="4" fill="currentColor" opacity="0.2" />
        <rect x="32" y="48" width="20" height="4" rx="2" fill="currentColor" opacity="0.15" />
        <rect x="4" y="58" width="52" height="22" rx="2" fill="currentColor" opacity="0.08" stroke="currentColor" strokeWidth="1" />
        <rect x="8" y="62" width="26" height="8" rx="4" fill="currentColor" opacity="0.2" />
        <circle cx="50" cy="66" r="5" fill="currentColor" opacity="0.15" />
      </svg>
    ),
  },
  {
    value: "chibi_comic",
    imageSize: "1024x1024",
    promptKeywords: "chibi SD manga style, cute super-deformed proportions, kawaii comic panel, round adorable characters",
    layoutSvg: (
      <svg viewBox="0 0 60 60" className="w-full h-full">
        <rect x="4" y="4" width="24" height="24" rx="2" fill="currentColor" opacity="0.12" stroke="currentColor" strokeWidth="1.5" />
        <rect x="32" y="4" width="24" height="24" rx="2" fill="currentColor" opacity="0.1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="32" width="24" height="24" rx="2" fill="currentColor" opacity="0.1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="32" y="32" width="24" height="24" rx="2" fill="currentColor" opacity="0.12" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="16" cy="14" r="5" fill="currentColor" opacity="0.25" />
        <circle cx="44" cy="14" r="5" fill="currentColor" opacity="0.2" />
        <circle cx="16" cy="44" r="5" fill="currentColor" opacity="0.2" />
        <circle cx="44" cy="44" r="5" fill="currentColor" opacity="0.25" />
      </svg>
    ),
  },
  {
    value: "ink_comic",
    imageSize: "1024x1536",
    promptKeywords: "Chinese ink wash painting comic, traditional brush style, xieyi brushwork, classical Chinese aesthetic, negative space",
    layoutSvg: (
      <svg viewBox="0 0 60 90" className="w-full h-full">
        <rect x="4" y="4" width="52" height="40" rx="2" fill="currentColor" opacity="0.08" stroke="currentColor" strokeWidth="1" strokeDasharray="3,2" />
        <path d="M10 30 Q30 10 50 25" stroke="currentColor" strokeWidth="1.5" fill="none" opacity="0.3" />
        <path d="M15 35 Q25 20 35 32" stroke="currentColor" strokeWidth="1" fill="none" opacity="0.2" />
        <rect x="4" y="50" width="24" height="36" rx="2" fill="currentColor" opacity="0.08" stroke="currentColor" strokeWidth="1" strokeDasharray="3,2" />
        <rect x="32" y="50" width="24" height="36" rx="2" fill="currentColor" opacity="0.06" stroke="currentColor" strokeWidth="1" strokeDasharray="3,2" />
        <line x1="20" y1="54" x2="20" y2="82" stroke="currentColor" strokeWidth="0.8" opacity="0.15" />
      </svg>
    ),
  },
  {
    value: "drama_screenshot",
    imageSize: "1024x1536",
    promptKeywords: "vertical short drama screenshot style, subtitle bar at bottom, TV drama still frame, cinematic vertical video",
    layoutSvg: (
      <svg viewBox="0 0 60 90" className="w-full h-full">
        <rect x="4" y="4" width="52" height="70" rx="3" fill="currentColor" opacity="0.1" stroke="currentColor" strokeWidth="1.5" />
        <rect x="4" y="68" width="52" height="16" rx="0" fill="currentColor" opacity="0.2" />
        <line x1="10" y1="74" x2="50" y2="74" stroke="white" strokeWidth="1" opacity="0.4" />
        <line x1="14" y1="79" x2="46" y2="79" stroke="white" strokeWidth="0.8" opacity="0.3" />
        <circle cx="30" cy="32" r="10" fill="currentColor" opacity="0.15" />
        <circle cx="30" cy="32" r="5" fill="currentColor" opacity="0.2" />
      </svg>
    ),
  },
] as const;

export const COMIC_FORMATS: ComicFormatDef[] = formats.map(format => ({
  ...format,
  get label() { return i18n.t(`presentation.formats.${format.value}.label`, { ns: "comic" }); },
  get desc() { return i18n.t(`presentation.formats.${format.value}.desc`, { ns: "comic" }); },
  get tag() { return i18n.t(`presentation.formats.${format.value}.tag`, { ns: "comic" }); },
}));
