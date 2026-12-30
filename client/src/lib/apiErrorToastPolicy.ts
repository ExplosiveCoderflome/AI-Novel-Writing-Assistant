export interface ApiErrorToastPolicyInput {
  status?: number;
  title: string;
  isGenericServerError: boolean;
  attachGuidance: boolean;
  hasSourceAction: boolean;
}

export interface ApiErrorToastPolicy {
  id: string;
  duration?: number;
  closeButton?: boolean;
}

export const NETWORK_ERROR_TOAST_ID = "api-error:network";

export function isNetworkApiErrorStatus(status?: number): boolean {
  return status === undefined || status === 0;
}

/**
 * Deduplicate concurrent identical API error toasts and bound transient
 * network/server error lifetimes so stacked toasts cannot permanently block UI controls.
 */
export function resolveApiErrorToastPolicy(input: ApiErrorToastPolicyInput): ApiErrorToastPolicy {
  const isNetworkError = isNetworkApiErrorStatus(input.status);
  const id = isNetworkError
    ? NETWORK_ERROR_TOAST_ID
    : `api-error:${input.status}:${input.title.trim()}`;

  if (input.hasSourceAction) {
    return { id };
  }

  if (isNetworkError) {
    return {
      id,
      duration: input.attachGuidance ? 6000 : 5000,
      closeButton: true,
    };
  }

  if (input.isGenericServerError) {
    return input.attachGuidance
      ? { id, duration: 10000, closeButton: true }
      : { id, duration: 4000, closeButton: false };
  }

  return { id };
}
