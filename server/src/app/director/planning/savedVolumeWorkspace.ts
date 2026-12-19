import { mapVolumeRow, type VolumeRow } from "../../../services/novel/volume/volumeModels";
import {
  buildVolumeWorkspaceDocument,
  normalizeVolumeWorkspaceDocument,
} from "../../../services/novel/volume/volumeWorkspaceDocument";

/** Use the same persisted plan for reading the director and comparing peak-map edits. */
export function savedVolumeWorkspace(
  novelId: string,
  version: { id: string; contentJson: string } | null,
  rows: VolumeRow[],
) {
  const activeVersionId = version?.id ?? null;
  const source = rows.length ? "volume" : "empty";
  const saved = version && normalizeVolumeWorkspaceDocument(novelId, version.contentJson, { source, activeVersionId });
  // A copied document may still name its previous version.
  if (saved?.volumes.length) return { ...saved, activeVersionId };
  return buildVolumeWorkspaceDocument({
    ...saved,
    novelId,
    volumes: rows.map(mapVolumeRow),
    source,
    activeVersionId,
  });
}
