export function NovelListSkeleton(props: { view?: "shelf" | "workbench" }) {
  if (props.view === "shelf") {
    return (
      <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(192px,1fr))] gap-5">
        {Array.from({ length: 6 }).map((_, index) => (
          <div key={`shelf-loading-${index}`} className="space-y-2.5 p-2">
            <div className="app-shimmer aspect-[3/4] w-full rounded-xl" />
            <div className="app-shimmer h-4 w-3/4 rounded" />
            <div className="app-shimmer h-3 w-1/2 rounded" />
            <div className="app-shimmer h-8 w-full rounded-lg" />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      {Array.from({ length: 4 }).map((_, index) => (
        <div key={`loading-${index}`} className="space-y-4 rounded-xl bg-muted/25 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2">
              <div className="app-shimmer h-6 w-48 rounded" />
              <div className="app-shimmer h-4 w-64 rounded" />
            </div>
            <div className="app-shimmer h-7 w-20 rounded" />
          </div>
          <div className="app-shimmer h-16 rounded" />
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 border-y border-border/50 py-3 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((__, metricIndex) => (
              <div key={`metric-${index}-${metricIndex}`} className="app-shimmer h-9 rounded" />
            ))}
          </div>
          <div className="flex gap-2">
            <div className="app-shimmer h-9 w-28 rounded" />
            <div className="app-shimmer h-9 w-20 rounded" />
            <div className="app-shimmer h-9 w-20 rounded" />
          </div>
        </div>
      ))}
    </div>
  );
}
