import type { LucideIcon } from "lucide-react";
import { ArrowRight, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";

interface StudioEmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  preview?: boolean;
  onOpenProductionFlow?: () => void;
  onOpenPreferences?: () => void;
}

export function StudioEmptyState({
  icon: Icon,
  title,
  description,
  preview = false,
  onOpenProductionFlow,
  onOpenPreferences,
}: StudioEmptyStateProps) {
  const { t } = useTranslation("directorNext");

  return (
    <div className="mx-auto my-4 max-w-xl rounded-xl bg-muted/30 px-6 py-10 text-center">
      <div className="mx-auto mb-3.5 flex size-11 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon className="size-5" aria-hidden="true" />
      </div>
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-muted-foreground">
        {description}
      </p>
      {!preview && (onOpenProductionFlow || onOpenPreferences) ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {onOpenProductionFlow ? (
            <Button
              type="button"
              size="sm"
              className="h-9 gap-1.5"
              onClick={onOpenProductionFlow}
            >
              <span>{t("readerStudio.emptyState.goWriteFirstChapter")}</span>
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Button>
          ) : null}
          {onOpenPreferences ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-9 gap-1.5"
              onClick={onOpenPreferences}
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              <span>{t("readerStudio.emptyState.configurePreferencesFirst")}</span>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
