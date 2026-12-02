import { Link } from "react-router-dom";
import type { ApiHttpError } from "@/api/client";
import { Button } from "@/components/ui/button";

export function WorkspaceReadError({ resource, error, retrying, onRetry }: {
  resource: "创作任务" | "章节书架";
  error: ApiHttpError | null;
  retrying: boolean;
  onRetry: () => void;
}) {
  const missing = error?.status === 404 || !error;
  return (
    <section className="mx-auto flex min-h-[55vh] max-w-lg flex-col items-center justify-center gap-3 px-4 text-center">
      <h1 className="text-xl font-semibold">{missing ? `找不到这个${resource}` : `暂时无法读取${resource}`}</h1>
      <p role="status" className="text-sm leading-6 text-muted-foreground">
        {missing ? "请确认链接是否正确，也可以返回书架查看自己的作品。" : error.message}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button onClick={onRetry} disabled={retrying}>{retrying ? "正在读取…" : "重新读取"}</Button>
        <Button asChild variant="ghost"><Link to="/novels">返回书架</Link></Button>
      </div>
    </section>
  );
}
