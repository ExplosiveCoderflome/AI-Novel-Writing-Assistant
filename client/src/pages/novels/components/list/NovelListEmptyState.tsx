import { toUiText as uiTextValue } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Library } from "lucide-react";

export function NovelListEmptyState(props: {
  filtered: boolean;
  onClearFilters: () => void;
}) {
  useUiTranslation("novelList");
  return (
    <section className="py-12 text-center">
      <Library className="mx-auto mb-3 h-6 w-6 text-muted-foreground" aria-hidden="true" />
      <h2 className="text-xl font-semibold tracking-normal">
        {props.filtered ? uiI18n.t("noNovelsMatchTheseFilters", {ns: "novelList"}) : uiI18n.t("emptyShelfTitle", {ns: "novelList"})}
      </h2>
      <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-muted-foreground">
        {props.filtered
          ? uiI18n.t("emptyFilterHelp", {ns: "novelList"})
          : uiI18n.t("emptyShelfHelp", {ns: "novelList"})}
      </p>
      {props.filtered && <Button variant="outline" className="mt-4" onClick={props.onClearFilters}>{uiI18n.t("clearShelfFilters", {ns: "novelList"})}</Button>}
    </section>
  );
}
