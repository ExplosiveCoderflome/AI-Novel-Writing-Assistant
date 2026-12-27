import type { UiMessage } from "@ai-novel/shared/types/api";
import type { EffectiveModelRoute } from "@ai-novel/shared/types/novel";
import type { APIKeyStatus } from "../../../../../api/settings";
import { i18n as uiI18n, localizeMessage } from "../../../../../i18n/index.ts";

const KNOWN_PROTOCOLS = new Set(["auto", "openai_compatible", "openai_responses", "anthropic"]);
const KNOWN_AUTH_MODES = new Set(["bearer", "x-api-key", "none"]);

export function formatPreflightProtocolLabel(protocol: string): string {
  if (!KNOWN_PROTOCOLS.has(protocol)) {
    return protocol;
  }
  return uiI18n.t(`modelManagement.routePreflight.protocols.${protocol}`, {
    ns: "settingsPages",
    defaultValue: protocol,
  });
}

export function formatPreflightAuthModeLabel(authMode: string): string {
  if (!KNOWN_AUTH_MODES.has(authMode)) {
    return authMode;
  }
  return uiI18n.t(`modelManagement.routePreflight.authModes.${authMode}`, {
    ns: "settingsPages",
    defaultValue: authMode,
  });
}

export function localizePreflightItems(
  messages: readonly UiMessage[] | undefined,
  fallbacks: readonly string[],
): string[] {
  if (messages && messages.length > 0) {
    return messages.map((message, index) => localizeMessage(message, fallbacks[index] ?? message.fallback ?? ""));
  }
  return [...fallbacks];
}

export function resolveRouteMissingConfigHints(input: {
  provider: string;
  model: string;
  providerConfig?: APIKeyStatus;
  providerName?: string;
  effectiveRoute?: EffectiveModelRoute;
}): {
  blockingReason: UiMessage | null;
  providerWarning: UiMessage | null;
} {
  const provider = input.provider.trim();
  const model = input.model.trim();
  const providerDisplay = input.providerName?.trim()
    || input.providerConfig?.displayName?.trim()
    || input.providerConfig?.name?.trim()
    || provider;

  if (!provider) {
    return {
      blockingReason: {
        key: "settingsPages:modelManagement.routePreflight.missingProviderHint",
      },
      providerWarning: null,
    };
  }

  if (!model) {
    return {
      blockingReason: {
        key: "settingsPages:modelManagement.routePreflight.missingModelHint",
      },
      providerWarning: null,
    };
  }

  if (input.providerConfig) {
    if (input.providerConfig.isActive === false) {
      if (input.effectiveRoute && input.effectiveRoute.provider.trim() === provider) {
        if (input.effectiveRoute.missingConfigReasons.includes("missing_api_key")) {
          return {
            blockingReason: null,
            providerWarning: {
              key: "settingsPages:modelManagement.routePreflight.missingApiKeyHint",
              params: { provider: providerDisplay },
            },
          };
        }
        if (input.effectiveRoute.missingConfigReasons.includes("missing_base_url")) {
          return {
            blockingReason: null,
            providerWarning: {
              key: "settingsPages:modelManagement.routePreflight.missingBaseUrlHint",
              params: { provider: providerDisplay },
            },
          };
        }
        return { blockingReason: null, providerWarning: null };
      }
      if (input.providerConfig.requiresApiKey) {
        return {
          blockingReason: null,
          providerWarning: {
            key: "settingsPages:modelManagement.routePreflight.missingApiKeyHint",
            params: { provider: providerDisplay },
          },
        };
      }
      if (input.providerConfig.kind === "custom" || !input.providerConfig.currentBaseURL?.trim()) {
        return {
          blockingReason: null,
          providerWarning: {
            key: "settingsPages:modelManagement.routePreflight.missingBaseUrlHint",
            params: { provider: providerDisplay },
          },
        };
      }
      return { blockingReason: null, providerWarning: null };
    }
    if (input.providerConfig.requiresApiKey && !input.providerConfig.isConfigured) {
      return {
        blockingReason: null,
        providerWarning: {
          key: "settingsPages:modelManagement.routePreflight.missingApiKeyHint",
          params: { provider: providerDisplay },
        },
      };
    }
    if (!input.providerConfig.currentBaseURL?.trim()) {
      return {
        blockingReason: null,
        providerWarning: {
          key: "settingsPages:modelManagement.routePreflight.missingBaseUrlHint",
          params: { provider: providerDisplay },
        },
      };
    }
    return { blockingReason: null, providerWarning: null };
  }

  if (input.effectiveRoute && input.effectiveRoute.provider.trim() === provider) {
    if (input.effectiveRoute.missingConfigReasons.includes("missing_api_key")) {
      return {
        blockingReason: null,
        providerWarning: {
          key: "settingsPages:modelManagement.routePreflight.missingApiKeyHint",
          params: { provider: providerDisplay },
        },
      };
    }
    if (input.effectiveRoute.missingConfigReasons.includes("missing_base_url")) {
      return {
        blockingReason: null,
        providerWarning: {
          key: "settingsPages:modelManagement.routePreflight.missingBaseUrlHint",
          params: { provider: providerDisplay },
        },
      };
    }
  }

  return { blockingReason: null, providerWarning: null };
}
