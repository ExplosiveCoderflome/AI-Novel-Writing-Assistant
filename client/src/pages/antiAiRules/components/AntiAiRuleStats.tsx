import { i18n as uiI18n, useTranslation as useUiTranslation, toUiText as uiTextValue } from "@/i18n";
interface StatTileProps {
  label: string;
  value: number;
}

function StatTile(props: StatTileProps) {
  useUiTranslation("antiAiRules");
  return (
    <div className="flex items-baseline gap-3">
      <dt className="text-sm text-muted-foreground">{props.label}</dt>
      <dd className="text-xl font-semibold tabular-nums text-foreground">{props.value}</dd>
    </div>
  );
}

interface AntiAiRuleStatsProps {
  total: number;
  enabled: number;
  global: number;
  autoRewrite: number;
}

export default function AntiAiRuleStats(props: AntiAiRuleStatsProps) {
  useUiTranslation("antiAiRules");
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-3 border-b border-border/60 pb-5 sm:gap-x-12">
      <StatTile label={uiI18n.t("allRules", {ns: "antiAiRules"})} value={props.total} />
      <StatTile label={uiI18n.t("enabled", {ns: "antiAiRules"})} value={props.enabled} />
      <StatTile label={uiI18n.t("globalDefault", {ns: "antiAiRules"})} value={props.global} />
      <StatTile label={uiI18n.t("autoRewritable", {ns: "antiAiRules"})} value={props.autoRewrite} />
    </dl>
  );
}
