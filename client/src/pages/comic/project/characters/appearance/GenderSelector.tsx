import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { updateCharacterGender, type ComicCharacterGender, type ComicCharacter } from "@/api/comic";
import { toast } from "@/components/ui/toast";
import SelectControl from "@/components/common/SelectControl";

const GENDER_LABELS: Record<ComicCharacterGender, string> = {
  get unknown(){return uiI18n.t("presentation.unspecified", {ns: "comicCharacters"});},
  get male(){return uiI18n.t("presentation.male", {ns: "comicCharacters"});},
  get female(){return uiI18n.t("presentation.female", {ns: "comicCharacters"});},
  get other(){return uiI18n.t("presentation.neutral", {ns: "comicCharacters"});},
};

const GENDER_BADGE_STYLE: Record<ComicCharacterGender, string> = {
  unknown: "border-border bg-muted text-muted-foreground",
  male: "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-700 dark:bg-sky-900/20 dark:text-sky-300",
  female: "border-pink-200 bg-pink-50 text-pink-700 dark:border-pink-700 dark:bg-pink-900/20 dark:text-pink-300",
  other: "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-700 dark:bg-violet-900/20 dark:text-violet-300",
};

export function GenderSelector({ character }: { character: ComicCharacter }) {
  useUiTranslation("comicCharacters");
  const queryClient = useQueryClient();
  const current = (character.gender ?? "unknown") as ComicCharacterGender;

  const mut = useMutation({
    mutationFn: (g: ComicCharacterGender) => updateCharacterGender(character.id, g),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["comic", "project"] });
      toast.success(uiI18n.t("presentation.genderUpdatedAppliesToFutureImageGenerations", {ns: "comicCharacters"}));
    },
    onError: (e) => toast.error(String(e)),
  });

  return (
    <div className="flex items-center gap-1">
      <SelectControl
        className={`rounded border px-1.5 py-0.5 text-[11px] leading-tight ${GENDER_BADGE_STYLE[current]} disabled:opacity-50`}
        value={current}
        disabled={mut.isPending}
        title={uiI18n.t("setCharacterGenderToKeepImageGenerationsConsistent", {ns: "comicCharacters"})}
        onChange={(e) => mut.mutate(e.target.value as ComicCharacterGender)}
      >
        {(Object.keys(GENDER_LABELS) as ComicCharacterGender[]).map((g) => (
          <option key={g} value={g}>{GENDER_LABELS[g]}</option>
        ))}
      </SelectControl>
    </div>
  );
}
