import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import DesktopBrandMark from "./DesktopBrandMark";

interface AppLaunchScreenProps {
  title: string;
  description?: string;
  stageLabel?: string;
  /** When set (0..100), renders a deterministic progress bar; otherwise renders a calm indeterminate bar. */
  progressPercent?: number;
  tone?: "default" | "error";
  overlay?: boolean;
  fading?: boolean;
  topRight?: ReactNode;
  footer?: ReactNode;
  children?: ReactNode;
}

export default function AppLaunchScreen(props: AppLaunchScreenProps) {
  const {
    title,
    description,
    stageLabel,
    progressPercent,
    tone = "default",
    overlay = false,
    fading = false,
    topRight,
    footer,
    children,
  } = props;

  const isDeterministic = typeof progressPercent === "number" && Number.isFinite(progressPercent);
  const clampedProgress = isDeterministic ? Math.max(4, Math.min(100, progressPercent)) : 42;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex min-h-dvh w-full flex-col items-center justify-center px-6 py-8 transition-opacity duration-200 ease-out motion-reduce:transition-none",
        overlay ? "fixed inset-0 z-[90] bg-background/95 backdrop-blur-sm" : "bg-background text-foreground",
        fading ? "pointer-events-none opacity-0" : "opacity-100",
      )}
    >
      {topRight ? (
        <div className="fixed right-5 top-5 z-10 flex items-center gap-2">
          {topRight}
        </div>
      ) : null}

      <div className="flex w-full max-w-[360px] flex-col items-center text-center">
        <DesktopBrandMark className="mb-5 h-[52px] w-[52px]" />

        <h1 className="text-[18px] font-semibold leading-[1.4] tracking-[-0.01em] text-foreground">
          {title}
        </h1>

        {description ? (
          <p className="mt-2 text-[13px] leading-[1.6] text-muted-foreground">
            {description}
          </p>
        ) : null}

        <div className="relative mt-5 h-[3px] w-[180px] overflow-hidden rounded-full bg-foreground/10" aria-hidden="true">
          {tone === "error" ? (
            <span className="block h-full w-full rounded-full bg-destructive" />
          ) : isDeterministic ? (
            <span
              className="block h-full rounded-full bg-foreground transition-[width] duration-300 ease-out motion-reduce:transition-none"
              style={{ width: `${clampedProgress}%` }}
            />
          ) : (
            <span className="app-launch-bar block h-full w-[42%] rounded-full bg-foreground" />
          )}
        </div>

        {stageLabel ? (
          <div className="mt-3 text-xs tabular-nums text-muted-foreground/85">
            {stageLabel}
          </div>
        ) : null}

        {children ? (
          <div className="mt-5 w-full">
            {children}
          </div>
        ) : null}

        {footer ? (
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
