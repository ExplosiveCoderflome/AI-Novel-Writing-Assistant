import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Single source of truth for center-pane width and horizontal rhythm across
 * all Director V2 workspace views.
 * - `fluid`: fills 100% of the resizable center pane (all workspace panels).
 * - `reading`: centered comfortable prose measure (ChapterReader & ReviewDetail only).
 */
export const WORKSPACE_FLUID_SURFACE_CLASS =
  "min-w-0 w-full px-3 pb-8 pt-2 [container-type:inline-size] sm:px-6";

export const WORKSPACE_READING_SURFACE_CLASS =
  "mx-auto min-w-0 w-full max-w-[44rem] px-3 pb-10 pt-2 sm:px-6";

export type WorkspaceSurfaceMode = "fluid" | "reading";

type SurfaceElement = "div" | "article" | "section" | "figure";

export interface WorkspaceSurfaceProps extends React.HTMLAttributes<HTMLElement> {
  mode?: WorkspaceSurfaceMode;
  as?: SurfaceElement;
}

export function WorkspaceSurface({
  mode = "fluid",
  as = "div",
  className,
  children,
  ...props
}: WorkspaceSurfaceProps) {
  const Tag = as;
  const baseClass = mode === "reading"
    ? WORKSPACE_READING_SURFACE_CLASS
    : WORKSPACE_FLUID_SURFACE_CLASS;

  return (
    <Tag
      data-workspace-surface={mode}
      className={cn(baseClass, className)}
      {...props}
    >
      {children}
    </Tag>
  );
}
