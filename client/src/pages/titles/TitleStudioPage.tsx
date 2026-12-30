import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { useCallback, useMemo, useState } from "react";
import { NOVEL_LIST_PAGE_LIMIT_MAX } from "@ai-novel/shared/types/pagination";
import { useQuery } from "@tanstack/react-query";
import { PenLine } from "lucide-react";
import { flattenGenreTreeOptions, getGenreTree } from "@/api/genre";
import { getNovelList } from "@/api/novel";
import { queryKeys } from "@/api/queryKeys";
import { AssetLibraryHeader } from "@/components/assetLibrary";
import TitleFactoryPanel from "./components/TitleFactoryPanel";
import TitleLibraryPanel from "./components/TitleLibraryPanel";

export default function TitleStudioPage() {
  useUiTranslation("titles");
  const [libraryCount, setLibraryCount] = useState<number | null>(null);
  const [referenceSeed, setReferenceSeed] = useState<{ title: string; nonce: number } | null>(null);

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

  const handleUseAsReference = useCallback((title: string) => {
    setReferenceSeed((prev) => ({ title, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const libraryPanel = useMemo(
    () => (
      <TitleLibraryPanel
        genreOptions={genreOptions}
        onTotalChange={setLibraryCount}
        onUseAsReference={handleUseAsReference}
      />
    ),
    [genreOptions, handleUseAsReference],
  );

  return (
    <div className="flex min-h-full w-full flex-1 flex-col gap-5 lg:h-full lg:min-h-0">
      <AssetLibraryHeader
        icon={PenLine}
        context={uiI18n.t("headerContext", { ns: "titles" })}
        title={uiI18n.t("titleWorkshop", { ns: "titles" })}
        description={uiI18n.t("generateCandidatesFromProjectDetailsAStoryBriefOr", { ns: "titles" })}
        className="shrink-0"
      />

      <TitleFactoryPanel
        genreTree={genreTree}
        novels={novels}
        libraryPanel={libraryPanel}
        libraryCount={libraryCount}
        externalReference={referenceSeed}
      />
    </div>
  );
}
