import { writingModelHeaders } from "@/lib/writingModelHeaders";
import React from "react";
import axios, { AxiosError } from "axios";
import type { ApiResponse, UiMessage } from "@ai-novel/shared/types/api";
import { API_BASE_URL, API_TIMEOUT_MS } from "@/lib/constants";
import { toast } from "@/components/ui/toast";
import { shouldToastApiError } from "@/lib/apiErrors";
import { resolveApiErrorToastPolicy } from "@/lib/apiErrorToastPolicy";
import { shouldAttachErrorToastGuidance } from "@/lib/diagnosticsFeedback";
import { ErrorToastDescription } from "@/components/diagnostics";
import { i18n, localizeMessage, presentApiError } from "@/i18n";
import { demoVisitorId } from "@/lib/demoSession";

export interface ApiHttpError extends Error {
  status?: number;
  details?: unknown;
  code?: string;
  requestId?: string;
  uiMessage?: UiMessage;
}

declare module "axios" {
  interface AxiosRequestConfig {
    silentErrorStatuses?: number[];
    errorPresentation?: "toast" | "inline";
  }
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: API_TIMEOUT_MS,
  withCredentials: true,
});
apiClient.interceptors.request.use(config => {
  if (config.method?.toLowerCase() === "post" && !/^([a-z]+:)?\/\//i.test(config.url ?? "")) {
    config.headers.set(writingModelHeaders());
  }
  if (demoVisitorId()) config.headers.set("X-Demo-Visitor", demoVisitorId());
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ApiResponse<unknown>>) => {
    if (axios.isCancel(error) || error.code === "ERR_CANCELED") {
      return Promise.reject(error);
    }
    const status = error.response?.status;
    if (status === 409 && error.response?.data?.code === "DEMO_SESSION_CHANGED" && typeof window !== "undefined") window.location.reload();
    if (status === 401 && typeof window !== "undefined") window.dispatchEvent(new Event("ai-novel:access-required"));
    let source = error.response?.data as (ApiResponse<unknown> & {sourceRoute?: unknown; sourceActionLabel?: unknown}) | undefined;
    if (typeof Blob !== "undefined" && source instanceof Blob) {
      try {
        source = JSON.parse(await source.text());
      } catch {
        // Non-JSON download failures retain the original status and fallback message.
      }
    }
    const isDemoShowcaseNotice = status === 403 && (source?.code === "DEMO_AI_DISABLED" || source?.code === "DEMO_EXPORT_DISABLED");
    const sourceRoute = typeof source?.sourceRoute === "string" && /^\/(?!\/)/.test(source.sourceRoute) ? source.sourceRoute : null;
    const sourceAction = status === 409 && sourceRoute ? {label: localizeMessage(source?.sourceActionUiMessage,
      typeof source?.sourceActionLabel === "string" ? source.sourceActionLabel : i18n.t("openSourcePage", {ns: "errors"})), onClick: () => window.location.assign(sourceRoute)} : undefined;
    const {title, description, isGenericServerError: isGenericServerErrorToast} = presentApiError(status, source, error.message, error.code);

    if (shouldToastApiError(error.config ?? {}, status)) {
      if (isDemoShowcaseNotice) {
        toast.info(title, {
          id: `demo-showcase:${source?.code ?? "notice"}`,
          duration: 6000,
          closeButton: true,
        });
      } else {
        const attachGuidance = !sourceAction && shouldAttachErrorToastGuidance({
          url: error.config?.url,
          status,
        });
        const toastPolicy = resolveApiErrorToastPolicy({
          status,
          title,
          isGenericServerError: isGenericServerErrorToast,
          attachGuidance,
          hasSourceAction: Boolean(sourceAction),
        });
        if (sourceAction) {
          toast.error(title, { ...toastPolicy, description, action: sourceAction });
        } else if (attachGuidance) {
          toast.error(title, {
            ...toastPolicy,
            description: React.createElement(ErrorToastDescription, {
              description,
              source: "api_error_toast",
              status,
              errorCode: source?.code ?? error.code,
            }),
          });
        } else if (description) {
          toast.error(title, {
            ...toastPolicy,
            description,
          });
        } else {
          toast.error(title, toastPolicy);
        }
      }
    }

    const message = description ? `${title} ${description}` : title;

    const normalizedError = new Error(
      message,
    ) as ApiHttpError;
    Object.defineProperty(normalizedError, "message", {configurable: true, get() {
      const current = presentApiError(status, source, error.message, error.code);
      return current.description ? `${current.title} ${current.description}` : current.title;
    }});
    normalizedError.status = status;
    normalizedError.details = source;
    normalizedError.code = source?.code;
    normalizedError.requestId = source?.requestId;
    normalizedError.uiMessage = source?.uiMessage;
    return Promise.reject(normalizedError);
  },
);
