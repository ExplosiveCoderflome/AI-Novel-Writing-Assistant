import { useEffect, useState } from "react";

const SKELETON_REVEAL_DELAY_MS = 140;

export default function AppRouteFallback() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setVisible(true);
    }, SKELETON_REVEAL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) {
    return <div className="min-h-[240px]" aria-hidden="true" />;
  }

  return (
    <div className="app-page-enter space-y-6" aria-busy="true">
      <div className="space-y-2.5">
        <div className="app-shimmer h-7 w-48 rounded-md" />
        <div className="app-shimmer h-4 w-80 max-w-full rounded-md" />
      </div>
      <div className="space-y-3">
        <div className="app-shimmer h-4 w-full rounded-md" />
        <div className="app-shimmer h-4 w-11/12 rounded-md" />
        <div className="app-shimmer h-4 w-3/4 rounded-md" />
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-3 rounded-xl bg-muted/25 p-5">
          <div className="app-shimmer h-4 w-32 rounded" />
          <div className="app-shimmer h-4 w-full rounded" />
          <div className="app-shimmer h-4 w-2/3 rounded" />
        </div>
        <div className="space-y-3 rounded-xl bg-muted/25 p-5">
          <div className="app-shimmer h-4 w-32 rounded" />
          <div className="app-shimmer h-4 w-full rounded" />
          <div className="app-shimmer h-4 w-2/3 rounded" />
        </div>
      </div>
    </div>
  );
}
