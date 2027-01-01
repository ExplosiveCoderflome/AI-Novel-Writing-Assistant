import path from "node:path";
import { AppError } from "../../../middleware/errorHandler";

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

export function isDemoSandbox(): boolean {
  return process.env.AI_NOVEL_DEPLOYMENT === "demo-sandbox";
}

export function isDemoReadOnly(): boolean {
  return isDemoSandbox() && process.env.AI_NOVEL_DEMO_READ_ONLY === "true";
}

export function demoSandboxRoot(): string {
  const root = process.env.AI_NOVEL_DEMO_SANDBOX_DIR?.trim();
  if (!root || !path.isAbsolute(root) || path.resolve(root) === path.parse(path.resolve(root)).root) {
    throw new Error("Demo requires a private absolute sandbox directory.");
  }
  return path.resolve(root);
}

export function demoDatabaseUrl(): string {
  const file = process.env.DATABASE_URL?.trim().slice(5);
  const root = demoSandboxRoot();
  if (!process.env.DATABASE_URL?.trim().startsWith("file:") || !file || !path.isAbsolute(file) || /[?#\0]/.test(file)) {
    throw new Error("Demo requires an absolute SQLite file URL.");
  }
  const relative = path.relative(root, path.resolve(file));
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("Demo database must reside inside its sandbox.");
  }
  return "file:" + path.resolve(file);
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
