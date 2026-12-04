import UiText from "@/components/i18n/LocalizedText";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { getNovelDetail } from "@/api/novel";
import { Button } from "@/components/ui/button";
import { MobileChapter } from "./MobileChapter";
import { MobileTaskPanel } from "./MobileTaskPanel";

export function MobileNovel({ novelId, chapterId }: { novelId: string; chapterId?: string }) {
  useUiTranslation("mobile");
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ["mobileNovel", novelId], queryFn: () => getNovelDetail(novelId), refetchInterval: 10000 });
  const novel = query.data?.data;
  if (!novel) return <section>{query.isError ? <><p role="alert">{uiI18n.t("novelLoadFailed", {ns: "mobile"})}</p><Button onClick={() => void query.refetch()}>{uiI18n.t("reload", {ns: "mobile"})}</Button></> : <p role="status">{uiI18n.t("loadingNovel", {ns: "mobile"})}</p>}</section>;
  const written = novel.chapters.filter(chapter => Boolean(chapter.content?.trim()));
  const selected = chapterId ? novel.chapters.find(chapter => chapter.id === chapterId) : written[written.length - 1] ?? novel.chapters[0];
  return <section className="space-y-5">
    <Button asChild variant="ghost" size="sm"><Link to="/novels">{uiI18n.t("backToNovelList", {ns: "mobile"})}</Link></Button>
    <header className="space-y-2"><h1 className="text-xl font-semibold">{novel.title}</h1><p className="text-sm text-muted-foreground"><UiText namespace="mobile" messageKey="writtenAndPlannedChapters" values={{length: (written.length), value2: (novel.estimatedChapterCount ?? novel.chapters.length), length3: (novel.chapters.length)}} /></p></header>
    <MobileTaskPanel novelId={novelId} version={novel.directorVersion ?? "v1"} />
    <label className="block space-y-2 text-sm"><span>{uiI18n.t("chapterListAndStatus", {ns: "mobile"})}</span><select className="w-full rounded-md border bg-background px-3 py-3 text-base" value={selected?.id ?? ""} onChange={event => navigate(`/novels/${encodeURIComponent(novelId)}/chapters/${encodeURIComponent(event.target.value)}`)}>
      {novel.chapters.map(chapter => <option key={chapter.id} value={chapter.id}><UiText namespace="mobile" messageKey="chapterOptionStatus" values={{order: (chapter.order), title: (chapter.title), value3: (chapter.content?.trim() ? uiI18n.t("readable", {ns: "mobile"}) : uiI18n.t("pendingGeneration", {ns: "mobile"}))}} /></option>)}
    </select></label>
    {chapterId && !selected ? <p role="alert">{uiI18n.t("chapterNotFound", {ns: "mobile"})}</p> : null}
    {selected ? <MobileChapter key={selected.id} novelId={novelId} chapter={selected} /> : <p className="text-sm text-muted-foreground">{uiI18n.t("chapterPlanSavedHint", {ns: "mobile"})}</p>}
  </section>;
}
