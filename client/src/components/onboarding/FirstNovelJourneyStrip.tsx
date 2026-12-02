import { Compass } from "lucide-react";
import { Link } from "react-router-dom";
import { FirstNovelAction } from "./FirstNovelAction";
import { useFirstNovelJourney } from "./useFirstNovelJourney";

export default function FirstNovelJourneyStrip() {
  const { journey, query } = useFirstNovelJourney();
  if (!journey && query.isError) {
    return (
      <div className="flex flex-wrap items-center gap-3 py-2 text-sm text-muted-foreground">
        暂时无法读取首书进度
        <button type="button" className="text-primary underline underline-offset-4" onClick={() => void query.refetch()}>重新读取</button>
      </div>
    );
  }
  if (!journey || journey.graduated) {
    return null;
  }
  return (
    <section aria-label="第一本书向导" className="flex flex-col gap-3 rounded-xl bg-muted/40 px-4 py-4 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Compass className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">第一本书向导</span>
            <span className="text-xs text-muted-foreground">{journey.completedCount}/{journey.totalCount} 步完成</span>
          </div>
          <p className="mt-1 text-sm">{journey.headline}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <FirstNovelAction action={journey.primaryAction} />
        <Link to="/help" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">查看完整路线</Link>
      </div>
    </section>
  );
}
