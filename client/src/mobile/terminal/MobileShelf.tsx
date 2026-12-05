import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { getNovelList } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function MobileShelf() {
  useUiTranslation("mobile");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const query = useQuery({ queryKey: ["mobileShelf", page, search], queryFn: () => getNovelList({ page, limit: 20, search }), refetchInterval: 10000 });
  const data = query.data?.data;
  return <section className="space-y-4">
    <h1 className="text-xl font-semibold">{uiI18n.t("myNovels", {ns: "mobile"})}</h1>
    <p className="text-sm text-muted-foreground">{uiI18n.t("shelfDescription", {ns: "mobile"})}</p>
    <Input aria-label={uiI18n.t("searchNovels", {ns: "mobile"})} placeholder={uiI18n.t("searchNovels", {ns: "mobile"})} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
    {query.isError ? <p role="alert">{uiI18n.t("novelLoadFailed", {ns: "mobile"})}<Button variant="ghost" onClick={() => void query.refetch()}>{uiI18n.t("reload", {ns: "mobile"})}</Button></p> : null}
    {query.isPending ? <p role="status">{uiI18n.t("loadingNovel", {ns: "mobile"})}</p> : null}
    <div className="divide-y">{data?.items.map(novel => <Link className="block space-y-2 py-4" key={novel.id} to={`/novels/${encodeURIComponent(novel.id)}/edit`}>
      <h2 className="font-medium">{novel.title}</h2>
      <p className="text-sm text-muted-foreground"><UiText namespace="mobile" messageKey="writtenAndPlannedChaptersAlt" values={{value1: (novel.bookProgress?.writtenChapters ?? 0), value2: (novel.bookProgress?.targetChapters ?? novel.estimatedChapterCount ?? novel._count.chapters), chapters: (novel._count.chapters)}} /></p>
      {novel.latestAutoDirectorTask?.currentItemLabel ? <p className="text-sm">{novel.latestAutoDirectorTask.currentItemLabel}</p> : null}
    </Link>)}</div>
    {data && data.total === 0 ? <p className="py-6 text-sm text-muted-foreground">{uiI18n.t("noNovelsHint", {ns: "mobile"})}</p> : null}
    {data && data.totalPages > 1 ? <div className="flex items-center justify-between"><Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>{uiI18n.t("previousPage", {ns: "mobile"})}</Button><span className="text-sm">{page} / {data.totalPages}</span><Button variant="outline" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>{uiI18n.t("nextPage", {ns: "mobile"})}</Button></div> : null}
  </section>;
}
