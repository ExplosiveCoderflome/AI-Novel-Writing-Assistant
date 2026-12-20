import type { CharacterGender } from "@ai-novel/shared/types/novel";
import { cn } from "@/lib/utils";
import { selectSketchAvatarVariant } from "./sketchAvatarVariant.ts";

export { SKETCH_AVATAR_VARIANT_COUNTS, selectSketchAvatarVariant, type SketchAvatarGroup } from "./sketchAvatarVariant.ts";

function MalePortrait({ variant }: { variant: number }) {
  switch (variant) {
    case 0:
      // Side-parted short hair + collared shirt
      return (
        <>
          <path d="M8.5 31.5c1.6-4.5 5-6.5 9.5-6.5s7.9 2 9.5 6.5" fill="currentColor" fillOpacity="0.1" />
          <path d="M14.5 25.3 18 28.6l3.5-3.3" />
          <path d="M12.2 16.5c0 4 2.5 6.8 5.8 6.8s5.8-2.8 5.8-6.8" />
          <path d="M11.7 16.3c-.2-4.6 2.2-8.2 6.5-8.2 3.8 0 6.2 2.4 6.1 6.7-1.6-1.5-3.4-2.5-6.2-2.7-2.2-.2-4.5.9-6.4 4.2Z" fill="currentColor" fillOpacity="0.14" />
          <path d="M15.4 16.9v.7M20.6 16.9v.7" />
          <path d="M16.4 20.1c1 .7 2.2.7 3.2 0" />
        </>
      );
    case 1:
      // Swept-back hair + stand collar
      return (
        <>
          <path d="M8.5 31.5c1.5-4.4 5-6.4 9.5-6.4s8 2 9.5 6.4" fill="currentColor" fillOpacity="0.1" />
          <path d="M14.8 25.4c1.9.9 4.5.9 6.4 0" />
          <path d="M12.4 16.6c0 3.9 2.4 6.7 5.6 6.7s5.6-2.8 5.6-6.7" />
          <path d="M12 15.8c-.4-4.2 1.8-7.5 6.2-7.8 3.2-.2 5.6 1.8 6 5.4l-.6 2.4c-1.5-2.7-3.6-4.1-6.5-4-2.3.1-3.9 1.4-5.1 4Z" fill="currentColor" fillOpacity="0.14" />
          <path d="M15.5 16.9v.7M20.5 16.9v.7" />
          <path d="M16.6 20.1h2.8" />
        </>
      );
    case 2:
      // Textured fringe + casual V-neck
      return (
        <>
          <path d="M8.5 31.5c1.7-4.5 5-6.4 9.5-6.4s7.8 1.9 9.5 6.4" fill="currentColor" fillOpacity="0.1" />
          <path d="M15.2 25.3 18 29.2l2.8-3.9" />
          <path d="M12.3 16.7c0 3.8 2.5 6.6 5.7 6.6s5.7-2.8 5.7-6.6" />
          <path d="M11.8 16.4c-.3-4.6 2.3-8 6.2-8s6.5 3.3 6.1 7.9c-1.2-1.8-2.3-2.5-3.4-2.4-.7 1.1-1.6 1.5-2.6 1.1-.9-.4-1.7-1.2-2.4-1.2-1.1 0-2.5 1-3.9 2.6Z" fill="currentColor" fillOpacity="0.14" />
          <path d="M15.4 17.1v.6M20.6 17.1v.6" />
          <path d="M16.5 20.2c.9.6 2.1.6 3 0" />
        </>
      );
    default:
      // Glasses + neat classic hair
      return (
        <>
          <path d="M8.5 31.5c1.6-4.5 5-6.5 9.5-6.5s7.9 2 9.5 6.5" fill="currentColor" fillOpacity="0.1" />
          <path d="M14.8 25.2 18 28.4l3.2-3.2" />
          <path d="M12.3 16.6c0 3.9 2.4 6.7 5.7 6.7s5.7-2.8 5.7-6.7" />
          <path d="M12 15.8c0-4.3 2.5-7.4 6-7.4s6 3.1 6 7.4c-1.5-2.2-3.4-3.3-6-3.3s-4.5 1.1-6 3.3Z" fill="currentColor" fillOpacity="0.14" />
          <rect x="13.5" y="15.4" width="3.6" height="2.7" rx="1" />
          <rect x="18.9" y="15.4" width="3.6" height="2.7" rx="1" />
          <path d="M17.1 16.7h1.8" />
          <path d="M16.6 20.4c.9.5 1.9.5 2.8 0" />
        </>
      );
  }
}

