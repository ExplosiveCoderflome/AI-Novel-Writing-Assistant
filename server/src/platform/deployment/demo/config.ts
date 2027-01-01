import { AppError } from "../../../middleware/errorHandler";
import { demoDatabaseUrl, demoSandboxRoot, isDemoReadOnly, isDemoSandbox } from "./env";

export { demoDatabaseUrl, demoSandboxRoot, isDemoReadOnly, isDemoSandbox };

export const DEMO_AI_DISABLED_CODE = "DEMO_AI_DISABLED";
export const DEMO_EXPORT_DISABLED_CODE = "DEMO_EXPORT_DISABLED";

export function createDemoAiDisabledError(): AppError {
  return new AppError(
    "在线演示不提供 AI 生成，下载本地版填入自己的 API Key 即可完整使用。",
    403,
    {
      code: DEMO_AI_DISABLED_CODE,
      uiMessage: { key: "demo:gateway.DEMO_AI_DISABLED" },
    },
  );
}

/** Demo showcase sandboxes never hold API keys or invoke any AI models. */
export function demoModel(): never {
  throw createDemoAiDisabledError();
}

export function demoPublicModelProfile(): never {
  throw createDemoAiDisabledError();
}

export function demoModelConnection(): never {
  throw createDemoAiDisabledError();
}

export function validateDemoEnvironment(): void {
  if (!isDemoSandbox()) return;
  if (!process.env.AI_NOVEL_ACCESS_TOKEN?.trim()) throw new Error("Demo requires an internal access token.");
  demoDatabaseUrl();
}

export function runtimeCapabilities() {
  const demo = isDemoSandbox();
  const enabled = !demo;
  return {
    demo,
    ...(demo ? { showcaseOnly: true } : {}),
    features: {
      aiGeneration: enabled,
      exports: enabled,
      rag: enabled,
      images: enabled,
      externalChannels: enabled,
      providerSettings: enabled,
      visitorModelSettings: false,
      marketRadar: enabled,
      manuscript: enabled,
      drama: enabled,
      comic: enabled,
    },
  };
}
