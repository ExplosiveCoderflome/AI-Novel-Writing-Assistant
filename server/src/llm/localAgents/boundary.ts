import { isDemoSandbox } from "../../platform/deployment/demo/config";
import { AppError } from "../../middleware/errorHandler";

let loopback = false;

export function configureLocalAgents(host: string) {
  loopback = ["localhost", "127.0.0.1", "::1"].includes(host);
}

export function localAgentsAvailable() {
  return loopback && !isDemoSandbox() && process.env.AI_NOVEL_LOCAL_AGENTS !== "0";
}

const failures = {
  unavailable: "Local agents require a local server.",
  disabled: "Enable this agent in model settings first.",
  missing: "The agent is not installed or cannot be launched.",
  login: "Sign in to the agent and scan again.",
  empty: "No models found. Configure a provider in the agent first.",
  failed: "Agent request failed. Check the agent version, connection and account.",
  timeout: "Agent timed out. Check the connection and try again.",
  quota: "Agent usage limit reached. Check your account before resuming.",
  workBuddyQuota: "Check your WorkBuddy credits and account access before continuing.",
  workBuddyRateLimit: "WorkBuddy is rate limiting requests. Wait and try again.",
  model: "This model or reasoning level is no longer available. Scan again.",
  textOnly: "Local agents only accept text. Remove images or select another model.",
  tool: "The agent requested a tool. This writing session only accepts text.",
  incomplete: "The agent did not finish its answer.",
  busy: "Another connection test is running. Wait for it to finish.",
};

export function agentError(reason: keyof typeof failures) {
  const limited = reason === "quota" || reason === "workBuddyQuota" || reason === "workBuddyRateLimit";
  const code = reason === "workBuddyQuota" ? "insufficient_quota"
    : reason === "workBuddyRateLimit" ? "rate_limit_exceeded" : undefined;
  return Object.assign(new AppError(failures[reason], limited ? 429 : reason === "timeout" ? 504 : 400,
    { uiMessage: { key: "settingsPages:localAgents.errors." + reason } }), { agentReason: reason, ...(code ? { code } : {}) });
}

export function requireLocalAgents() {
  if (!localAgentsAvailable()) throw agentError("unavailable");
}

// Only expose known status codes. CLI diagnostics may contain account or prompt data.
export function agentFailure(code: unknown): AppError {
  if (code && typeof code === "object") {
    for (const detail of Object.values(code)) {
      if (detail && typeof detail === "object" && "httpStatusCode" in detail) return agentFailure(detail.httpStatusCode);
    }
  }
  switch (code) {
    case 401: case "unauthorized": case "ProviderAuthError": return agentError("login");
    case "modelNotFound": return agentError("model");
    case 429: case "sessionBudgetExceeded": case "usageLimitExceeded": case "rateLimitExceeded": return agentError("quota");
    case "contextWindowExceeded": case "MessageOutputLengthError": return agentError("incomplete");
    default: return agentError("failed");
  }
}