function FemalePortrait({ variant }: { variant: number }) {
  switch (variant) {
    case 0:
      // Shoulder-length bob framing face
      return (
        <>
          <path d="M9 31.5c1.5-4.3 4.7-6.3 9-6.3s7.5 2 9 6.3" fill="currentColor" fillOpacity="0.1" />
          <path d="M10.7 23.8c-.6-3.5-.7-7.8.4-10.7 1.1-3 3.7-4.8 6.9-4.8s5.8 1.8 6.9 4.8c1.1 2.9 1 7.2.4 10.7" fill="currentColor" fillOpacity="0.12" />
          <path d="M12.6 16.6c0 3.7 2.3 6.4 5.4 6.4s5.4-2.7 5.4-6.4c-1.3-1.4-2.5-2.7-4.2-3.2-1.8.8-3.8 1.9-6.6 3.2Z" fill="hsl(var(--background))" fillOpacity="0.35" />
          <path d="M15.6 17v.6M20.4 17v.6" />
          <path d="M16.6 20c.8.6 2 .6 2.8 0" />
        </>
      );
    case 1:
      // High bun updo + graceful side strands
      return (
        <>
          <path d="M9 31.5c1.5-4.2 4.7-6.2 9-6.2s7.5 2 9 6.2" fill="currentColor" fillOpacity="0.1" />
          <circle cx="18" cy="7.2" r="2.9" fill="currentColor" fillOpacity="0.14" />
          <path d="M12.4 16.8c0 3.7 2.4 6.4 5.6 6.4s5.6-2.7 5.6-6.4" />
          <path d="M11.9 17.2c-.2-4.2 2.4-7.4 6.1-7.4s6.3 3.2 6.1 7.4c-1.7-2.2-3.5-3.4-6.1-3.4s-4.4 1.2-6.1 3.4Z" fill="currentColor" fillOpacity="0.14" />
          <path d="M11.6 17.5c-.3 1.8-.1 3.4.5 4.4M24.4 17.5c.3 1.8.1 3.4-.5 4.4" />
          <path d="M15.6 17.2v.6M20.4 17.2v.6" />
          <path d="M16.7 20.2c.8.6 1.8.6 2.6 0" />
        </>
      );
    case 2:
      // Long wavy side-parted hair
      return (
        <>
          <path d="M9 31.5c1.5-4.3 4.7-6.2 9-6.2s7.5 1.9 9 6.2" fill="currentColor" fillOpacity="0.1" />
          <path d="M10.8 25.4c-1.1-2.6-.9-5.3-.3-8 .6-2.9.6-5.5 2.5-7.4 1.4-1.4 3.2-2 5-2s3.6.6 5 2c1.9 1.9 1.9 4.5 2.5 7.4.6 2.7.8 5.4-.3 8" fill="currentColor" fillOpacity="0.12" />
          <path d="M12.7 16.8c0 3.7 2.3 6.3 5.3 6.3s5.3-2.6 5.3-6.3c-1.7-1.9-3.7-3-6.4-3-1.6 0-3 1-4.2 3Z" fill="hsl(var(--background))" fillOpacity="0.35" />
          <path d="M15.6 17.1v.6M20.4 17.1v.6" />
          <path d="M16.6 20.1c.8.6 2 .6 2.8 0" />
        </>
      );
    default:
      // Neat bangs + low-tied shoulder hair
      return (
        <>
          <path d="M9 31.5c1.5-4.3 4.7-6.2 9-6.2s7.5 1.9 9 6.2" fill="currentColor" fillOpacity="0.1" />
          <path d="M12.2 21.8c-1.2 1.2-1.7 2.8-1.5 4.4M23.8 21.8c1.2 1.2 1.7 2.8 1.5 4.4" />
          <path d="M12.5 16.5c0 3.8 2.4 6.5 5.5 6.5s5.5-2.7 5.5-6.5" />
          <path d="M12 15.8c0-4.4 2.5-7.4 6-7.4s6 3 6 7.4c-1.8-.9-3.9-1.3-6-1.3s-4.2.4-6 1.3Z" fill="currentColor" fillOpacity="0.14" />
          <path d="M15.6 17.2v.6M20.4 17.2v.6" />
          <path d="M16.7 20.2c.8.5 1.8.5 2.6 0" />
        </>
      );
  }
}

