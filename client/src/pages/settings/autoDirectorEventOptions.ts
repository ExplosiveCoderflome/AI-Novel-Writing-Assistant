import { i18n } from "../../i18n/runtime.ts";
import type { AutoDirectorChannelSettings } from "@/api/settings";

export interface AutoDirectorEventOption {
  code: string;
  label: string;
  description: string;
}

export interface AutoDirectorChannelDraft {
  baseUrl: string;
  feishu: AutoDirectorChannelSettings["feishu"];
  dingtalk: {
    secret: string;
    webhookUrl: string;
    callbackToken: string;
    operatorMapJson: string;
    eventTypes: string[];
  };
  wecom: {
    webhookUrl: string;
    callbackToken: string;
    operatorMapJson: string;
    eventTypes: string[];
  };
}

const events = ["approval_required", "auto_approved", "exception", "recovered", "completed", "progress_changed"] as const;
export const AUTO_DIRECTOR_EVENT_OPTIONS: AutoDirectorEventOption[] = events.map(event => ({
  code: `auto_director.${event}`,
  get label() { return i18n.t(`modelManagement.events.${event}.label`, { ns: "settingsPages" }); },
  get description() { return i18n.t(`modelManagement.events.${event}.description`, { ns: "settingsPages" }); },
}));

const optionsByCode = new Map(AUTO_DIRECTOR_EVENT_OPTIONS.map(option => [option.code, option]));

export function buildAutoDirectorChannelDraft(
  settings?: AutoDirectorChannelSettings | null,
): AutoDirectorChannelDraft {
  return settings ? {
    baseUrl: settings.baseUrl,
    feishu: settings.feishu ?? {enabled: false, appId: "", appSecret: "", receiveId: "", receiveIdType: "chat_id", domain: "feishu", operatorMapJson: "", eventTypes: []},
    dingtalk: {
      secret: settings.dingtalk.secret ?? "",
      webhookUrl: settings.dingtalk.webhookUrl,
      callbackToken: settings.dingtalk.callbackToken,
      operatorMapJson: settings.dingtalk.operatorMapJson,
      eventTypes: settings.dingtalk.eventTypes,
    },
    wecom: {
      webhookUrl: settings.wecom.webhookUrl,
      callbackToken: settings.wecom.callbackToken,
      operatorMapJson: settings.wecom.operatorMapJson,
      eventTypes: settings.wecom.eventTypes,
    },
  } : {
    baseUrl: "",
    feishu: {enabled: false, appId: "", appSecret: "", receiveId: "", receiveIdType: "chat_id", domain: "feishu", operatorMapJson: "", eventTypes: []},
    dingtalk: {
      secret: "",
      webhookUrl: "",
      callbackToken: "",
      operatorMapJson: "",
      eventTypes: [],
    },
    wecom: {
      webhookUrl: "",
      callbackToken: "",
      operatorMapJson: "",
      eventTypes: [],
    },
  };
}

export function summarizeSelectedAutoDirectorEvents(codes: string[]): string {
  const t = i18n.getFixedT(null, "settingsPages");
  const labels = codes.map(code => optionsByCode.get(code)?.label).filter((label): label is string => Boolean(label));
  if (!labels.length) return t("modelManagement.noEvents");
  if (labels.length === 1) return labels[0];
  const pair = t("modelManagement.eventPair", { first: labels[0], second: labels[1] });
  return labels.length === 2 ? pair : t("modelManagement.eventSummary", { pair, count: labels.length });
}
