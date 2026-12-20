import { prisma } from "../../../../db/prisma";

type CatalogBook = { id: string; narrativeForm: string | null; directorVersion: string | null };

export async function resolveCatalogDirectorVersions(books: CatalogBook[]) {
  const longBooks = books.filter((book) => book.narrativeForm !== "short_story");
  const unresolved = longBooks.filter((book) => !book.directorVersion).map((book) => book.id);
  const runs = unresolved.length ? await prisma.directorNextRun.findMany({
    where: { novelId: { in: unresolved } },
    distinct: ["novelId"],
    select: { novelId: true },
  }) : [];
  const inferredV2 = new Set(runs.map((run) => run.novelId));
  return new Map(longBooks.map((book) => [
    book.id,
    book.directorVersion === "v2" || inferredV2.has(book.id) ? "v2" : "v1",
  ] as const));
}
