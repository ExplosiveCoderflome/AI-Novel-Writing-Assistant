export interface NovelChapterCatalogItem {
  id: string;
  order: number;
  title: string;
  hasContent: boolean;
  updatedAt: string;
}

export interface NovelChapterCatalog {
  id: string;
  title: string;
  directorVersion: "v1" | "v2" | null;
  canEditChapters: boolean;
  estimatedChapterCount: number | null;
  writtenChapterCount: number;
  chapters: NovelChapterCatalogItem[];
}
