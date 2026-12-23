import { prisma } from "../../db/prisma";

export const genreRequirementFields = { id: true, name: true, description: true, parentId: true } as const;

function readGenre(id: string) {
  return prisma.novelGenre.findUnique({ where: { id }, select: genreRequirementFields });
}

export async function resolveGenreRequirements(
  genre: Awaited<ReturnType<typeof readGenre>> | string | undefined,
  fallback?: string,
) {
  const leaf = typeof genre === "string" ? await readGenre(genre) : genre;
  if (!leaf) return { name: "", description: fallback?.trim() || "" };

  const visited = new Set<string>();
  const descriptions: string[] = [];
  let current: typeof leaf | null = leaf;
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    const description = current.description?.trim();
    if (description) descriptions.unshift(description);
    current = current.parentId ? await readGenre(current.parentId) : null;
  }
  return { name: leaf.name, description: [...new Set(descriptions)].join("\n") };
}
