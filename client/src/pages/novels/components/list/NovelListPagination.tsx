import UiText from "@/components/i18n/LocalizedText";
import { formatNumber } from "@/i18n";
import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
import { Button } from "@/components/ui/button";

export function NovelListPagination(props: {
  page: number;
  totalPages: number;
  isFetching: boolean;
  onPageChange: (page: number) => void;
}) {
  useUiTranslation("novelList");
  if (props.totalPages <= 1) {
    return null;
  }
  return (
    <nav className="flex flex-wrap items-center justify-end gap-2" aria-label={uiI18n.t("novelListPagination", {ns: "novelList"})}>
      <Button
        type="button"
        variant="outline"
        disabled={props.page <= 1 || props.isFetching}
        onClick={() => props.onPageChange(Math.max(1, props.page - 1))}
      >{uiI18n.t("previous", {ns: "novelList"})}</Button>
      <div
        className="flex h-9 min-w-28 items-center justify-center px-3 text-sm text-muted-foreground"
        aria-live="polite"
      >
        <UiText namespace="novelList" messageKey="presentation.pagePosition" values={{page:<span className="mx-1 font-medium tabular-nums text-foreground">{formatNumber(props.page)}</span>,total:<span className="mx-1 font-medium tabular-nums text-foreground">{formatNumber(props.totalPages)}</span>}} />
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={props.page >= props.totalPages || props.isFetching}
        onClick={() => props.onPageChange(Math.min(props.totalPages, props.page + 1))}
      >{uiI18n.t("next", {ns: "novelList"})}</Button>
    </nav>
  );
}
