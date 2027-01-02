import { useQuery } from "@tanstack/react-query";
import { getPersonalAuthorMemory } from "@/api/authorMemory";
import { queryKeys } from "@/api/queryKeys";
import { WorkspaceColumns } from "@/components/layout/resizableWorkspace";
import { useTranslation } from "@/i18n";
import { AuthorMemoryLivePreview } from "./AuthorMemoryLivePreview";
import { AuthorMemoryStream } from "./AuthorMemoryStream";

export default function AuthorMemoryPage() {
  const { t } = useTranslation("settingsPages");
  const memoryQuery = useQuery({
    queryKey: queryKeys.authorMemory,
    queryFn: getPersonalAuthorMemory,
  });
  const profile = memoryQuery.data?.data;

  return (
    <div className="space-y-7 pb-10">
      <header className="space-y-1.5 border-b border-border/50 pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          {t("authorMemory.pageTitle")}
        </h1>
        <p className="max-w-[68ch] text-sm leading-6 text-muted-foreground">
          {t("authorMemory.pageDescription")}
        </p>
      </header>

      <WorkspaceColumns
        layoutId="author-memory"
        className="grid items-start gap-8 xl:workspace-split"
        gap={32}
        minCenter={480}
        right={{
          label: t("authorMemory.resizeProfilePane"),
          initial: "360px",
          min: 280,
        }}
      >
        <main className="min-w-0">
          <AuthorMemoryStream />
        </main>

        {profile ? <AuthorMemoryLivePreview profile={profile} /> : <div aria-hidden="true" />}
      </WorkspaceColumns>
    </div>
  );
}
