export default function AppRouteFallback() {
  return (
    <div className="app-page-enter space-y-5">
      <div className="space-y-2.5">
        <div className="app-shimmer h-8 w-52 rounded-md" />
        <div className="app-shimmer h-4 w-96 max-w-full rounded-md" />
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={`route-skeleton-card-${index}`} className="rounded-xl bg-muted/35 p-4">
            <div className="app-shimmer h-3.5 w-20 rounded" />
            <div className="app-shimmer mt-3 h-7 w-16 rounded" />
            <div className="app-shimmer mt-3.5 h-3 w-32 rounded" />
          </div>
        ))}
      </div>
      <div className="rounded-xl bg-muted/30 p-5">
        <div className="app-shimmer h-5 w-40 rounded" />
        <div className="app-shimmer mt-3.5 h-4 w-full rounded" />
        <div className="app-shimmer mt-2 h-4 w-3/4 rounded" />
        <div className="mt-6 flex gap-2.5">
          <div className="app-shimmer h-9 w-32 rounded-md" />
          <div className="app-shimmer h-9 w-24 rounded-md" />
        </div>
      </div>
    </div>
  );
}
