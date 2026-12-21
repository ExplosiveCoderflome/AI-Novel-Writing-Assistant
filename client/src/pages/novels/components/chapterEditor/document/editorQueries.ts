import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/api/queryKeys";

export async function invalidateEditorQueries(client: QueryClient, novelId: string, chapterId?: string) {
  const keys: (readonly unknown[])[] = [
    queryKeys.novels.detail(novelId), queryKeys.novels.simpleShelf(novelId),
    queryKeys.novels.qualityReport(novelId), queryKeys.novels.snapshots(novelId),
    queryKeys.novels.latestStateSnapshot(novelId),
  ];
  if (chapterId) keys.push(
    queryKeys.novels.chapterPlan(novelId, chapterId), queryKeys.novels.chapterSnapshots(novelId, chapterId),
    queryKeys.novels.chapterAuditReports(novelId, chapterId),
  );
  await Promise.all(keys.map(queryKey => client.invalidateQueries({ queryKey })));
}

// The director reads a single chapter independently of the novel detail query.
// Only refresh server state. The draft hook owns the user's unsaved text.
export async function refreshConflictingChapter(error: unknown, client: QueryClient, novelId: string, chapterId?: string) {
  const failure = error as { response?: { status?: number }; status?: number } | null;
  if (!chapterId || (failure?.response?.status ?? failure?.status) !== 409) return;
  await Promise.all([
    client.invalidateQueries({ queryKey: queryKeys.novels.detail(novelId) }),
    client.invalidateQueries({ queryKey: ["directorWorkspaceChapter", novelId, chapterId], exact: true }),
    client.invalidateQueries({ queryKey: queryKeys.novels.chapterEditorWorkspace(novelId, chapterId), exact: true }),
  ]);
}
