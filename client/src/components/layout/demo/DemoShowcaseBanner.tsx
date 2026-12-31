import { BookOpenText, ExternalLink, FileText, GitBranch, Globe2, Sparkles, UsersRound, WandSparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { DESKTOP_RELEASES_URL, useDemoSession } from "./DemoRuntime";

interface ShowcaseNovelRef {
  id: string;
  title: string;
}

export function DemoShowcaseBanner(props: {
  featuredNovel?: ShowcaseNovelRef | null;
}) {
  const demo = useDemoSession();
  const { t } = useTranslation("demo");
  if (!demo) return null;

  const wipeHourLabel = String(demo.compliance?.nightlyWipeHourUtc8 ?? 4).padStart(2, "0");
  const novelId = props.featuredNovel?.id;
  const novelBase = novelId ? `/novels/${encodeURIComponent(novelId)}/edit` : null;

  const layers = [
    {
      key: "world",
      label: t("showcaseLayerWorld"),
      to: novelBase ? `${novelBase}?stage=world` : "/worlds",
      icon: Globe2,
    },
    {
      key: "characters",
      label: t("showcaseLayerCharacters"),
      to: novelBase ? `${novelBase}?stage=character` : "/base-characters",
      icon: UsersRound,
    },
    {
      key: "outline",
      label: t("showcaseLayerOutline"),
      to: novelBase ? `${novelBase}?stage=outline` : "/outlines",
      icon: FileText,
    },
    {
      key: "payoffs",
      label: t("showcaseLayerPayoffs"),
      to: novelBase ? `${novelBase}?stage=pipeline` : "/novels",
      icon: GitBranch,
    },
    {
      key: "style",
      label: t("showcaseLayerStyle"),
      to: "/style-engine",
      icon: WandSparkles,
    },
    {
      key: "chapters",
      label: t("showcaseLayerChapters"),
      to: novelBase ? `${novelBase}?stage=chapter` : "/novels",
      icon: BookOpenText,
    },
  ];

  return (
    <section
      aria-label={t("showcaseBannerTitle")}
      className="space-y-4 rounded-xl bg-muted/40 px-5 py-4"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t("showcaseBannerEyebrow")}</span>
          </div>
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("showcaseBannerTitle")}
          </h2>
          <p className="max-w-3xl text-sm leading-6 text-muted-foreground">
            {t("showcaseBannerDescription", { hour: wipeHourLabel })}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {novelBase ? (
            <Button asChild size="sm">
              <Link to={`${novelBase}?stage=basic`}>{t("showcaseOpenSampleBook")}</Link>
            </Button>
          ) : null}
          <Button asChild size="sm" variant="outline">
            <a href={demo.downloadUrl || DESKTOP_RELEASES_URL} target="_blank" rel="noreferrer">
              <span>{t("showcaseDownloadLocal")}</span>
              <ExternalLink className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
        {layers.map((layer) => {
          const Icon = layer.icon;
          return (
            <Link
              key={layer.key}
              to={layer.to}
              className="inline-flex items-center gap-1.5 rounded-lg bg-background/80 px-3 py-1.5 text-xs font-medium text-foreground/90 transition-colors hover:bg-background hover:text-primary"
            >
              <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
              <span>{layer.label}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
