import axios, { AxiosError } from "axios";
import type { ApiResponse } from "@ai-novel/shared/types/api";
import { formatModelError } from "@ai-novel/shared/errors";
import { API_BASE_URL, API_TIMEOUT_MS } from "@/lib/constants";
import { toast } from "@/components/ui/toast";
import {shouldToastApiError} from "@/lib/apiErrors";
import { demoVisitorId } from "@/lib/demoSession";

export interface ApiHttpError extends Error {
  status?: number;
  details?: unknown;
  code?: string;
  requestId?: string;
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
  if (demoVisitorId()) config.headers.set("X-Demo-Visitor", demoVisitorId());
  return config;
});

const AUTO_DISMISS_SERVER_ERROR_TOAST = {
  duration: 4000,
  closeButton: false,
} as const;

apiClient.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<ApiResponse<unknown>>) => {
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
    if (status === 412 && source?.code === "DEMO_MODEL_REQUIRED" && typeof window !== "undefined") {
      window.dispatchEvent(new Event("ai-novel:demo-model-required"));
    }
    const backendError = source?.error;
    const backendMessage = source?.message;
    const sourceRoute = typeof source?.sourceRoute === "string" && /^\/(?!\/)/.test(source.sourceRoute) ? source.sourceRoute : null;
    const sourceAction = status === 409 && sourceRoute ? {label: typeof source?.sourceActionLabel === "string" ? source.sourceActionLabel : "打开创作页面", onClick: () => window.location.assign(sourceRoute)} : undefined;
    let title = backendError ?? error.message ?? "请求失败。";
    let description = backendMessage && backendMessage !== backendError ? backendMessage : undefined;

    if (!status) {
      title = ["ECONNABORTED", "ETIMEDOUT"].includes(error.code ?? "")
        ? "请求等待超时，请检查网络或稍后重试。"
        : "网络连接失败，请检查网络后重试。";
      description = undefined;
    } else if (status >= 500) {
      title = backendError ?? "服务器错误，请稍后重试。";
      description = backendMessage && backendMessage !== title ? backendMessage : undefined;
    }

    const modelError = formatModelError({message: title, cause: description});
    if (modelError) {
      title = modelError;
      description = undefined;
    }

    if (shouldToastApiError(error.config ?? {}, status)) {
      const isGenericServerErrorToast = title === "服务器错误，请稍后重试。";

      if (sourceAction) {
        toast.error(title, {description, action: sourceAction});
      } else if (description) {
        toast.error(
          title,
          isGenericServerErrorToast
            ? {
                description,
                ...AUTO_DISMISS_SERVER_ERROR_TOAST,
              }
            : { description },
        );
      } else {
        toast.error(title, isGenericServerErrorToast ? AUTO_DISMISS_SERVER_ERROR_TOAST : undefined);
      }
    }

    const message = description ? `${title} ${description}` : title;

    const normalizedError = new Error(
      message,
    ) as ApiHttpError;
    normalizedError.status = status;
    normalizedError.details = source;
    normalizedError.code = source?.code;
    normalizedError.requestId = source?.requestId;
    return Promise.reject(normalizedError);
  },
);
