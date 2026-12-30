import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useMemo, useState } from "react";
import { NOVEL_LIST_PAGE_LIMIT_MAX } from "@ai-novel/shared/types/pagination";
import { useQuery } from "@tanstack/react-query";
import { PenLine } from "lucide-react";
import { flattenGenreTreeOptions, getGenreTree } from "@/api/genre";
import { getNovelList } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { AssetLibraryHeader } from "@/components/assetLibrary";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import TitleFactoryPanel from "./components/TitleFactoryPanel";
import TitleLibraryPanel from "./components/TitleLibraryPanel";

export default function TitleStudioPage() {
  useUiTranslation("titles");
  const [tab, setTab] = useState("factory");
  const genreTreeQuery = useQuery({
    queryKey: queryKeys.genres.all,
    queryFn: getGenreTree,
  });
  const novelListQuery = useQuery({
    queryKey: queryKeys.novels.list(1, NOVEL_LIST_PAGE_LIMIT_MAX),
    queryFn: () => getNovelList({ page: 1, limit: NOVEL_LIST_PAGE_LIMIT_MAX }),
  });

  const genreTree = genreTreeQuery.data?.data ?? [];
  const genreOptions = useMemo(() => flattenGenreTreeOptions(genreTree), [genreTree]);
  const novels = novelListQuery.data?.data?.items ?? [];

  return (
    <Tabs value={tab} onValueChange={setTab} className="flex min-h-full w-full flex-1 flex-col gap-5">
      <AssetLibraryHeader
        icon={PenLine}
        context={uiI18n.t("headerContext", { ns: "titles" })}
        title={uiI18n.t("titleWorkshop", { ns: "titles" })}
        description={uiI18n.t("generateCandidatesFromProjectDetailsAStoryBriefOr", { ns: "titles" })}
        actions={(
          <TabsList className="grid h-9 w-full grid-cols-2 rounded-lg bg-muted/55 p-1 sm:w-[240px]">
            <TabsTrigger value="factory" className="rounded-md text-xs font-medium">
              {uiI18n.t("generateCandidates", { ns: "titles" })}
            </TabsTrigger>
            <TabsTrigger value="library" className="rounded-md text-xs font-medium">
              {uiI18n.t("titleLibrary", { ns: "titles" })}
            </TabsTrigger>
          </TabsList>
        )}
      />

      <TabsContent value="factory" className="mt-0 min-h-0 flex-1 flex-col data-[state=active]:flex data-[state=inactive]:hidden">
        <TitleFactoryPanel genreTree={genreTree} novels={novels} />
      </TabsContent>

      <TabsContent value="library" className="mt-0 min-h-0 flex-1 flex-col data-[state=active]:flex data-[state=inactive]:hidden">
        <TitleLibraryPanel genreOptions={genreOptions} />
      </TabsContent>
    </Tabs>
  );
}
