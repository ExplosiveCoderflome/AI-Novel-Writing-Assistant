import {i18n as uiI18n,useTranslation as useUiTranslation} from "@/i18n";
import { Globe } from "lucide-react";
import { cn } from "@/lib/utils";

const PROJECT_HOMEPAGE_URL = "https://biznovelstudio.com";
const PROJECT_HOMEPAGE_LABEL = "项目首页";

interface ProjectHomepageLinkProps {
  className?: string;
}

export default function ProjectHomepageLink({ className }: ProjectHomepageLinkProps) {
  useUiTranslation("layout");
  return (
    <a
      href={PROJECT_HOMEPAGE_URL}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1 text-[11px] leading-none text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      title={uiI18n.t("presentation.openProjectHomepage",{ns:"layout"})}
      aria-label={uiI18n.t("presentation.openProjectHomepage",{ns:"layout"})}
    >
      <Globe className="h-3.5 w-3.5" />
      <span className="hidden whitespace-nowrap sm:inline">{PROJECT_HOMEPAGE_LABEL}</span>
    </a>
  );
}
