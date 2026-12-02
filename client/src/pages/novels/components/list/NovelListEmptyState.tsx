import { Button } from "@/components/ui/button";
import { Library } from "lucide-react";

export function NovelListEmptyState(props: {
  filtered: boolean;
  onClearFilters: () => void;
}) {
  return (
    <section className="py-12 text-center">
      <Library className="mx-auto mb-3 h-6 w-6 text-muted-foreground" aria-hidden="true" />
      <h2 className="text-xl font-semibold tracking-normal">
        {props.filtered ? "没有符合筛选条件的小说" : "你的作品会出现在这里"}
      </h2>
      <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-muted-foreground">
        {props.filtered
          ? "可以换一个搜索词，或清除筛选查看全部作品。"
          : "从上方选择长篇、短篇或手动创建。开始写作后，就能在这里接着写、阅读和导出正文。"}
      </p>
      {props.filtered && <Button variant="outline" className="mt-4" onClick={props.onClearFilters}>清除筛选</Button>}
    </section>
  );
}