function NeutralPortrait({ variant }: { variant: number }) {
  switch (variant) {
    case 0:
      // Clean minimalist neutral silhouette
      return (
        <>
          <path d="M9 31.5c1.6-4.4 4.8-6.3 9-6.3s7.4 1.9 9 6.3" fill="currentColor" fillOpacity="0.1" />
          <circle cx="18" cy="16.2" r="5.6" fill="currentColor" fillOpacity="0.08" />
          <path d="M12.6 15.3c.7-3 2.7-4.8 5.4-4.8s4.7 1.8 5.4 4.8" />
          <path d="M15.7 16.8v.6M20.3 16.8v.6" />
          <path d="M16.7 19.6c.8.5 1.8.5 2.6 0" />
        </>
      );
    case 1:
      // Minimalist hooded/scarf silhouette
      return (
        <>
          <path d="M9 31.5c1.6-4.4 4.8-6.2 9-6.2s7.4 1.8 9 6.2" fill="currentColor" fillOpacity="0.1" />
          <path d="M13.3 25.7c1.6 1.1 3.1 1.6 4.7 1.6s3.1-.5 4.7-1.6" />
          <path d="M11.6 22.8c-.6-2.4-.7-5.8.2-8.4 1-2.9 3.2-5 6.2-5s5.2 2.1 6.2 5c.9 2.6.8 6 .2 8.4" fill="currentColor" fillOpacity="0.1" />
          <path d="M13.2 17c0 3.3 2.1 5.7 4.8 5.7s4.8-2.4 4.8-5.7" />
          <path d="M15.8 17v.6M20.2 17v.6" />
        </>
      );
    default:
      // Soft neutral collar & classic contour
      return (
        <>
          <path d="M9 31.5c1.6-4.4 4.8-6.3 9-6.3s7.4 1.9 9 6.3" fill="currentColor" fillOpacity="0.1" />
          <path d="M15 25.4 18 28l3-2.6" />
          <path d="M12.5 16.5c0 3.7 2.4 6.4 5.5 6.4s5.5-2.7 5.5-6.4" />
          <path d="M12.2 16c.1-4.1 2.5-7 5.8-7s5.7 2.9 5.8 7c-1.8-1.8-3.6-2.6-5.8-2.6s-4 .8-5.8 2.6Z" fill="currentColor" fillOpacity="0.12" />
          <path d="M15.7 17v.6M20.3 17v.6" />
          <path d="M16.7 20h2.6" />
        </>
      );
  }
}

export function CharacterSketchAvatar({
  seed,
  gender,
  className,
}: {
  seed: string;
  gender?: CharacterGender | null;
  className?: string;
}) {
  const { group, variantIndex } = selectSketchAvatarVariant(seed, gender);
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-avatar-group={group}
      data-avatar-variant={variantIndex}
      className={cn("h-7 w-7", className)}
    >
      {group === "male" ? (
        <MalePortrait variant={variantIndex} />
      ) : group === "female" ? (
        <FemalePortrait variant={variantIndex} />
      ) : (
        <NeutralPortrait variant={variantIndex} />
      )}
    </svg>
  );
}
