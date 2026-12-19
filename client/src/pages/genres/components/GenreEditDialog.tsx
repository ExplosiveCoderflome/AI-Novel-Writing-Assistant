import { authorFeedback, createUiMessageError } from "../../../i18n/index.ts";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateGenre, type GenreOption, type GenreTreeNode } from "@/api/genre";
import { queryKeys } from "@/api/queryKeys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AppDialogContent,
  Dialog,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import SelectControl from "@/components/common/SelectControl";

interface GenreEditDialogProps {
  open: boolean;
  genre: GenreTreeNode | null;
  onOpenChange: (open: boolean) => void;
  parentOptions: GenreOption[];
  blockedParentIds: Set<string>;
}

export default function GenreEditDialog({
  open,
  genre,
  onOpenChange,
  parentOptions,
  blockedParentIds,
}: GenreEditDialogProps) {
  useUiTranslation("genres");
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [parentId, setParentId] = useState("");

  useEffect(() => {
    if (!open || !genre) {
      return;
    }
    setName(genre.name);
    setDescription(genre.description ?? "");
    setParentId(genre.parentId ?? "");
  }, [genre, open]);

  const filteredParentOptions = useMemo(
    () => parentOptions.filter((option) => !blockedParentIds.has(option.id)),
    [blockedParentIds, parentOptions],
  );

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!genre) {
        throw createUiMessageError(authorFeedback("genreMissing"));
      }
      return updateGenre(genre.id, {
        name: name.trim(),
        description: description.trim() || null,
        parentId: parentId || null,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.genres.all });
      toast.success(uiI18n.t("genreUpdated", { ns: "interaction" }));
      onOpenChange(false);
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <AppDialogContent
        className="max-w-2xl"
        title={uiI18n.t("editGenreBase", {ns: "genres"})}
        description={uiI18n.t("editGenreBaseDescription", {ns: "genres"})}
        footer={(
          <>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{uiI18n.t("cancel", {ns: "genres"})}</Button>
            <Button type="button" onClick={() => updateMutation.mutate()} disabled={updateMutation.isPending || !name.trim()}>
              {updateMutation.isPending ? uiI18n.t("saving", {ns: "genres"}) : uiI18n.t("saveChanges", {ns: "genres"})}
            </Button>
          </>
        )}
        footerClassName="gap-2"
      >
        <div className="space-y-4">
          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("name", {ns: "genres"})}</span>
            <Input value={name} onChange={(event) => setName(event.target.value)} />
          </label>

          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("description", {ns: "genres"})}</span>
            <textarea
              rows={4}
              className="min-h-[120px] w-full rounded-md border bg-background px-3 py-2 text-sm outline-none transition focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </label>

          <label className="space-y-2 text-sm">
            <span className="font-medium text-foreground">{uiI18n.t("parentGenreBase", {ns: "genres"})}</span>
            <SelectControl
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={parentId}
              onChange={(event) => setParentId(event.target.value)}
            >
              <option value="">{uiI18n.t("noParentAsRootGenreBase", {ns: "genres"})}</option>
              {filteredParentOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.path}
                </option>
              ))}
            </SelectControl>
          </label>
        </div>
      </AppDialogContent>
    </Dialog>
  );
}
